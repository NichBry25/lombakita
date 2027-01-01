"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  CheckboxField,
  Feedback,
  FormError,
  FormInput,
  FormLabel,
  FormTextarea,
  FormTextareaWithLimit,
  Icon,
  InfoHint,
  SelectField,
  SideScrollRow,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { ORGANIZER_DOCUMENT_WORDS } from "@/lib/language/words/organizer-document-words";
import {
  documentRequestStatusLabelsOf,
  documentRequestTone,
  type RegistrationDocumentDisplayStatus,
} from "@/lib/registration-documents/request-status";
import { resolveDocumentRequestErrorMessage } from "@/lib/registration-documents/document-request-error-copy";
import { formatFileSize } from "@/lib/text/format-file-size";
import {
  readErrorCode,
  resolveSessionMismatchMessage,
  sessionFetch,
} from "@/lib/session/session-fetch";
import { failureMessageFrom } from "@/lib/participants/host-is-entrant";

export type OrganiserDocumentRequest = {
  id: string;
  title: string;
  instructions: string | null;
  dueAt: string;
  status: "requested" | "submitted" | "accepted" | "rejected" | "cancelled";
  displayStatus: RegistrationDocumentDisplayStatus;
  isOverdue: boolean;
  isLate: boolean;
  reviewNote: string | null;
  revisionCount: number;
  files: Array<{
    id: string;
    originalFileName: string;
    fileSizeBytes: number;
    createdAt: string;
    uploaderName: string | null;
  }>;
};

type PanelProps = {
  expectedUserId: string;
  institutionSlug: string;
  competitionId: string;
  registrationId: string;
  // A team registration can be asked once for the whole team or once for each member.
  isTeam?: boolean;
  requests: OrganiserDocumentRequest[];
  // From the registration close until the event start no new document can be asked for.
  askingPausedUntilStart?: boolean;
};

type TeamScope = "this_member" | "each_member" | "once_per_team";

const TEAM_SCOPES: TeamScope[] = ["this_member", "each_member", "once_per_team"];

// Default deadline offered on the create form and on a reopening rejection: seven days out, as a
// datetime-local value.
const defaultDeadlineValue = (): string => {
  const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
};

const isOpen = (status: OrganiserDocumentRequest["status"]): boolean =>
  status === "requested" || status === "submitted";

/**
 * The organizer's side of participant document verification, on one participant's page.
 *
 * A request is orthogonal to the participant's standing: nothing here changes their registration,
 * their submission, or their result. Rejecting a document records a verdict — acting on it (for
 * instance unpublishing a result) stays a separate, deliberate step elsewhere.
 */
