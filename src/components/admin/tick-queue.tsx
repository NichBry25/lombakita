"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { formatRupiah } from "@/lib/finance/payment-display";
import { INSTITUTION_TYPE_LABELS } from "@/lib/institutions/type-labels";
import {
  resolveVerificationRefusalMessage,
  VERIFICATION_REFUSAL_COPY,
} from "@/lib/institutions/verification-refusal-copy";
import { INSTITUTION_VERIFICATION_STATUS_LABELS } from "@/lib/institutions/verification-status-labels";
import { formatDisplayToken } from "@/lib/text/capitalize";
import type { InstitutionType, InstitutionVerificationStatus } from "@/server/db/schema";
import { DOCUMENT_TYPE_LABELS } from "@/server/institution-verification/verification-requirements";
import { QueueCard } from "./queue-card";
import { waitingDaysOf, waitingLabelOf } from "./queue-waiting";
import { WaitingBadge } from "./waiting-badge";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageCountOf, queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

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

const REASON_REQUIRED_MESSAGE = VERIFICATION_REFUSAL_COPY.verification_reason_required;

const QUEUE_LOAD_FALLBACK = "Gagal memuat antrean verifikasi.";
const QUEUE_LOAD_NETWORK_MESSAGE = "Terjadi kesalahan.";
const DETAIL_LOAD_FALLBACK = "Gagal memuat detail pengajuan.";
const DETAIL_LOAD_NETWORK_MESSAGE = "Terjadi kesalahan saat memuat detail.";
const DECISION_NETWORK_MESSAGE = "Terjadi kesalahan saat memproses keputusan.";

const DECISION_FALLBACK: Record<"approved" | "rejected", string> = {
  approved: "Pengajuan gagal disetujui. Coba lagi.",
  rejected: "Pengajuan gagal ditolak. Coba lagi.",
};

const NAME_OK_FALLBACK = "Nama gagal ditandai sesuai. Coba lagi.";
const REQUIRE_PROOF_FALLBACK = "Bukti nama gagal diminta. Coba lagi.";
const REVOKE_FALLBACK = "Centang gagal dicabut. Coba lagi.";

const APPROVED_TRUSTED_MESSAGE =
  "Disetujui. Institusi ini kini mendapat centang dan pengirimnya tepercaya.";
const APPROVED_MESSAGE = "Disetujui. Institusi ini kini mendapat centang.";
const TURNED_DOWN_MESSAGE = "Permintaan ditolak dan keluar dari antrean.";
const NAME_OK_MESSAGE = "Nama ditandai sesuai.";
const REQUIRE_PROOF_MESSAGE = "Bukti nama diminta. Batasnya 28 hari dari sekarang.";
const REVOKE_MESSAGE = "Centang dicabut.";

const NAME_OK_SENTENCE = "Centang tetap ada, dan lomba berbayar institusi ini dapat tayang.";
const REQUIRE_PROOF_SENTENCE =
  "Pemilik punya 28 hari untuk mengirim bukti nama lewat dokumen. Jika tidak ada bukti, centang hilang pada hari ke-29.";
const REVOKE_SENTENCE =
  "Institusi ini kehilangan centang dan hanya bisa mendapatkannya lagi lewat dokumen.";

const TRUSTED_ON_APPROVAL_NOTE = "Jika disetujui, pengirim juga menjadi penyelenggara tepercaya.";
const LINK_COPIED_MESSAGE = "Tautan disalin.";
const LINK_COPY_FAILED_MESSAGE = "Tautan gagal disalin. Salin dengan tangan.";
const LAST_LEFT_VERIFIED_HEADING = "Terakhir kehilangan centang";
const SIBLING_CLOSED_BY_STAFF =
  "Institusi lain milik pemilik yang sama dicabut centangnya oleh staf.";
const SIBLING_CLOSED_AUTOMATICALLY =
  "Institusi lain milik pemilik yang sama kehilangan centang secara otomatis.";

const DOCUMENT_COLUMNS: readonly TableColumn[] = [
  { key: "type", header: "Tipe", kind: "name" },
  { key: "fileName", header: "Nama file", kind: "text" },
  { key: "format", header: "Format", kind: "text" },
];

// The moment is taken here, when the answer arrives, so the waiting days of every card agree and a
// render stays pure.
const queueStateOf = (loaded: TickQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url, loadedAt: new Date() };
};

