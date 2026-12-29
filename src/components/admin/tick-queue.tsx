"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  ButtonLink,
  DetailList,
  EmptyState,
  Feedback,
  FormError,
  FormField,
  FormLabel,
  FormLabelText,
  FormTextarea,
  FormTextareaWithLimit,
  Icon,
  IconButton,
  IconButtonLink,
  Skeleton,
  Table,
  focusFirstInvalidField,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { formatRupiah } from "@/lib/finance/payment-display";
import { resolveVerificationRefusalMessage } from "@/lib/institutions/verification-refusal-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { storedVerificationReasonIn } from "@/lib/language/stored-verification-reason";
import { TICK_QUEUE_WORDS } from "@/lib/language/words/tick-queue-words";
import { formatDisplayToken } from "@/lib/text/capitalize";
import type { InstitutionType, InstitutionVerificationStatus } from "@/server/db/schema";
import { QueueCard } from "./queue-card";
import { StaffTextLanguageNote, useStaffTextLanguageNoteId } from "./staff-text-language-note";
import { joinIds } from "@/components/reposts/repost-field-controls";
import { verificationRefusalIn } from "./verification-refusal-in-language";
import { waitingDaysOf, waitingLabelOf } from "./queue-waiting";
import { WaitingBadge } from "./waiting-badge";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

// The tick queue as its route answers it. JSON carries the dates as ISO strings.
export type TickQueueClosureItem = { cause: "staff" | "automatic"; closedInstitutionId: string };

export type TickRequestItem = {
  submissionId: string;
  institutionId: string;
  institutionSlug: string;
  institutionDisplayName: string;
  requestedPath: "instagram" | "documents";
  instagramUrl: string | null;
  pageUrl: string;
  submittedByUserId: string;
  submitterEmail: string | null;
  submitterWouldBeTrusted: boolean;
  submittedAt: string;
  overdue: boolean;
  documentCount: number;
  closure: TickQueueClosureItem | null;
  lastLeftVerified: {
    toStatus: InstitutionVerificationStatus;
    reason: string | null;
    actorUserId: string | null;
    createdAt: string;
  } | null;
  siblingClosures: TickQueueClosureItem[];
};

export type TickNameCheckItem = {
  institutionId: string;
  institutionSlug: string;
  institutionDisplayName: string;
  tickDomain: string | null;
  ownerEmailDomains: string[];
  trigger: "paid_draft" | "report";
  paidDraft: {
    competitionId: string;
    title: string;
    feeAmount: number;
    feeCurrency: string | null;
  } | null;
  reportedCompetition: { competitionId: string; title: string } | null;
  since: string;
  siblingClosures: TickQueueClosureItem[];
};

export type TickProofItem = {
  institutionId: string;
  institutionSlug: string;
  institutionDisplayName: string;
  nameProofDueAt: string;
  reminded: boolean;
};

export type TickQueueItems = {
  requests: TickRequestItem[];
  nameChecks: TickNameCheckItem[];
  runningProofs: TickProofItem[];
};

type SubmissionStatus = "pending_review" | "approved" | "rejected";

type DocumentRecord = {
  id: string;
  documentType: string;
  r2Key: string;
  originalFileName: string;
  fileSizeBytes: number;
  contentType: string;
};

type SubmissionDetail = {
  id: string;
  institutionSlug: string;
  institutionDisplayName: string;
  targetInstitutionType: InstitutionType;
  proposedDisplayName: string | null;
  status: SubmissionStatus;
  emailDomainFlag: boolean | null;
  reviewerNotes: string | null;
  submittedAt: string;
  documents: DocumentRecord[];
};

type QueueState =
  | { status: "loading" }
  | { status: "failed" }
  // url is the read the entries came from, so a page still on its way is not taken for this one.
  | { status: "ready"; items: TickQueueItems; total: number; url: string; loadedAt: Date };

type TickQueuePage = { items: TickQueueItems; total: number };

type DecisionRequest = {
  url: string;
  method: "POST" | "PATCH";
  body: unknown;
  successMessage: string;
  fallback: string;
};