export function OrganiserDocumentRequestPanel({
  expectedUserId,
  institutionSlug,
  competitionId,
  registrationId,
  isTeam = false,
  requests,
  askingPausedUntilStart = false,
}: PanelProps) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = useWords(ORGANIZER_DOCUMENT_WORDS);
  const documentStatusNames = documentRequestStatusLabelsOf(language);

  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [dueAt, setDueAt] = useState(defaultDeadlineValue);
  const [creating, setCreating] = useState(false);
  const [teamScope, setTeamScope] = useState<TeamScope>("this_member");
  // Keyed by request id so only the control that was pressed spins.
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);

  const requestBase = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}`;

  const createRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) return;

    if (title.trim().length === 0) {
      addToast({ type: "error", message: words.titleMissing });
      return;
    }

    setCreating(true);
    try {
      const response = await sessionFetch(
        expectedUserId,
        `${requestBase}/registrations/${registrationId}/document-requests`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: title.trim(),
            instructions: instructions.trim() || null,
            dueAt: new Date(dueAt).toISOString(),
            ...(isTeam && teamScope !== "this_member" ? { teamScope } : {}),
          }),
        },
      );

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        addToast({
          type: "error",
          message: resolveDocumentRequestErrorMessage(
            payload?.error?.code,
            words.sendFailed,
            language,
          ),
        });
        return;
      }

      addToast({ type: "success", message: words.panel.requestSent });
      setTitle("");
      setInstructions("");
      setDueAt(defaultDeadlineValue());
      router.refresh();
    } catch {
      addToast({ type: "error", message: words.sendConnectionFailed });
    } finally {
      setCreating(false);
    }
  };

  // Reports an outcome and toasts only the success, so a pop-up can show the failure itself and a
  // page control can toast it.
  const sendRequestPatch = async (
    requestId: string,
    body: Record<string, unknown>,
    successMessage: string,
  ): Promise<ModalOutcome> => {
    try {
      const url = `${requestBase}/document-requests/${requestId}`;
      const response = await sessionFetch(expectedUserId, url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        return {
          ok: false,
          message: resolveDocumentRequestErrorMessage(
            payload?.error?.code,
            words.panel.actionFailed,
            language,
          ),
        };
      }

      addToast({ type: "success", message: successMessage });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: words.panel.actionConnectionFailed };
    }
  };

  const patchRequest = async (
    requestId: string,
    body: Record<string, unknown>,
    successMessage: string,
  ) => {
    setPendingRequestId(requestId);
    const outcome = await sendRequestPatch(requestId, body, successMessage);
    setPendingRequestId(null);
    if (!outcome.ok) addToast({ type: "error", message: outcome.message });
  };

  const openFile = async (
    requestId: string,
    fileId: string,
    disposition: "inline" | "attachment",
  ) => {
    try {
      const fileUrlPath = `${requestBase}/document-requests/${requestId}/files/${fileId}`;
      const response = await sessionFetch(
        expectedUserId,
        `${fileUrlPath}?disposition=${disposition}`,
      );

      if (!response.ok) {
        const code = await readErrorCode(response);
        const fallback = resolveSessionMismatchMessage(code, words.panel.openFailed, language);
        const message = await failureMessageFrom(response, fallback, language);
        addToast({ type: "error", message });
        return;
      }

      const { url } = (await response.json()) as { url: string };
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: words.panel.openConnectionFailed });
    }
  };

  // Rejecting is reachable whether or not a file was uploaded: a document that is present, on time
  // and legible may still be refused. The form owns its fields and the pop-up footer submits it.
  const confirmReject = (request: OrganiserDocumentRequest) => {
    openModal({
      title: words.rejectDialog.title,
      wide: true,
      formId: rejectFormId(request.id),
      body: (
        <RejectForm
          request={request}
          onSubmit={(body) => sendRequestPatch(request.id, body, words.panel.rejected)}
        />
      ),
      actions: [
        { label: words.rejectDialog.cancel },
        { label: words.rejectDialog.confirm, variant: "primary" },
      ],
    });
  };

  const confirmExtend = (request: OrganiserDocumentRequest) => {
    openModal({
      title: words.extendDialog.title,
      wide: true,
      formId: EXTEND_FORM_ID,
      body: (
        <DeadlineForm
          onSubmit={(dueAtIso) =>
            sendRequestPatch(
              request.id,
              { action: "extend", dueAt: dueAtIso },
              words.panel.extended,
            )
          }
        />
      ),
      actions: [
        { label: words.extendDialog.cancel },
        { label: words.extendDialog.confirm, variant: "primary" },
      ],
    });
  };

  const confirmCancel = (request: OrganiserDocumentRequest) => {
    openModal({
      title: words.withdrawDialog.title,
      body: words.withdrawDialog.body(request.title),
      alert: true,
      actions: [
        { label: words.withdrawDialog.keep },
        {
          label: words.panel.withdrawButton,
          variant: "primary",
          tone: "danger",
          onClick: () => sendRequestPatch(request.id, { action: "cancel" }, words.panel.withdrawn),
        },
      ],
    });
  };

  return (
    <section className="page-card">
      <div className="page-card-head">
        <h2>{words.panel.heading}</h2>
      </div>
      <p className="muted-copy">{words.panel.intro}</p>

      {requests.length > 0 ? (
        <ul className="document-request-rows">
          {requests.map((request) => (
            <li className="document-request-row" key={request.id}>
              <div className="document-request-row-main">
                <div className="document-request-row-head">
                  <p className="document-request-row-title">{request.title}</p>
                  <span
                    className="status-badge"
                    data-status={documentRequestTone({
                      status: request.displayStatus,
                      reader: "organiser",
                      dueAt: new Date(request.dueAt),
                      now: new Date(),
                    })}
                  >
                    {documentStatusNames[request.displayStatus]}
                  </span>
                </div>

                <span className="record-meta">
                  {words.deadlineLabel}{" "}
                  <span className="data-text">
                    <LocalDate value={request.dueAt} format="shortDateTime" />
                  </span>
                  {request.isLate ? ` · ${words.panel.uploadedLate}` : ""}
                  {request.revisionCount > 0
                    ? ` · ${words.panel.rejectionNumber(request.revisionCount)}`
                    : ""}
                </span>

                {request.reviewNote ? (
                  <span className="record-meta">{words.panel.note(request.reviewNote)}</span>
                ) : null}

                {request.isOverdue ? (
                  <Feedback tone="warning">{words.panel.overdue}</Feedback>
                ) : null}

                {request.files.length > 0 ? (
                  <ul className="document-request-files">
                    {request.files.map((file) => (
                      <li key={file.id} className="file-row">
                        <span className="file-row-tile" aria-hidden="true">
                          <Icon name="file" />
                        </span>
                        <div className="file-row-text">
                          <SideScrollRow as="p" className="file-row-name">
                            {file.originalFileName}
                          </SideScrollRow>
                          <div className="file-row-actions">
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              aria-label={words.panel.viewFileName(file.originalFileName)}
                              leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                              onClick={() => void openFile(request.id, file.id, "inline")}
                            >
                              {words.panel.viewButton}
                            </Button>
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              aria-label={words.panel.downloadFileName(file.originalFileName)}
                              leadingIcon={<Icon name="download" size="sm" aria-hidden="true" />}
                              onClick={() => void openFile(request.id, file.id, "attachment")}
                            >
                              {words.panel.downloadButton}
                            </Button>
                            <span className="record-meta">
                              {formatFileSize(file.fileSizeBytes)}
                              {file.uploaderName !== null
                                ? ` · ${words.panel.uploadedBy(file.uploaderName)}`
                                : null}
                            </span>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {isOpen(request.status) ? (
                  <SideScrollRow className="record-actions document-request-actions">
                    <Button
                      type="button"
                      loading={pendingRequestId === request.id}
                      disabled={request.status !== "submitted"}
                      onClick={() =>
                        void patchRequest(
                          request.id,
                          { action: "review", verdict: "accept" },
                          words.panel.accepted,
                        )
                      }
                    >
                      {words.panel.acceptButton}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => confirmReject(request)}>
                      {words.panel.rejectButton}
                    </Button>
                    <Button type="button" variant="outline" onClick={() => confirmExtend(request)}>
                      {words.panel.extendButton}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      tone="danger"
                      aria-label={words.panel.withdrawName(request.title)}
                      onClick={() => confirmCancel(request)}
                    >
                      {words.panel.withdrawButton}
                    </Button>
                  </SideScrollRow>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {askingPausedUntilStart ? (
        <Feedback tone="info">{words.askingPaused}</Feedback>
      ) : (
        <form className="document-request-form" data-layout="single" onSubmit={createRequest}>
          <div className="form-field">
            <FormLabel htmlFor="document-request-title" required>
              {words.titleLabel}
            </FormLabel>
            <FormInput
              id="document-request-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={160}
              required
              placeholder={words.titlePlaceholder}
            />
          </div>

          <div className="form-field">
            <span className="form-label-row">
              <FormLabel htmlFor="document-request-instructions" optional>
                {words.instructionsLabel}
              </FormLabel>
              <InfoHint text={words.panel.instructionsHint} />
            </span>
            <FormTextarea
              id="document-request-instructions"
              rows={3}
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              maxLength={2000}
              placeholder={words.instructionsPlaceholder}
            />
          </div>

          <div className="form-field">
            <span className="form-label-row">
              <FormLabel htmlFor="document-request-due" required>
                {words.deadlineLabel}
              </FormLabel>
              <InfoHint text={words.deadlineHint} />
            </span>
            <FormInput
              id="document-request-due"
              type="datetime-local"
              value={dueAt}
              onChange={(event) => setDueAt(event.target.value)}
              required
            />
          </div>

          {isTeam ? (
            <div className="form-field">
              <FormLabel htmlFor="document-request-team-scope">
                {words.panel.teamScopeLabel}
              </FormLabel>
              <SelectField
                id="document-request-team-scope"
                label={words.panel.teamScopeLabel}
                value={teamScope}
                options={TEAM_SCOPES.map((value) => ({ value, label: words.teamScopes[value] }))}
                onChange={(value) => setTeamScope(value as TeamScope)}
              />
            </div>
          ) : null}

          <div className="card-actions">
            <Button type="submit" loading={creating}>
              {words.askButton}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

const rejectFormId = (requestId: string) => `reject-document-form-${requestId}`;

const EXTEND_FORM_ID = "extend-document-deadline-form";

// An empty or half-typed datetime-local value is an invalid date, and toISOString throws on one.
const toIsoDeadlineOrNull = (localValue: string): string | null => {
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
};

function RejectForm({
  request,
  onSubmit,
}: {
  request: OrganiserDocumentRequest;
  onSubmit: (body: Record<string, unknown>) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const words = useWords(ORGANIZER_DOCUMENT_WORDS);
  const [note, setNote] = useState("");
  const [allowReupload, setAllowReupload] = useState(true);
  const [dueAt, setDueAt] = useState(defaultDeadlineValue);
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedNote = note.trim();
  const dueAtIso = toIsoDeadlineOrNull(dueAt);
  const noteIsInvalid = trimmedNote.length === 0;
  const deadlineIsInvalid = allowReupload && dueAtIso === null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (noteIsInvalid || deadlineIsInvalid) return;
    const body = {
      action: "review",
      verdict: "reject",
      note: trimmedNote,
      allowReupload,
      ...(allowReupload && dueAtIso ? { dueAt: dueAtIso } : {}),
    };
    void runModalTask(() => onSubmit(body));
  };

  return (
    <form id={rejectFormId(request.id)} className="auth-form" noValidate onSubmit={submit}>
      <p className="muted-copy">{words.rejectDialog.intro}</p>
      <div className="form-field">
        <FormLabel htmlFor={`reject-note-${request.id}`} required>
          {words.rejectDialog.reasonLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id={`reject-note-${request.id}`}
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={2000}
          error={hasTriedToSubmit && noteIsInvalid ? words.rejectDialog.reasonMissing : undefined}
          required
        />
      </div>

      <div className="form-field">
        <CheckboxField
          id={`reject-reupload-${request.id}`}
          checked={allowReupload}
          onChange={(event) => setAllowReupload(event.target.checked)}
        >
          {words.rejectDialog.allowReupload}
        </CheckboxField>
        <p className="form-help">{words.rejectDialog.reuploadHelp}</p>
      </div>

      {allowReupload ? (
        <div className="form-field">
          <FormLabel htmlFor={`reject-due-${request.id}`} required>
            {words.newDeadlineLabel}
          </FormLabel>
          <FormInput
            id={`reject-due-${request.id}`}
            type="datetime-local"
            value={dueAt}
            onChange={(event) => setDueAt(event.target.value)}
            aria-invalid={hasTriedToSubmit && deadlineIsInvalid ? true : undefined}
            aria-describedby={
              hasTriedToSubmit && deadlineIsInvalid ? `reject-due-error-${request.id}` : undefined
            }
            required
          />
          {hasTriedToSubmit && deadlineIsInvalid ? (
            <FormError id={`reject-due-error-${request.id}`}>{words.deadlineMissing}</FormError>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

function DeadlineForm({ onSubmit }: { onSubmit: (dueAtIso: string) => Promise<ModalOutcome> }) {
  const runModalTask = useModalTask();
  const words = useWords(ORGANIZER_DOCUMENT_WORDS);
  const [dueAt, setDueAt] = useState(defaultDeadlineValue);
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const dueAtIso = toIsoDeadlineOrNull(dueAt);
  const showsDeadlineError = hasTriedToSubmit && dueAtIso === null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (dueAtIso === null) return;
    void runModalTask(() => onSubmit(dueAtIso));
  };

  return (
    <form id={EXTEND_FORM_ID} className="auth-form" noValidate onSubmit={submit}>
      <div className="form-field">
        <FormLabel htmlFor="extend-due" required>
          {words.newDeadlineLabel}
        </FormLabel>
        <FormInput
          id="extend-due"
          type="datetime-local"
          value={dueAt}
          onChange={(event) => setDueAt(event.target.value)}
          aria-invalid={showsDeadlineError ? true : undefined}
          aria-describedby={showsDeadlineError ? "extend-due-error" : undefined}
          required
        />
        {showsDeadlineError ? (
          <FormError id="extend-due-error">{words.deadlineMissing}</FormError>
        ) : null}
      </div>
    </form>
  );
}