// The one place a refusal of any decision of this queue becomes the operator's words.
const refusalMessageOf = async (response: Response, fallback: string): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string; details?: { cause?: unknown } };
  } | null;
  return resolveVerificationRefusalMessage(payload?.error, fallback);
};

const closureSentenceOf = (cause: TickQueueClosureItem["cause"]): string =>
  VERIFICATION_REFUSAL_COPY[`institution_tick_closed_needs_documents:${cause}`] ?? "";

const siblingSentenceOf = (cause: TickQueueClosureItem["cause"]): string =>
  cause === "staff" ? SIBLING_CLOSED_BY_STAFF : SIBLING_CLOSED_AUTOMATICALLY;

const approvalMessageOf = (trustedSubmitter: boolean | undefined): string =>
  trustedSubmitter === true ? APPROVED_TRUSTED_MESSAGE : APPROVED_MESSAGE;

const paidDraftRowOf = (draft: NonNullable<TickNameCheckItem["paidDraft"]>) => {
  const fee = formatRupiah(draft.feeAmount, draft.feeCurrency ?? "IDR");
  return { label: "Lomba berbayar", value: `${draft.title} · ${fee}` };
};

const nameCheckReasonRowsOf = (item: TickNameCheckItem) => {
  if (item.paidDraft !== null) return [paidDraftRowOf(item.paidDraft)];
  if (item.reportedCompetition !== null) {
    return [{ label: "Lomba dilaporkan", value: item.reportedCompetition.title }];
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
  // Which decision is in flight, so the spinner lands on the button the reviewer pressed.
  const [pendingDecision, setPendingDecision] = useState<"approved" | "rejected" | null>(null);
  const { addToast } = useToast();

  const documentRows: TableRowData[] = detail.documents.map((doc) => ({
    key: doc.id,
    cells: {
      type: DOCUMENT_TYPE_LABELS[doc.documentType] ?? formatDisplayToken(doc.documentType),
      fileName: doc.originalFileName,
      format: doc.contentType,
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
        addToast({
          type: "error",
          message: await refusalMessageOf(response, DECISION_FALLBACK[decision]),
        });
        return;
      }
      const answer = (await response.json()) as { trustedSubmitter?: boolean };
      const message =
        decision === "approved" ? approvalMessageOf(answer.trustedSubmitter) : TURNED_DOWN_MESSAGE;
      addToast({ type: "success", message });
      closeModal();
      onReviewed();
    } catch {
      addToast({ type: "error", message: DECISION_NETWORK_MESSAGE });
    } finally {
      setPendingDecision(null);
    }
  };

  return (
    <div className="stack-md admin-review-panel">
      <p className="muted-copy">
        <strong>{detail.institutionDisplayName}</strong> →{" "}
        {INSTITUTION_TYPE_LABELS[detail.targetInstitutionType]}
        {detail.proposedDisplayName && (
          <span className="admin-proposed-name">
            Nama: &ldquo;{detail.proposedDisplayName}&rdquo;
          </span>
        )}
      </p>

      {detail.documents.length > 0 && (
        <div className="stack-sm">
          <FormLabelText as="p">Dokumen</FormLabelText>
          <Table label="Dokumen" columns={DOCUMENT_COLUMNS} rows={documentRows} />
        </div>
      )}

      <div className="form-field">
        <FormLabel htmlFor="reviewer-notes-textarea" optional>
          Catatan reviewer
        </FormLabel>
        <FormTextarea
          id="reviewer-notes-textarea"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder="Catatan untuk pemilik institusi..."
        />
      </div>

      <div className="modal-actions">
        <Button variant="outline" onClick={() => closeModal()} disabled={pendingDecision !== null}>
          Batal
        </Button>
        <Button
          variant="primary"
          onClick={() => void submitDecision("rejected")}
          loading={pendingDecision === "rejected"}
          disabled={pendingDecision !== null}
        >
          Tolak
        </Button>
        <Button
          onClick={() => void submitDecision("approved")}
          loading={pendingDecision === "approved"}
          disabled={pendingDecision !== null}
        >
          Setujui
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
  onSubmit,
}: {
  formId: string;
  sentence: string;
  isReasonRequired: boolean;
  hasLimit: boolean;
  onSubmit: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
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
          Alasan
        </FormLabel>
        {hasLimit ? (
          <FormTextareaWithLimit
            id={REASON_FIELD_ID}
            value={reason}
            maxLength={REASON_MAX_LENGTH}
            rows={4}
            error={showsReasonError ? REASON_REQUIRED_MESSAGE : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        ) : (
          <>
            <FormTextarea
              id={REASON_FIELD_ID}
              value={reason}
              rows={4}
              aria-invalid={showsReasonError ? true : undefined}
              aria-describedby={showsReasonError ? REASON_ERROR_ID : undefined}
              onChange={(event) => setReason(event.target.value)}
            />
            {showsReasonError ? (
              <FormError id={REASON_ERROR_ID}>{REASON_REQUIRED_MESSAGE}</FormError>
            ) : null}
          </>
        )}
      </FormField>
    </form>
  );
}

function SiblingClosures({ closures }: { closures: TickQueueClosureItem[] }) {
  if (closures.length === 0) return null;
  return (
    <Feedback tone="warning">
      {closures.map((closure, index) => (
        <p key={`${closure.closedInstitutionId}-${index}`}>{siblingSentenceOf(closure.cause)}</p>
      ))}
    </Feedback>
  );
}

function LastLeftVerified({ entry }: { entry: NonNullable<TickRequestItem["lastLeftVerified"]> }) {
  const rows = [
    { label: "Ke", value: INSTITUTION_VERIFICATION_STATUS_LABELS[entry.toStatus] },
    ...(entry.reason === null ? [] : [{ label: "Alasan", value: entry.reason }]),
    ...(entry.actorUserId === null ? [] : [{ label: "Aktor", value: entry.actorUserId }]),
    { label: "Waktu", value: <LocalDate value={entry.createdAt} format="shortDateTime" /> },
  ];
  return (
    <div className="stack-xs">
      <h4>{LAST_LEFT_VERIFIED_HEADING}</h4>
      <DetailList rows={rows} />
    </div>
  );
}

const REQUEST_PATH_LABELS: Record<TickRequestItem["requestedPath"], string> = {
  instagram: "Verifikasi lewat Instagram",
  documents: "Verifikasi lewat dokumen",
};

const requestMetaLineOf = (item: TickRequestItem): string =>
  [item.institutionSlug, REQUEST_PATH_LABELS[item.requestedPath]].join(" · ");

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

  const copyPageUrl = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl);
      addToast({ type: "success", message: LINK_COPIED_MESSAGE });
    } catch {
      addToast({ type: "error", message: LINK_COPY_FAILED_MESSAGE });
    }
  };

  return (
    <>
      <li className="queue-card-step">
        <span className="queue-card-step-number">1</span>
        <div className="queue-card-step-text">
          <span className="muted-copy">Buka profil Instagram ini</span>
          <span className="queue-card-step-value" title={instagramUrl}>
            {instagramUrl}
          </span>
        </div>
        <IconButtonLink
          href={instagramUrl}
          target="_blank"
          rel="noopener noreferrer"
          icon="link"
          variant="outline"
          label={`Buka profil Instagram ${institutionDisplayName}`}
        />
      </li>
      <li className="queue-card-step">
        <span className="queue-card-step-number">2</span>
        <div className="queue-card-step-text">
          <span className="muted-copy">Pastikan tautan ini ada di bio</span>
          <span className="queue-card-step-value" title={pageUrl}>
            {pageUrl}
          </span>
        </div>
        <IconButton
          icon="copy"
          variant="outline"
          label={`Salin tautan halaman ${institutionDisplayName}`}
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

const requestFactRowsOf = (item: TickRequestItem) => [
  ...(item.submitterEmail === null
    ? []
    : [{ label: "Pengirim", value: <ShortenedValue text={item.submitterEmail} /> }]),
  ...(item.requestedPath === "documents" ? [{ label: "Dokumen", value: item.documentCount }] : []),
];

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
  const factRows = requestFactRowsOf(item);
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
          <p>{closureSentenceOf(item.closure.cause)}</p>
        </Feedback>
      ) : null}
      {item.lastLeftVerified !== null ? <LastLeftVerified entry={item.lastLeftVerified} /> : null}
      <SiblingClosures closures={item.siblingClosures} />
    </>
  );
}