const QUEUE_URL = "/api/platform-ops/tick-queue";
const SUBMISSION_URL = "/api/platform-ops/verification/submissions";
const NAME_CHECK_URL = "/api/platform-ops/institutions";
const VERIFY_URL = "/api/admin/institutions";

// The name check route caps a reason at 1000 characters.
const REASON_MAX_LENGTH = 1000;

const NAME_OK_FORM_ID = "tick-name-ok-form";
const REQUIRE_PROOF_FORM_ID = "tick-require-proof-form";
const REVOKE_FORM_ID = "tick-revoke-form";
const REASON_FIELD_ID = "tick-reason";
const REASON_ERROR_ID = "tick-reason-error";

const tickWordsIn = (language: AppLanguage) => wordsIn(TICK_QUEUE_WORDS, language);

const documentColumnsOf = (language: AppLanguage): readonly TableColumn[] => {
  const { columns } = tickWordsIn(language).review;
  return [
    { key: "type", header: columns.type, kind: "name" },
    { key: "fileName", header: columns.fileName, kind: "text" },
    { key: "format", header: columns.format, kind: "text" },
  ];
};

// The moment is taken here, when the answer arrives, so the waiting days of every card agree and a
// render stays pure.
const queueStateOf = (loaded: TickQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url, loadedAt: new Date() };
};

// The one place a refusal of any decision of this queue becomes the operator's words.
const refusalMessageOf = async (
  response: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string; details?: { cause?: unknown } };
  } | null;
  const sentence = resolveVerificationRefusalMessage(payload?.error, fallback);
  return verificationRefusalIn(sentence, language);
};

const closureSentenceOf = (cause: TickQueueClosureItem["cause"], language: AppLanguage): string => {
  const sentences = tickWordsIn(language).verificationRefusals;
  return sentences[`institution_tick_closed_needs_documents:${cause}`] ?? "";
};

const siblingSentenceOf = (cause: TickQueueClosureItem["cause"], language: AppLanguage): string => {
  const { siblingClosures } = tickWordsIn(language);
  return cause === "staff" ? siblingClosures.staff : siblingClosures.automatic;
};

const approvalMessageOf = (
  trustedSubmitter: boolean | undefined,
  language: AppLanguage,
): string => {
  const words = tickWordsIn(language);
  return trustedSubmitter === true ? words.approvedTrusted : words.approved;
};

const paidDraftRowOf = (
  draft: NonNullable<TickNameCheckItem["paidDraft"]>,
  language: AppLanguage,
) => {
  const fee = formatRupiah(draft.feeAmount, draft.feeCurrency ?? "IDR", language);
  const label = tickWordsIn(language).paidCompetitionLabel;
  return { label, value: `${draft.title} · ${fee}` };
};

const nameCheckReasonRowsOf = (item: TickNameCheckItem, language: AppLanguage) => {
  if (item.paidDraft !== null) return [paidDraftRowOf(item.paidDraft, language)];
  if (item.reportedCompetition !== null) {
    const label = tickWordsIn(language).reportedCompetitionLabel;
    return [{ label, value: item.reportedCompetition.title }];
  }
  return [];
};

