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
import {
  DOCUMENT_REQUEST_STATUS_LABELS,
  documentRequestTone,
  type RegistrationDocumentDisplayStatus,
} from "@/lib/registration-documents/request-status";
import {
  DOCUMENT_ASKING_PAUSED_NOTICE,
  resolveDocumentRequestErrorMessage,
} from "@/lib/registration-documents/document-request-error-copy";
import { formatFileSize } from "@/lib/text/format-file-size";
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

const TEAM_SCOPE_OPTIONS: Array<{ value: TeamScope; label: string }> = [
  { value: "this_member", label: "Anggota ini saja" },
  { value: "each_member", label: "Setiap anggota tim" },
  { value: "once_per_team", label: "Satu kali per tim" },
];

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
      addToast({ type: "error", message: "Isi nama dokumen yang diminta." });
      return;
    }

    setCreating(true);
    try {
      const response = await fetch(
        `${requestBase}/registrations/${registrationId}/document-requests`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "include",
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
            "Gagal mengirim permintaan. Coba lagi.",
          ),
        });
        return;
      }

      addToast({ type: "success", message: "Permintaan dokumen terkirim." });
      setTitle("");
      setInstructions("");
      setDueAt(defaultDeadlineValue());
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal mengirim permintaan karena gangguan koneksi." });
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
      const response = await fetch(`${requestBase}/document-requests/${requestId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        credentials: "include",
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
            "Tindakan gagal. Muat ulang halaman lalu coba lagi.",
          ),
        };
      }

      addToast({ type: "success", message: successMessage });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Tindakan gagal karena gangguan koneksi." };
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
      const response = await fetch(
        `${requestBase}/document-requests/${requestId}/files/${fileId}?disposition=${disposition}`,
        { credentials: "include" },
      );

      if (!response.ok) {
        const message = await failureMessageFrom(response, "Gagal membuka dokumen. Coba lagi.");
        addToast({ type: "error", message });
        return;
      }

      const { url } = (await response.json()) as { url: string };
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: "Gagal membuka dokumen karena gangguan koneksi." });
    }
  };

  // Rejecting is reachable whether or not a file was uploaded: a document that is present, on time
  // and legible may still be refused. The form owns its fields and the pop-up footer submits it.
  const confirmReject = (request: OrganiserDocumentRequest) => {
    openModal({
      title: "Tolak dokumen ini?",
      wide: true,
      formId: rejectFormId(request.id),
      body: (
        <RejectForm
          request={request}
          onSubmit={(body) => sendRequestPatch(request.id, body, "Dokumen ditolak.")}
        />
      ),
      actions: [{ label: "Batal" }, { label: "Tolak dokumen", variant: "primary" }],
    });
  };

  const confirmExtend = (request: OrganiserDocumentRequest) => {
    openModal({
      title: "Perpanjang tenggat?",
      wide: true,
      formId: EXTEND_FORM_ID,
      body: (
        <DeadlineForm
          onSubmit={(dueAtIso) =>
            sendRequestPatch(
              request.id,
              { action: "extend", dueAt: dueAtIso },
              "Tenggat diperpanjang.",
            )
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: "Perpanjang", variant: "primary" }],
    });
  };

  const confirmCancel = (request: OrganiserDocumentRequest) => {
    openModal({
      title: "Tarik permintaan ini?",
      body: `Permintaan "${request.title}" akan ditarik. Peserta tidak perlu lagi mengunggah dokumen.`,
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Tarik Permintaan",
          variant: "primary",
          tone: "danger",
          onClick: () => sendRequestPatch(request.id, { action: "cancel" }, "Permintaan ditarik."),
        },
      ],
    });
  };

  return (
    <section className="page-card">
      <div className="page-card-head">
        <h2>Verifikasi dokumen</h2>
      </div>
      <p className="muted-copy">
        Minta bukti kelayakan dari peserta ini. Permintaan tidak menghentikan pendaftaran, karya,
        atau hasil mereka.
      </p>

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
                    {DOCUMENT_REQUEST_STATUS_LABELS[request.displayStatus]}
                  </span>
                </div>

                <span className="record-meta">
                  Tenggat{" "}
                  <span className="data-text">
                    <LocalDate value={request.dueAt} format="shortDateTime" />
                  </span>
                  {request.isLate ? " · Diunggah terlambat" : ""}
                  {request.revisionCount > 0 ? ` · Penolakan ke-${request.revisionCount}` : ""}
                </span>

                {request.reviewNote ? (
                  <span className="record-meta">Catatan: {request.reviewNote}</span>
                ) : null}

                {request.isOverdue ? (
                  <Feedback tone="warning">
                    Tenggat lewat tanpa unggahan. Anda dapat menolak, memperpanjang tenggat, atau
                    membiarkannya.
                  </Feedback>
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
                              aria-label={`Lihat ${file.originalFileName}`}
                              leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                              onClick={() => void openFile(request.id, file.id, "inline")}
                            >
                              Lihat
                            </Button>
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              aria-label={`Unduh ${file.originalFileName}`}
                              leadingIcon={<Icon name="download" size="sm" aria-hidden="true" />}
                              onClick={() => void openFile(request.id, file.id, "attachment")}
                            >
                              Unduh
                            </Button>
                            <span className="record-meta">
                              {formatFileSize(file.fileSizeBytes)}
                              {file.uploaderName !== null
                                ? ` · Diunggah oleh ${file.uploaderName}`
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
                          "Dokumen diterima.",
                        )
                      }
                    >
                      Terima
                    </Button>
                    <Button type="button" variant="outline" onClick={() => confirmReject(request)}>
                      Tolak
                    </Button>
                    <Button type="button" variant="outline" onClick={() => confirmExtend(request)}>
                      Perpanjang
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      tone="danger"
                      aria-label={`Tarik Permintaan ${request.title}`}
                      onClick={() => confirmCancel(request)}
                    >
                      Tarik Permintaan
                    </Button>
                  </SideScrollRow>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {askingPausedUntilStart ? (
        <Feedback tone="info">{DOCUMENT_ASKING_PAUSED_NOTICE}</Feedback>
      ) : (
        <form className="document-request-form" data-layout="single" onSubmit={createRequest}>
          <div className="form-field">
            <FormLabel htmlFor="document-request-title" required>
              Dokumen yang diminta
            </FormLabel>
            <FormInput
              id="document-request-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={160}
              required
              placeholder="Kartu pelajar"
            />
          </div>

          <div className="form-field">
            <span className="form-label-row">
              <FormLabel htmlFor="document-request-instructions" optional>
                Petunjuk
              </FormLabel>
              <InfoHint text="Jelaskan apa yang dianggap sah. Peserta melihat teks ini apa adanya." />
            </span>
            <FormTextarea
              id="document-request-instructions"
              rows={3}
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              maxLength={2000}
              placeholder="Pastikan nama dan nama sekolah terbaca jelas."
            />
          </div>

          <div className="form-field">
            <span className="form-label-row">
              <FormLabel htmlFor="document-request-due" required>
                Tenggat
              </FormLabel>
              <InfoHint text="Tenggat yang lewat tanpa unggahan ditandai sebagai tidak dipenuhi. Tidak ada tindakan otomatis." />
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
              <FormLabel htmlFor="document-request-team-scope">Diminta dari</FormLabel>
              <SelectField
                id="document-request-team-scope"
                label="Diminta dari"
                value={teamScope}
                options={TEAM_SCOPE_OPTIONS}
                onChange={(value) => setTeamScope(value as TeamScope)}
              />
            </div>
          ) : null}

          <div className="card-actions">
            <Button type="submit" loading={creating}>
              Minta
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

const rejectFormId = (requestId: string) => `reject-document-form-${requestId}`;

const EXTEND_FORM_ID = "extend-document-deadline-form";

const REJECT_NOTE_REQUIRED_MESSAGE = "Alasan penolakan wajib diisi.";
const DEADLINE_REQUIRED_MESSAGE = "Tenggat wajib diisi.";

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
      <p className="muted-copy">
        Alasan ini ditampilkan kepada peserta sebagai isi halaman, bukan notifikasi sesaat.
      </p>
      <div className="form-field">
        <FormLabel htmlFor={`reject-note-${request.id}`} required>
          Alasan penolakan
        </FormLabel>
        <FormTextareaWithLimit
          id={`reject-note-${request.id}`}
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={2000}
          error={hasTriedToSubmit && noteIsInvalid ? REJECT_NOTE_REQUIRED_MESSAGE : undefined}
          required
        />
      </div>

      <div className="form-field">
        <CheckboxField
          id={`reject-reupload-${request.id}`}
          checked={allowReupload}
          onChange={(event) => setAllowReupload(event.target.checked)}
        >
          Izinkan unggah ulang
        </CheckboxField>
        <p className="form-help">
          Sebagian besar penolakan hanya soal foto yang tidak terbaca. Hilangkan centang ini bila
          permintaan harus ditutup permanen.
        </p>
      </div>

      {allowReupload ? (
        <div className="form-field">
          <FormLabel htmlFor={`reject-due-${request.id}`} required>
            Tenggat baru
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
            <FormError id={`reject-due-error-${request.id}`}>{DEADLINE_REQUIRED_MESSAGE}</FormError>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

function DeadlineForm({ onSubmit }: { onSubmit: (dueAtIso: string) => Promise<ModalOutcome> }) {
  const runModalTask = useModalTask();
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
          Tenggat baru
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
          <FormError id="extend-due-error">{DEADLINE_REQUIRED_MESSAGE}</FormError>
        ) : null}
      </div>
    </form>
  );
}