function TickRequestStatus({ item, now }: { item: TickRequestItem; now: Date }) {
  const waitingDays = waitingDaysOf(item.submittedAt, now);
  return (
    <>
      <WaitingBadge overdue={item.overdue} label={waitingLabelOf(item.overdue, waitingDays)} />
      <p>
        {"Dikirim "}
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
  return (
    <QueueCard
      title={item.institutionDisplayName}
      meta={requestMetaLineOf(item)}
      main={<TickRequestMain item={item} />}
      status={<TickRequestStatus item={item} now={now} />}
      actions={
        <>
          {item.submitterWouldBeTrusted ? (
            <p className="queue-card-note-line">
              <Icon name="info" />
              {TRUSTED_ON_APPROVAL_NOTE}
            </p>
          ) : null}
          <Button type="button" size="sm" loading={isOpeningReview} onClick={onReview}>
            Tinjau
          </Button>
        </>
      }
    />
  );
}

const nameCheckFactRowsOf = (item: TickNameCheckItem) => [
  ...(item.tickDomain === null ? [] : [{ label: "Domain centang", value: item.tickDomain }]),
  ...(item.ownerEmailDomains.length === 0
    ? []
    : [{ label: "Domain Email organisasi pemilik", value: item.ownerEmailDomains.join(", ") }]),
  ...nameCheckReasonRowsOf(item),
];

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
  const waitingDays = waitingDaysOf(item.since, now);
  return (
    <QueueCard
      title={item.institutionDisplayName}
      meta={item.institutionSlug}
      headerAside={
        <QueueCardFacts rows={nameCheckFactRowsOf(item)} className={HEADER_PAIRS_CLASS} />
      }
      main={
        item.siblingClosures.length === 0 ? null : (
          <SiblingClosures closures={item.siblingClosures} />
        )
      }
      status={
        <>
          <WaitingBadge overdue={false} label={waitingLabelOf(false, waitingDays)} />
          <p>
            {"Menunggu sejak "}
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
              Cabut centang
            </Button>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onRequireProof}>
            Minta bukti nama
          </Button>
          <Button type="button" size="sm" leadingIcon={<Icon name="check" />} onClick={onNameOk}>
            Nama sesuai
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
  const rows = [
    { label: "Batas bukti", value: <LocalDate value={item.nameProofDueAt} format="shortDate" /> },
    ...(item.reminded ? [{ label: "Pengingat", value: "Terkirim" }] : []),
  ];
  return (
    <QueueCard
      title={item.institutionDisplayName}
      meta={item.institutionSlug}
      headerAside={<QueueCardFacts rows={rows} className={HEADER_PAIRS_CLASS} />}
      status={null}
      actions={
        <>
          <div className="queue-card-destructive">
            <Button type="button" variant="outline" size="sm" onClick={onRevoke}>
              Cabut centang
            </Button>
          </div>
          <Button type="button" size="sm" onClick={onNameOk}>
            Nama sesuai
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
  return (
    <section className="stack-md">
      <h2>{title}</h2>
      {isEmpty ? (
        <EmptyState
          kind="queue-clear"
          size="compact"
          title="Antrean sudah bersih"
          description="Tidak ada yang menunggu."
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
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const [openingReviewId, setOpeningReviewId] = useState<string | null>(null);
  const { page, setPage, pageSize, changePageSize } = useServerPagedRows(QUEUE_PAGE_SIZE);
  const queueUrl = queueUrlOf(section, page, pageSize, institutionSlug);

  // Reads the queue, one page of one list when a section is shown, or answers null after a toast.
  // It sets no state, so the mount effect and the reload can both await it.
  const fetchTickQueue = useCallback(async (): Promise<TickQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        addToast({ type: "error", message: QUEUE_LOAD_FALLBACK });
        return null;
      }
      const payload = (await response.json()) as { tickQueue: TickQueueItems; total?: number };
      return { items: payload.tickQueue, total: payload.total ?? 0 };
    } catch {
      addToast({ type: "error", message: QUEUE_LOAD_NETWORK_MESSAGE });
      return null;
    }
  }, [addToast, queueUrl]);

  const reload = useCallback(async () => {
    setQueue({ status: "loading" });
    const loaded = await fetchTickQueue();
    setQueue(queueStateOf(loaded, queueUrl));
  }, [fetchTickQueue, queueUrl]);

  useEffect(() => {
    let active = true;
    void fetchTickQueue().then((loaded) => {
      if (active) setQueue(queueStateOf(loaded, queueUrl));
    });
    return () => {
      active = false;
    };
  }, [fetchTickQueue, queueUrl]);

  const openReview = async (submissionId: string) => {
    setOpeningReviewId(submissionId);
    try {
      const response = await fetch(`${SUBMISSION_URL}/${submissionId}`);
      if (!response.ok) {
        addToast({ type: "error", message: DETAIL_LOAD_FALLBACK });
        return;
      }
      const payload = (await response.json()) as { submission: SubmissionDetail };
      openModal({
        title: "Tinjau pengajuan",
        body: (
          <ReviewPanelBody
            detail={payload.submission}
            closeModal={closeModal}
            onReviewed={() => void reload()}
          />
        ),
        wide: true,
        actions: [],
      });
    } catch {
      addToast({ type: "error", message: DETAIL_LOAD_NETWORK_MESSAGE });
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
          return { ok: false, message: await refusalMessageOf(response, decision.fallback) };
        }
        addToast({ type: "success", message: decision.successMessage });
        void reload();
        return { ok: true };
      } catch {
        return { ok: false, message: NETWORK_ERROR_MESSAGE };
      }
    },
    [addToast, reload],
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
        successMessage: NAME_OK_MESSAGE,
        fallback: NAME_OK_FALLBACK,
      });
    };
    openModal({
      title: "Nama sesuai?",
      wide: true,
      formId: NAME_OK_FORM_ID,
      body: (
        <ReasonForm
          formId={NAME_OK_FORM_ID}
          sentence={NAME_OK_SENTENCE}
          isReasonRequired={isProofRunning}
          hasLimit
          onSubmit={sendNameOk}
        />
      ),
      actions: [{ label: "Batal" }, { label: "Nama sesuai", variant: "primary" }],
    });
  };

  const openRequireProof = (institutionId: string) => {
    const sendRequireProof = (reason: string) =>
      sendDecision({
        url: nameCheckUrlOf(institutionId),
        method: "POST",
        body: { decision: "require_proof", reason },
        successMessage: REQUIRE_PROOF_MESSAGE,
        fallback: REQUIRE_PROOF_FALLBACK,
      });
    openModal({
      title: "Minta bukti nama?",
      wide: true,
      formId: REQUIRE_PROOF_FORM_ID,
      body: (
        <ReasonForm
          formId={REQUIRE_PROOF_FORM_ID}
          sentence={REQUIRE_PROOF_SENTENCE}
          isReasonRequired
          hasLimit
          onSubmit={sendRequireProof}
        />
      ),
      actions: [{ label: "Batal" }, { label: "Minta bukti nama", variant: "primary" }],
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
        successMessage: REVOKE_MESSAGE,
        fallback: REVOKE_FALLBACK,
      });
    openModal({
      title: `Cabut centang ${institutionDisplayName}?`,
      wide: true,
      formId: REVOKE_FORM_ID,
      body: (
        <ReasonForm
          formId={REVOKE_FORM_ID}
          sentence={REVOKE_SENTENCE}
          isReasonRequired
          hasLimit={false}
          onSubmit={sendRevoke}
        />
      ),
      actions: [{ label: "Batal" }, { label: "Cabut centang", variant: "primary", tone: "danger" }],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label="Memuat antrean verifikasi"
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
        title="Antrean belum dapat dimuat"
        description="Muat ulang untuk mencoba lagi."
        action={{ label: "Muat ulang", onSelect: () => void reload() }}
      />
    );
  }

  const { requests, nameChecks, runningProofs } = queue.items;
  const now = queue.loadedAt;
  // A decision can empty the last page of a list, so the list steps back to the page before it.
  const shownCount = section === undefined ? 1 : queue.items[section].length;
  if (shownCount === 0 && page > 1) {
    setPage(page - 1);
    return null;
  }
  // Without a section the queue shows every list, as a test of one card needs it.
  const shows = (list: TickQueueSection): boolean => section === undefined || section === list;

  return (
    <div className="stack-md">
      {institutionSlug === undefined ? null : (
        <p className="search-result-line" role="status">
          {`Permintaan centang dari ${institutionSlug}`}
          <ButtonLink href={ALL_REQUESTS_HREF} variant="link" size="sm">
            Tampilkan semua
          </ButtonLink>
        </p>
      )}
      {shows("requests") ? (
        <TickSection title="Permintaan centang" isEmpty={requests.length === 0}>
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
        <TickSection title="Pemeriksaan nama" isEmpty={nameChecks.length === 0}>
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
        <TickSection title="Bukti nama berjalan" isEmpty={runningProofs.length === 0}>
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
          label="Halaman antrean centang"
          className="card-list-paging"
          firstIndex={(page - 1) * pageSize}
          shownCount={shownCount}
          total={queue.total}
          page={page}
          totalPages={queuePageCountOf(queue.total, pageSize)}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={changePageSize}
        />
      )}
    </div>
  );
}