function ReviewPanelBody({
  detail,
  closeModal,
  onReviewed,
}: {
  detail: SubmissionDetail;
  closeModal: () => void;
  onReviewed: () => void;
}) {
  const [notes, setNotes] = useState("");
  const languageNoteId = useStaffTextLanguageNoteId();
  // Which decision is in flight, so the spinner lands on the button the reviewer pressed.
  const [pendingDecision, setPendingDecision] = useState<"approved" | "rejected" | null>(null);
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS);

  const documentRows: TableRowData[] = detail.documents.map((doc) => ({
    key: doc.id,
    cells: {
      type:
        words.documentNames[doc.documentType] ??
        formatDisplayToken(shownStoredText(doc.documentType, language)),
      fileName: shownStoredText(doc.originalFileName, language),
      format: shownStoredText(doc.contentType, language),
    },
  }));

  const submitDecision = async (decision: "approved" | "rejected") => {
    setPendingDecision(decision);
    try {
      const response = await fetch(`${SUBMISSION_URL}/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reviewerNotes: notes.trim() || null }),
      });
      if (!response.ok) {
        const fallback = decision === "approved" ? words.approveFallback : words.turnDownFallback;
        const message = await refusalMessageOf(response, fallback, language);
        addToast({ type: "error", message });
        return;
      }
      const answer = (await response.json()) as { trustedSubmitter?: boolean };
      const message =
        decision === "approved"
          ? approvalMessageOf(answer.trustedSubmitter, language)
          : words.turnedDown;
      addToast({ type: "success", message });
      closeModal();
      onReviewed();
    } catch {
      addToast({ type: "error", message: words.decisionConnectionFailed });
    } finally {
      setPendingDecision(null);
    }
  };

  return (
    <div className="stack-md admin-review-panel">
      <p className="muted-copy">
        <strong>{shownStoredText(detail.institutionDisplayName, language)}</strong> →{" "}
        {words.institutionTypes[detail.targetInstitutionType]}
        {detail.proposedDisplayName && (
          <span className="admin-proposed-name">
            {words.review.proposedName(detail.proposedDisplayName)}
          </span>
        )}
      </p>

      {detail.documents.length > 0 && (
        <div className="stack-sm">
          <FormLabelText as="p">{words.review.documentsName}</FormLabelText>
          <Table
            label={words.review.documentsName}
            columns={documentColumnsOf(language)}
            rows={documentRows}
            stacked
          />
        </div>
      )}

      <div className="form-field">
        <FormLabel htmlFor="reviewer-notes-textarea" optional>
          {words.review.notesLabel}
        </FormLabel>
        <FormTextarea
          id="reviewer-notes-textarea"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder={words.review.notesPlaceholder}
          aria-describedby={languageNoteId}
        />
        <StaffTextLanguageNote id={languageNoteId} />
      </div>

      <div className="modal-actions">
        <Button variant="outline" onClick={() => closeModal()} disabled={pendingDecision !== null}>
          {words.review.dismissButton}
        </Button>
        <Button
          variant="primary"
          onClick={() => void submitDecision("rejected")}
          loading={pendingDecision === "rejected"}
          disabled={pendingDecision !== null}
        >
          {words.review.turnDownButton}
        </Button>
        <Button
          onClick={() => void submitDecision("approved")}
          loading={pendingDecision === "approved"}
          disabled={pendingDecision !== null}
        >
          {words.review.approveButton}
        </Button>
      </div>
    </div>
  );
}

// The pop-up footer submits this form. A blank reason where one is required shows the field error
// and sends nothing.
function ReasonForm({
  formId,
  sentence,
  isReasonRequired,
  hasLimit,
  isReadOutsideStaff,
  onSubmit,
}: {
  formId: string;
  sentence: string;
  isReasonRequired: boolean;
  hasLimit: boolean;
  isReadOutsideStaff: boolean;
  onSubmit: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const words = useWords(TICK_QUEUE_WORDS);
  const reasonRequiredMessage = words.verificationRefusals.verification_reason_required;
  const languageNoteId = useStaffTextLanguageNoteId();
  const noteId = isReadOutsideStaff ? languageNoteId : undefined;
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && isReasonRequired && trimmedReason.length === 0;
  // A refused submit moves focus to the field it marks, after the render that marks it.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (isReasonRequired && trimmedReason.length === 0) {
      setErrorFocusRequest((request) => request + 1);
      return;
    }
    void runModalTask(() => onSubmit(trimmedReason));
  };

  return (
    <form id={formId} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>{sentence}</p>
      <FormField>
        <FormLabel
          htmlFor={REASON_FIELD_ID}
          required={isReasonRequired}
          optional={!isReasonRequired}
        >
          {words.reasonLabel}
        </FormLabel>
        {hasLimit ? (
          <FormTextareaWithLimit
            id={REASON_FIELD_ID}
            value={reason}
            maxLength={REASON_MAX_LENGTH}
            rows={4}
            error={showsReasonError ? reasonRequiredMessage : undefined}
            aria-describedby={noteId}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : (
          <>
            <FormTextarea
              id={REASON_FIELD_ID}
              value={reason}
              rows={4}
              aria-invalid={showsReasonError ? true : undefined}
              aria-describedby={joinIds(noteId, showsReasonError ? REASON_ERROR_ID : undefined)}
              onChange={(event) => setReason(event.target.value)}
            />
            {showsReasonError ? (
              <FormError id={REASON_ERROR_ID}>{reasonRequiredMessage}</FormError>
            ) : null}
          </>
        )}
        <StaffTextLanguageNote id={noteId} />
      </FormField>
    </form>
  );
}

function SiblingClosures({ closures }: { closures: TickQueueClosureItem[] }) {
  const language = useLanguage();
  if (closures.length === 0) return null;
  return (
    <Feedback tone="warning">
      {closures.map((closure, index) => (
        <p key={`${closure.closedInstitutionId}-${index}`}>
          {siblingSentenceOf(closure.cause, language)}
        </p>
      ))}
    </Feedback>
  );
}

function LastLeftVerified({ entry }: { entry: NonNullable<TickRequestItem["lastLeftVerified"]> }) {
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS);
  const labels = words.lastLeftVerified;
  const rows = [
    { label: labels.toStatus, value: words.statusNames[entry.toStatus] },
    ...(entry.reason === null
      ? []
      : [{ label: labels.reason, value: storedVerificationReasonIn(entry.reason, language) }]),
    ...(entry.actorUserId === null ? [] : [{ label: labels.actor, value: entry.actorUserId }]),
    { label: labels.at, value: <LocalDate value={entry.createdAt} format="shortDateTimeAt" /> },
  ];
  return (
    <div className="stack-xs">
      <h4>{labels.heading}</h4>
      <DetailList rows={rows} />
    </div>
  );
}

const requestMetaLineOf = (item: TickRequestItem, language: AppLanguage): string => {
  const { requestPaths } = tickWordsIn(language);
  return [item.institutionSlug, requestPaths[item.requestedPath]].join(" · ");
};

function InstagramSteps({
  institutionDisplayName,
  pageUrl,
  instagramUrl,
}: {
  institutionDisplayName: string;
  pageUrl: string;
  instagramUrl: string;
}) {
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS).instagram;
  const shownInstitutionName = shownStoredText(institutionDisplayName, language);
  const shownInstagramUrl = shownStoredText(instagramUrl, language);

  const copyPageUrl = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl);
      addToast({ type: "success", message: words.copied });
    } catch {
      addToast({ type: "error", message: words.copyFailed });
    }
  };

  return (
    <>
      <li className="queue-card-step">
        <span className="queue-card-step-number">1</span>
        <div className="queue-card-step-text">
          <span className="muted-copy">{words.openStep}</span>
          <span className="queue-card-step-value" title={shownInstagramUrl}>
            {shownInstagramUrl}
          </span>
        </div>
        <IconButtonLink
          href={instagramUrl}
          target="_blank"
          rel="noopener noreferrer"
          icon="link"
          variant="outline"
          label={words.openName(shownInstitutionName)}
        />
      </li>
      <li className="queue-card-step">
        <span className="queue-card-step-number">2</span>
        <div className="queue-card-step-text">
          <span className="muted-copy">{words.linkStep}</span>
          <span className="queue-card-step-value" title={pageUrl}>
            {pageUrl}
          </span>
        </div>
        <IconButton
          icon="copy"
          variant="outline"
          label={words.copyName(shownInstitutionName)}
          onClick={() => void copyPageUrl()}
        />
      </li>
    </>
  );
}

function ShortenedValue({ text }: { text: string }) {
  return (
    <span className="queue-card-shortened" title={text}>
      {text}
    </span>
  );
}

const requestFactRowsOf = (item: TickRequestItem, language: AppLanguage) => {
  const words = tickWordsIn(language);
  return [
    ...(item.submitterEmail === null
      ? []
      : [{ label: words.senderLabel, value: <ShortenedValue text={item.submitterEmail} /> }]),
    ...(item.requestedPath === "documents"
      ? [{ label: words.documentCountLabel, value: item.documentCount }]
      : []),
  ];
};

function QueueCardFacts({
  rows,
  className = "queue-card-facts",
}: {
  rows: { label: string; value: ReactNode }[];
  className?: string;
}) {
  if (rows.length === 0) return null;
  return <DetailList rows={rows} layout="stacked" className={className} />;
}

const HEADER_PAIRS_CLASS = "queue-card-facts queue-card-pairs";

function TickRequestMain({ item }: { item: TickRequestItem }) {
  const language = useLanguage();
  const factRows = requestFactRowsOf(item, language);
  const showsInstagramSteps = item.requestedPath === "instagram" && item.instagramUrl !== null;
  const showsRow = showsInstagramSteps || factRows.length > 0;
  return (
    <>
      {showsRow ? (
        <ul className="queue-card-row">
          {showsInstagramSteps && item.instagramUrl !== null ? (
            <InstagramSteps
              institutionDisplayName={item.institutionDisplayName}
              pageUrl={item.pageUrl}
              instagramUrl={item.instagramUrl}
            />
          ) : null}
          {factRows.map((row) => (
            <li key={row.label} className="queue-card-row-part">
              <QueueCardFacts rows={[row]} />
            </li>
          ))}
        </ul>
      ) : null}
      {item.closure !== null ? (
        <Feedback tone="warning">
          <p>{closureSentenceOf(item.closure.cause, language)}</p>
        </Feedback>
      ) : null}
      {item.lastLeftVerified !== null ? <LastLeftVerified entry={item.lastLeftVerified} /> : null}
      <SiblingClosures closures={item.siblingClosures} />
    </>
  );
}

function TickRequestStatus({ item, now }: { item: TickRequestItem; now: Date }) {
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS);
  const waitingDays = waitingDaysOf(item.submittedAt, now);
  return (
    <>
      <WaitingBadge
        overdue={item.overdue}
        label={waitingLabelOf(item.overdue, waitingDays, language)}
      />
      <p>
        {words.sentLead}
        <strong>
          <LocalDate value={item.submittedAt} format="shortDateTime" />
        </strong>
      </p>
    </>
  );
}

function TickRequestCard({
  item,
  now,
  isOpeningReview,
  onReview,
}: {
  item: TickRequestItem;
  now: Date;
  isOpeningReview: boolean;
  onReview: () => void;
}) {
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS);
  return (
    <QueueCard
      title={shownStoredText(item.institutionDisplayName, language)}
      meta={requestMetaLineOf(item, language)}
      main={<TickRequestMain item={item} />}
      status={<TickRequestStatus item={item} now={now} />}
      actions={
        <>
          {item.submitterWouldBeTrusted ? (
            <p className="queue-card-note-line">
              <Icon name="info" />
              {words.trustedOnApprovalNote}
            </p>
          ) : null}
          <Button type="button" size="sm" loading={isOpeningReview} onClick={onReview}>
            {words.reviewButton}
          </Button>
        </>
      }
    />
  );
}

const nameCheckFactRowsOf = (item: TickNameCheckItem, language: AppLanguage) => {
  const words = tickWordsIn(language);
  const ownerDomains = item.ownerEmailDomains.join(", ");
  return [
    ...(item.tickDomain === null ? [] : [{ label: words.tickDomainLabel, value: item.tickDomain }]),
    ...(item.ownerEmailDomains.length === 0
      ? []
      : [{ label: words.ownerEmailDomainsLabel, value: ownerDomains }]),
    ...nameCheckReasonRowsOf(item, language),
  ];
};

function TickNameCheckCard({
  item,
  now,
  onRevoke,
  onRequireProof,
  onNameOk,
}: {
  item: TickNameCheckItem;
  now: Date;
  onRevoke: () => void;
  onRequireProof: () => void;
  onNameOk: () => void;
}) {
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS);
  const waitingDays = waitingDaysOf(item.since, now);
  return (
    <QueueCard
      title={shownStoredText(item.institutionDisplayName, language)}
      meta={item.institutionSlug}
      headerAside={
        <QueueCardFacts rows={nameCheckFactRowsOf(item, language)} className={HEADER_PAIRS_CLASS} />
      }
      main={
        item.siblingClosures.length === 0 ? null : (
          <SiblingClosures closures={item.siblingClosures} />
        )
      }
      status={
        <>
          <WaitingBadge overdue={false} label={waitingLabelOf(false, waitingDays, language)} />
          <p>
            {words.waitingSinceLead}
            <strong>
              <LocalDate value={item.since} format="shortDate" />
            </strong>
          </p>
        </>
      }
      actions={
        <>
          <div className="queue-card-destructive">
            <Button type="button" variant="outline" size="sm" onClick={onRevoke}>
              {words.revokeButton}
            </Button>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onRequireProof}>
            {words.requireProofButton}
          </Button>
          <Button type="button" size="sm" leadingIcon={<Icon name="check" />} onClick={onNameOk}>
            {words.nameOkButton}
          </Button>
        </>
      }
    />
  );
}

function TickProofCard({
  item,
  onRevoke,
  onNameOk,
}: {
  item: TickProofItem;
  onRevoke: () => void;
  onNameOk: () => void;
}) {
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS);
  const rows = [
    {
      label: words.proofDueLabel,
      value: <LocalDate value={item.nameProofDueAt} format="shortDate" />,
    },
    ...(item.reminded ? [{ label: words.reminderLabel, value: words.reminderSent }] : []),
  ];
  return (
    <QueueCard
      title={shownStoredText(item.institutionDisplayName, language)}
      meta={item.institutionSlug}
      headerAside={<QueueCardFacts rows={rows} className={HEADER_PAIRS_CLASS} />}
      status={null}
      actions={
        <>
          <div className="queue-card-destructive">
            <Button type="button" variant="outline" size="sm" onClick={onRevoke}>
              {words.revokeButton}
            </Button>
          </div>
          <Button type="button" size="sm" onClick={onNameOk}>
            {words.nameOkButton}
          </Button>
        </>
      }
    />
  );
}

function TickSection({
  title,
  isEmpty,
  children,
}: {
  title: string;
  isEmpty: boolean;
  children: ReactNode;
}) {
  const words = useWords(TICK_QUEUE_WORDS);
  return (
    <section className="stack-md">
      <h2>{title}</h2>
      {isEmpty ? (
        <EmptyState
          kind="queue-clear"
          size="compact"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      ) : (
        <ul className="stack-md">{children}</ul>
      )}
    </section>
  );
}

const ALL_REQUESTS_HREF = "/admin/host-checks/centang/permintaan";

const queueUrlOf = (
  section: TickQueueSection | undefined,
  page: number,
  pageSize: number,
  institutionSlug: string | undefined,
): string => {
  if (section === undefined) return QUEUE_URL;
  const params = new URLSearchParams({ section, ...queuePageParamsOf(page, pageSize) });
  if (institutionSlug !== undefined) params.set("institution", institutionSlug);
  return `${QUEUE_URL}?${params}`;
};

// The staff Centang queue: tick requests, name checks and running name proofs, each decided
// through its own route.
// The three lists of the Centang queue, each on its own page.
export type TickQueueSection = "requests" | "nameChecks" | "runningProofs";

export function TickQueue({
  section,
  institutionSlug,
}: {
  section?: TickQueueSection;
  // Narrows the list of requests to the one waiting request of this institution.
  institutionSlug?: string;
} = {}) {
  const { addToast } = useToast();
  const { openModal, closeModal } = useModal();
  const language = useLanguage();
  const words = useWords(TICK_QUEUE_WORDS);
  // The loaders read the language from here, so a change of language does not load the queue again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const [openingReviewId, setOpeningReviewId] = useState<string | null>(null);
  const { page, pageSize, pagingPropsFor } = useServerPagedRows(
    QUEUE_PAGE_SIZE,
    queue.status === "ready" ? queue.total : null,
  );
  const queueUrl = queueUrlOf(section, page, pageSize, institutionSlug);

  // Reads the queue, one page of one list when a section is shown, or answers null after a toast.
  // It sets no state, so the effect below, its only caller, can drop the answer of a read that is no
  // longer current.
  const fetchTickQueue = useCallback(async (): Promise<TickQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        const message = tickWordsIn(languageRef.current).queueLoadFailed;
        addToast({ type: "error", message });
        return null;
      }
      const payload = (await response.json()) as { tickQueue: TickQueueItems; total?: number };
      return { items: payload.tickQueue, total: payload.total ?? 0 };
    } catch {
      const message = tickWordsIn(languageRef.current).queueConnectionFailed;
      addToast({ type: "error", message });
      return null;
    }
  }, [addToast, queueUrl]);

  // A reload asks the effect below to read again, so it always reads the page that is open, even when
  // a pop-up closed earlier calls it after the reviewer moved on.
  const [reloadCount, setReloadCount] = useState(0);
  const reload = useCallback(() => {
    setQueue({ status: "loading" });
    setReloadCount((count) => count + 1);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchTickQueue().then((loaded) => {
      if (active) setQueue(queueStateOf(loaded, queueUrl));
    });
    return () => {
      active = false;
    };
  }, [fetchTickQueue, queueUrl, reloadCount]);

  const openReview = async (submissionId: string) => {
    setOpeningReviewId(submissionId);
    try {
      const response = await fetch(`${SUBMISSION_URL}/${submissionId}`);
      if (!response.ok) {
        const message = tickWordsIn(languageRef.current).detailLoadFailed;
        addToast({ type: "error", message });
        return;
      }
      const payload = (await response.json()) as { submission: SubmissionDetail };
      openModal({
        title: tickWordsIn(languageRef.current).review.title,
        body: (
          <ReviewPanelBody
            detail={payload.submission}
            closeModal={closeModal}
            onReviewed={reload}
          />
        ),
        wide: true,
        actions: [],
      });
    } catch {
      const message = tickWordsIn(languageRef.current).detailConnectionFailed;
      addToast({ type: "error", message });
    } finally {
      setOpeningReviewId(null);
    }
  };

  // The pop-up shows the waiting and a refusal, so this reports an outcome and toasts only the
  // success.
  const sendDecision = useCallback(
    async (decision: DecisionRequest): Promise<ModalOutcome> => {
      try {
        const response = await fetch(decision.url, {
          method: decision.method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(decision.body),
        });
        if (!response.ok) {
          const message = await refusalMessageOf(response, decision.fallback, language);
          return { ok: false, message };
        }
        addToast({ type: "success", message: decision.successMessage });
        reload();
        return { ok: true };
      } catch {
        return { ok: false, message: words.requestNotSent };
      }
    },
    [addToast, reload, language, words],
  );

  const nameCheckUrlOf = (institutionId: string): string =>
    `${NAME_CHECK_URL}/${encodeURIComponent(institutionId)}/name-check`;

  const openNameOk = (institutionId: string, isProofRunning: boolean) => {
    const sendNameOk = (reason: string) => {
      const body = reason === "" ? { decision: "name_ok" } : { decision: "name_ok", reason };
      return sendDecision({
        url: nameCheckUrlOf(institutionId),
        method: "POST",
        body,
        successMessage: words.nameOkDone,
        fallback: words.nameOkFallback,
      });
    };
    openModal({
      title: words.nameOk.title,
      wide: true,
      formId: NAME_OK_FORM_ID,
      body: (
        <ReasonForm
          formId={NAME_OK_FORM_ID}
          sentence={words.nameOk.sentence}
          isReasonRequired={isProofRunning}
          hasLimit
          isReadOutsideStaff={false}
          onSubmit={sendNameOk}
        />
      ),
      actions: [
        { label: words.nameOk.dismissButton },
        { label: words.nameOk.confirmButton, variant: "primary" },
      ],
    });
  };

  const openRequireProof = (institutionId: string) => {
    const sendRequireProof = (reason: string) =>
      sendDecision({
        url: nameCheckUrlOf(institutionId),
        method: "POST",
        body: { decision: "require_proof", reason },
        successMessage: words.requireProofDone,
        fallback: words.requireProofFallback,
      });
    openModal({
      title: words.requireProof.title,
      wide: true,
      formId: REQUIRE_PROOF_FORM_ID,
      body: (
        <ReasonForm
          formId={REQUIRE_PROOF_FORM_ID}
          sentence={words.requireProof.sentence}
          isReasonRequired
          hasLimit
          isReadOutsideStaff
          onSubmit={sendRequireProof}
        />
      ),
      actions: [
        { label: words.requireProof.dismissButton },
        { label: words.requireProof.confirmButton, variant: "primary" },
      ],
    });
  };

  const openRevoke = ({
    institutionId,
    institutionDisplayName,
  }: {
    institutionId: string;
    institutionDisplayName: string;
  }) => {
    const sendRevoke = (reason: string) =>
      sendDecision({
        url: `${VERIFY_URL}/${encodeURIComponent(institutionId)}/verify`,
        method: "PATCH",
        body: { targetStatus: "rejected", reason },
        successMessage: words.revokeDone,
        fallback: words.revokeFallback,
      });
    openModal({
      title: words.revoke.title(shownStoredText(institutionDisplayName, language)),
      wide: true,
      formId: REVOKE_FORM_ID,
      body: (
        <ReasonForm
          formId={REVOKE_FORM_ID}
          sentence={words.revoke.sentence}
          isReasonRequired
          hasLimit={false}
          isReadOutsideStaff
          onSubmit={sendRevoke}
        />
      ),
      actions: [
        { label: words.revoke.dismissButton },
        { label: words.revoke.confirmButton, variant: "primary", tone: "danger" },
      ],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label={words.loadingName}
      >
        <Skeleton variant="media" />
        <Skeleton variant="media" />
        <Skeleton variant="media" />
      </div>
    );
  }

  if (queue.status === "failed") {
    return (
      <EmptyState
        kind="not-found"
        title={words.failedTitle}
        description={words.failedDescription}
        action={{ label: words.reloadButton, onSelect: reload }}
      />
    );
  }

  const { requests, nameChecks, runningProofs } = queue.items;
  const now = queue.loadedAt;
  const shownCount = section === undefined ? 1 : queue.items[section].length;
  // Without a section the queue shows every list, as a test of one card needs it.
  const shows = (list: TickQueueSection): boolean => section === undefined || section === list;

  return (
    <div className="stack-md">
      {institutionSlug === undefined ? null : (
        <p className="search-result-line" role="status">
          {words.requestsOf(institutionSlug)}
          <ButtonLink href={ALL_REQUESTS_HREF} variant="link" size="sm">
            {words.showAll}
          </ButtonLink>
        </p>
      )}
      {shows("requests") ? (
        <TickSection title={words.sections.requests} isEmpty={requests.length === 0}>
          {requests.map((item) => (
            <TickRequestCard
              key={item.submissionId}
              item={item}
              now={now}
              isOpeningReview={openingReviewId === item.submissionId}
              onReview={() => void openReview(item.submissionId)}
            />
          ))}
        </TickSection>
      ) : null}
      {shows("nameChecks") ? (
        <TickSection title={words.sections.nameChecks} isEmpty={nameChecks.length === 0}>
          {nameChecks.map((item) => (
            <TickNameCheckCard
              key={item.institutionId}
              item={item}
              now={now}
              onRevoke={() => openRevoke(item)}
              onRequireProof={() => openRequireProof(item.institutionId)}
              onNameOk={() => openNameOk(item.institutionId, false)}
            />
          ))}
        </TickSection>
      ) : null}
      {shows("runningProofs") ? (
        <TickSection title={words.sections.runningProofs} isEmpty={runningProofs.length === 0}>
          {runningProofs.map((item) => (
            <TickProofCard
              key={item.institutionId}
              item={item}
              onRevoke={() => openRevoke(item)}
              onNameOk={() => openNameOk(item.institutionId, true)}
            />
          ))}
        </TickSection>
      ) : null}
      {section === undefined ? null : (
        <TablePaging
          label={words.pagingName}
          className="card-list-paging"
          {...pagingPropsFor(shownCount)}
        />
      )}
    </div>
  );
}
