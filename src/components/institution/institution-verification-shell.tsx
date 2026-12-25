"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useModal, useToast } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import {
  Button,
  CountPill,
  EmptyState,
  Feedback,
  FormHelp,
  FormInput,
  FormLabel,
  HeaderPictureTile,
  Icon,
  IconButton,
  TileHeader,
  Skeleton,
  Table,
  type TableColumn,
  type TableRowData,
  UploadProgressBar,
} from "@/components/ui";
import {
  DOCUMENT_TYPE_LABELS,
  REQUIRED_DOCUMENTS_BY_TYPE,
  VERIFICATION_FILE_ACCEPT_ATTRIBUTE,
  VERIFICATION_FILE_MAX_BYTES,
  verificationContentTypeOf,
} from "@/server/institution-verification/verification-requirements";
import type {
  TickPageClosureCause,
  TickPageState,
} from "@/server/institution-verification/tick-service";
import type { TickPath } from "@/server/institution-verification/tick-transition";
import type { InstitutionType } from "@/server/db/schema";
import { INSTITUTION_TYPE_LABELS } from "@/lib/institutions/type-labels";
import { VERIFICATION_REFUSAL_COPY } from "@/lib/institutions/verification-refusal-copy";
import { formatDisplayToken } from "@/lib/text/capitalize";
import {
  EMPTY_FILE_MESSAGE,
  errorMessageFor,
  NETWORK_ERROR_MESSAGE,
  RELOAD_THEN_UPLOAD_MESSAGE,
} from "@/lib/errors/error-copy";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress, type UploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";

type SubmissionItem = {
  id: string;
  targetInstitutionType: InstitutionType;
  proposedDisplayName: string | null;
  status: "pending_review" | "approved" | "rejected";
  submittedAt: string;
  reviewedAt: string | null;
  reviewerNotes: string | null;
  documentCount: number;
};

const STATUS_LABELS: Record<SubmissionItem["status"], string> = {
  pending_review: "Menunggu ditinjau",
  approved: "Disetujui",
  rejected: "Ditolak",
};

const HISTORY_COLUMNS: readonly TableColumn[] = [
  { key: "target", header: "Tipe tujuan", kind: "name", nowrap: true },
  { key: "status", header: "Status", kind: "pill" },
  { key: "documents", header: "Dokumen", kind: "number" },
  { key: "submittedAt", header: "Dikirim", kind: "date" },
  { key: "notes", header: "Catatan", kind: "wrap" },
];

const submissionStatusTone = (status: SubmissionItem["status"]): string => {
  if (status === "approved") return "open";
  if (status === "rejected") return "closing";
  return "awaiting";
};

const buildHistoryRow = (submission: SubmissionItem): TableRowData => ({
  key: submission.id,
  cells: {
    target: INSTITUTION_TYPE_LABELS[submission.targetInstitutionType],
    status: (
      <span className="status-badge" data-status={submissionStatusTone(submission.status)}>
        {STATUS_LABELS[submission.status]}
      </span>
    ),
    documents: submission.documentCount,
    submittedAt: <LocalDate value={submission.submittedAt} format="shortDate" />,
    notes: submission.reviewerNotes,
  },
});

// A tick that staff gave directly leaves no submission, so the history shows it as a row of its own.
const buildStaffTickRow = (verifiedAt: string): TableRowData => ({
  key: "staff-tick",
  cells: {
    target: "Diverifikasi oleh staf Lombakita",
    status: null,
    documents: null,
    submittedAt: <LocalDate value={verifiedAt} format="shortDate" />,
    notes: null,
  },
});

type DocField = {
  documentType: string;
  fileName: string;
  file: File | null;
};

type DocumentUploadTarget = { documentType: string; uploadUrl: string; r2Key: string };

type PendingPath = "domain" | "instagram" | "documents";

type InstitutionVerificationShellProps = {
  institutionSlug: string;
  expectedUserId: string;
  institutionId: string;
  // The institution's type, fixed at creation. Verification proves it and never chooses it. It
  // decides whether the Dokumen card offers the form and which closure sentence the page reads.
  institutionType: InstitutionType;
  displayName: string;
  logoUrl: string | null;
  pageUrl: string;
  // Read server-side from the institution's own verification_status. A verified workspace gets no
  // Email organisasi card, and gets the Instagram and Dokumen cards only while its tick path is
  // domain. The server refuses every other request, and it also refuses an Instagram request on a
  // domain tick, so on a domain tick the Instagram card shows that refusal's sentence in place of
  // its form.
  isVerified: boolean;
  // Non-null only while the institution itself sits at 'rejected' — either a denial or a revoked
  // verification. It is the instruction the owner works from, so it renders as page content that
  // survives a reload, never as a toast.
  rejectionReason: string | null;
  tickPath: TickPath | null;
  // When the institution was verified, as an ISO string. A staff tick shows it as a row of the
  // history, because that tick has no submission behind it.
  verifiedAt: string | null;
  nameChecked: boolean;
  nameProofDueAt: string | null;
  tickState: TickPageState;
  // Staff suspended the workspace. Its tick stays as it was, but nothing it runs is public.
  isSuspended: boolean;
};

const SUSPENDED_WORKSPACE_TITLE = "Institusi ditangguhkan";
const SUSPENDED_WORKSPACE_BODY =
  "Staf Lombakita menangguhkan institusi ini. Halaman publik dan lombanya tidak tampil untuk umum selama penangguhan.";

const SUBMIT_FALLBACK = "Pengajuan gagal dikirim. Coba lagi.";

const verificationSentence = (code: string): string =>
  errorMessageFor(code, VERIFICATION_REFUSAL_COPY, SUBMIT_FALLBACK);

const LIVE_PAID_SENTENCE = verificationSentence("institution_tick_live_paid_competition");
const NAME_PROOF_NEEDS_DOCUMENTS_SENTENCE = verificationSentence(
  "institution_name_proof_needs_documents",
);
const TICK_ALREADY_HELD_SENTENCE =
  "Institusi ini sudah memiliki centang. Kirim dokumen bila staf meminta bukti nama.";
const DOMAIN_MISMATCH_SENTENCE =
  "Domain email organisasi Anda tidak sama dengan domain situs web institusi ini.";
const NOT_APPLICABLE_SENTENCE =
  "Institusi pribadi mendapat centang lewat email organisasi atau media sosial.";

const DOCUMENT_TOO_LARGE_SENTENCE = "Ukuran berkas melebihi 50 MB.";

const SUBMIT_ERROR_COPY: Partial<Record<string, string>> = {
  forbidden: "Hanya akun penyelenggara yang dapat mengajukan verifikasi institusi.",
  rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
  invalid_payload: RELOAD_THEN_UPLOAD_MESSAGE,
  verification_document_too_large: DOCUMENT_TOO_LARGE_SENTENCE,
  verification_storage_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  institution_not_found: "Institusi tidak ditemukan, atau Anda bukan pemiliknya.",
  institution_verification_not_applicable: NOT_APPLICABLE_SENTENCE,
  institution_already_verified: "Institusi ini sudah terverifikasi.",
  institution_tick_no_name_proof_asked:
    "Institusi ini sudah bercentang dan staf tidak meminta bukti nama, jadi tidak ada dokumen yang perlu dikirim.",
  missing_required_documents: "Lengkapi semua dokumen yang dibutuhkan lalu kirim lagi.",
  verification_document_type_not_required:
    "Ada dokumen yang tidak dibutuhkan untuk tipe institusi ini. Muat ulang halaman lalu kirim lagi.",
  verification_document_type_repeated:
    "Satu jenis dokumen terkirim lebih dari sekali. Muat ulang halaman lalu kirim lagi.",
  verification_document_file_type_not_allowed:
    "Format berkas tidak didukung. Gunakan PDF, JPG, JPEG, PNG, atau WEBP.",
  verification_submission_already_pending:
    "Pengajuan verifikasi untuk institusi ini masih menunggu tinjauan.",
  institution_tick_no_organization_email: "Konfirmasi email organisasi Anda dulu.",
  institution_tick_no_website: "Isi situs web resmi institusi dulu.",
  institution_tick_domain_mismatch: DOMAIN_MISMATCH_SENTENCE,
  institution_tick_owner_trust_removed:
    "Status tepercaya akun Anda dicabut staf, jadi centang tidak dapat didapat lewat email organisasi.",
  institution_tick_live_paid_competition: LIVE_PAID_SENTENCE,
  institution_name_proof_needs_documents: NAME_PROOF_NEEDS_DOCUMENTS_SENTENCE,
  institution_tick_instagram_invalid:
    "Tautan belum benar. Gunakan tautan profil Instagram, TikTok, X, Facebook, LinkedIn, YouTube, atau Threads.",
  institution_tick_already_held: TICK_ALREADY_HELD_SENTENCE,
};

// A refusal after which the page shows something different from what the owner pressed against.
const REFUSALS_THAT_RELOAD_THE_PAGE: readonly string[] = [
  "institution_already_verified",
  "institution_tick_no_name_proof_asked",
  "verification_submission_already_pending",
  "institution_tick_path_a_closed",
  "institution_tick_closed_needs_documents",
  "institution_tick_live_paid_competition",
  "institution_name_proof_needs_documents",
  "institution_tick_already_held",
  "institution_tick_no_organization_email",
  "institution_tick_no_website",
  "institution_tick_domain_mismatch",
];

const CLOSURE_REFUSALS: readonly string[] = [
  "institution_tick_path_a_closed",
  "institution_tick_closed_needs_documents",
];

const THIS_WORKSPACE_SUBJECT = "Centang institusi ini";
const OTHER_WORKSPACE_SUBJECT = "Centang institusi lain milik Anda";
const CLOSURE_REMEDY = ", jadi centang hanya bisa didapat lagi lewat dokumen.";
const PERSONAL_CLOSURE_REMEDY =
  ". Hubungi staf Lombakita lewat halaman kontak untuk memulihkannya.";

// Reads the closure sentences of VERIFICATION_REFUSAL_COPY for the owner. A closure on another
// workspace of the owner names that workspace, and a personal workspace has no documents path, so
// its only way back is a staff restore.
const closureLineOf = (
  cause: TickPageClosureCause,
  options: { ofOtherWorkspace: boolean; isPersonal: boolean },
): string => {
  const sentence = verificationSentence(`institution_tick_path_a_closed:${cause}`);
  const subject = options.ofOtherWorkspace
    ? sentence.replace(THIS_WORKSPACE_SUBJECT, OTHER_WORKSPACE_SUBJECT)
    : sentence;
  return options.isPersonal ? subject.replace(CLOSURE_REMEDY, PERSONAL_CLOSURE_REMEDY) : subject;
};

const PAGE_SUB_LINE = "Centang menunjukkan bahwa institusi ini benar milik organisasinya.";
const PAGE_NOTE =
  "Lomba gratis tetap bisa tayang tanpa centang. Lomba berbayar membutuhkan centang.";
const EMAIL_ORGANISATION_TEXT =
  "Cocok bila domain email organisasi Anda sama dengan domain situs web institusi ini.";
const NO_ORGANIZATION_EMAIL_LINE = "Konfirmasi email organisasi Anda dulu di Dasbor penyelenggara.";
const NO_WEBSITE_LINE = "Isi situs web resmi di pengaturan profil institusi.";
const PENDING_REQUEST_LINE =
  "Permintaan Anda sedang diperiksa staf. Perkiraan 1x24 jam pada hari kerja.";
const NAME_CHECK_PENDING_LINE =
  "Nama institusi diperiksa staf sebelum lomba berbayar pertama tayang. Perkiraan 1x24 jam pada hari kerja.";
const DOMAIN_TICKED_TOAST = "Domain cocok. Institusi ini kini mendapat centang.";
const INSTAGRAM_SENT_TOAST =
  "Tautan terkirim. Staf akan memeriksanya dalam 1x24 jam pada hari kerja.";

const TICKED_LINES: Record<TickPath, string> = {
  domain: "Institusi ini terverifikasi lewat email organisasi.",
  instagram: "Institusi ini terverifikasi lewat media sosial.",
  documents: "Institusi ini terverifikasi lewat dokumen.",
  staff: "Institusi ini terverifikasi lewat keputusan staf.",
};

const UNLABELLED_DOCUMENT_LABEL = "Dokumen lainnya";

// The sentence that stops the Email organisasi card from offering its button, in the order the
// domain route refuses. Null means the button may be offered.
const emailCardBlockOf = (tickState: TickPageState, isPersonal: boolean): string | null => {
  if (tickState.workspaceClosure) {
    return closureLineOf(tickState.workspaceClosure, { ofOtherWorkspace: false, isPersonal });
  }
  if (tickState.otherWorkspaceClosure) {
    return closureLineOf(tickState.otherWorkspaceClosure, { ofOtherWorkspace: true, isPersonal });
  }
  if (tickState.hasPublishedPaidCompetition) return LIVE_PAID_SENTENCE;
  if (tickState.organizationEmailDomain === null) return NO_ORGANIZATION_EMAIL_LINE;
  if (tickState.websiteHost === null) return NO_WEBSITE_LINE;
  return null;
};

// The social link card is offered only before any tick, so it never meets a name proof.
// The server refuses a social link request from a workspace that holds any tick (DEC-0347), so
// a ticked workspace sees that refusal's sentence in place of the form.
// A tick already held is nothing to act on, so its line is a note. The other lines say why the
// owner cannot get what they came for, so they are warnings.
type InstagramCardBlock = { tone: "warning" | "note"; line: string };

const instagramCardBlockOf = (
  tickState: TickPageState,
  options: { isVerified: boolean; isPersonal: boolean },
): InstagramCardBlock | null => {
  if (tickState.workspaceClosure) {
    const line = closureLineOf(tickState.workspaceClosure, {
      ofOtherWorkspace: false,
      isPersonal: options.isPersonal,
    });
    return { tone: "warning", line };
  }
  if (!options.isVerified && tickState.hasPublishedPaidCompetition) {
    return { tone: "warning", line: LIVE_PAID_SENTENCE };
  }
  if (options.isVerified) return { tone: "note", line: TICK_ALREADY_HELD_SENTENCE };
  return null;
};

type RefusalError = { code?: string; details?: { cause?: unknown; closedInstitutionId?: unknown } };

const readRefusalError = async (response: Response): Promise<RefusalError> => {
  try {
    const data = (await response.json()) as { error?: RefusalError };
    return data.error ?? {};
  } catch {
    // A body that is not JSON carries no code, so the modal shows the fallback.
    return {};
  }
};

// A warning inside a card: an icon and dark orange text with no box, so it is not a box in a box.
const CardNotice = ({ children }: { children: React.ReactNode }) => (
  <p className="card-notice">
    <Icon name="alert-triangle" aria-hidden="true" />
    <span>{children}</span>
  </p>
);

// The status at the top of the page: a palm block with a circled icon before its title.
const StatusBlock = ({
  icon,
  title,
  children,
}: {
  icon: "clock" | "check";
  title: string;
  children: React.ReactNode;
}) => (
  <section className="brand-band palm-block verification-status-block">
    <h2>
      <span className="status-block-icon" aria-hidden="true">
        <Icon name={icon} />
      </span>
      {title}
    </h2>
    <div className="status-block-lines">{children}</div>
  </section>
);

const NameStateNotice = ({
  nameChecked,
  nameProofDueAt,
  displayName,
}: {
  nameChecked: boolean;
  nameProofDueAt: string | null;
  displayName: string;
}) => {
  if (nameProofDueAt !== null) {
    return (
      <Feedback tone="warning">
        <p>
          Staf meminta bukti bahwa institusi ini berhak memakai nama {displayName}. Kirim dokumen
          sebagai bukti sebelum <LocalDate value={nameProofDueAt} format="longDate" />. Tanpa bukti,
          centang dicabut otomatis.
        </p>
      </Feedback>
    );
  }
  if (nameChecked) return null;
  return <p className="muted-copy">{NAME_CHECK_PENDING_LINE}</p>;
};

type PathCardAction = { loading: boolean; disabled: boolean; onPress: () => void };

const EmailOrganisationCard = ({
  tickState,
  isPersonal,
  action,
}: {
  tickState: TickPageState;
  isPersonal: boolean;
  action: PathCardAction;
}) => {
  const block = emailCardBlockOf(tickState, isPersonal);
  return (
    <section className="page-card verification-card">
      <div className="page-card-head">
        <h2>Email organisasi</h2>
      </div>
      <p className="muted-copy">{EMAIL_ORGANISATION_TEXT}</p>
      <div className="verification-card-rule">
        {block !== null ? (
          <CardNotice>{block}</CardNotice>
        ) : (
          <>
            <p className="muted-copy">
              {`Email organisasi Anda: ${tickState.organizationEmailDomain}. Situs web: ${tickState.websiteHost}.`}
            </p>
            {tickState.domainsMatch ? (
              <div className="card-actions">
                <Button
                  type="button"
                  onClick={action.onPress}
                  loading={action.loading}
                  disabled={action.disabled}
                  leadingIcon={<Icon name="check" />}
                >
                  Cocokkan domain
                </Button>
              </div>
            ) : (
              <CardNotice>{DOMAIN_MISMATCH_SENTENCE}</CardNotice>
            )}
          </>
        )}
      </div>
    </section>
  );
};

const InstagramCardBlockLine = ({ block }: { block: InstagramCardBlock }) =>
  block.tone === "note" ? (
    <p className="muted-copy">{block.line}</p>
  ) : (
    <CardNotice>{block.line}</CardNotice>
  );

const InstagramCard = ({
  block,
  pageUrl,
  instagramUrl,
  onInstagramUrlChange,
  onCopyPageUrl,
  action,
}: {
  block: InstagramCardBlock | null;
  pageUrl: string;
  instagramUrl: string;
  onInstagramUrlChange: (value: string) => void;
  onCopyPageUrl: () => void;
  action: PathCardAction;
}) => (
  <section className="page-card verification-card">
    <div className="page-card-head">
      <h2>Media sosial resmi</h2>
    </div>
    {block !== null ? (
      <InstagramCardBlockLine block={block} />
    ) : (
      <>
        <div className="form-field">
          <FormLabel htmlFor="tick-instagram-url" required>
            Tautan profil media sosial
          </FormLabel>
          <FormInput
            id="tick-instagram-url"
            type="url"
            value={instagramUrl}
            onChange={(event) => onInstagramUrlChange(event.target.value)}
            required
          />
          <FormHelp>
            Pasang tautan ini di bio akun media sosial resmi organisasi Anda (Instagram, TikTok, X,
            Facebook, LinkedIn, YouTube, atau Threads), atau di halaman tautan seperti Linktree atau
            lynk.id yang ada di bio itu. Tautan ke beranda Lombakita tidak dihitung.
          </FormHelp>
        </div>
        <div className="verification-copy-row">
          <span className="data-text">{pageUrl}</span>
          <IconButton icon="copy" label="Salin tautan" variant="outline" onClick={onCopyPageUrl} />
        </div>
        <div className="card-actions">
          <Button
            type="button"
            onClick={action.onPress}
            loading={action.loading}
            disabled={action.disabled}
            leadingIcon={<Icon name="link" />}
          >
            Kirim untuk diperiksa
          </Button>
        </div>
      </>
    )}
  </section>
);

const DocumentsCard = ({
  institutionType,
  isPersonal,
  docFields,
  onFileChange,
  action,
  progress,
}: {
  institutionType: InstitutionType;
  isPersonal: boolean;
  docFields: DocField[];
  onFileChange: (index: number, file: File | null) => void;
  action: PathCardAction;
  progress: UploadProgress;
}) => (
  <section className="page-card verification-card">
    <div className="page-card-head">
      <h2>Dokumen</h2>
    </div>
    {isPersonal ? (
      <CardNotice>{NOT_APPLICABLE_SENTENCE}</CardNotice>
    ) : (
      <>
        {/* The type is fixed at creation and cannot change: verification proves it, it does not
            choose it. Shown as a locked field, not a control. */}
        <div className="form-field">
          <FormLabel htmlFor="tick-institution-type">Tipe institusi</FormLabel>
          <FormInput
            id="tick-institution-type"
            readOnly
            value={INSTITUTION_TYPE_LABELS[institutionType]}
          />
        </div>

        <div className="verification-documents">
          <p className="record-meta">Dokumen yang dibutuhkan</p>
          {docFields.map((field, i) => {
            const inputId = `doc-${field.documentType}`;
            const documentLabel =
              DOCUMENT_TYPE_LABELS[field.documentType] ?? formatDisplayToken(field.documentType);
            return (
              <div key={field.documentType} className="verification-document-row">
                <FormLabel htmlFor={inputId} required>
                  {documentLabel}
                </FormLabel>
                <span className="verification-document-pick">
                  <span className="record-meta upload-row-file" title={field.fileName || undefined}>
                    {field.fileName || "Belum ada berkas"}
                  </span>
                  <input
                    id={inputId}
                    type="file"
                    accept={VERIFICATION_FILE_ACCEPT_ATTRIBUTE}
                    onChange={(e) => onFileChange(i, e.target.files?.[0] ?? null)}
                    className="sr-only"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    leadingIcon={<Icon name="upload" size="sm" />}
                    aria-label={`Unggah berkas ${documentLabel}`}
                    onClick={() => document.getElementById(inputId)?.click()}
                  >
                    Unggah
                  </Button>
                </span>
              </div>
            );
          })}
        </div>
        <div className="card-actions">
          <Button
            type="button"
            onClick={action.onPress}
            loading={action.loading}
            disabled={action.disabled}
          >
            Kirim
          </Button>
        </div>
        <UploadProgressBar progress={progress} />
      </>
    )}
  </section>
);

export const InstitutionVerificationShell = ({
  institutionSlug,
  expectedUserId,
  institutionId,
  institutionType,
  displayName,
  logoUrl,
  pageUrl,
  isVerified,
  rejectionReason,
  tickPath,
  verifiedAt,
  nameChecked,
  nameProofDueAt,
  tickState,
  isSuspended,
}: InstitutionVerificationShellProps) => {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();

  const [submissions, setSubmissions] = useState<SubmissionItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  const [docFields, setDocFields] = useState<DocField[]>([]);
  const [instagramUrl, setInstagramUrl] = useState("");
  const [pendingPath, setPendingPath] = useState<PendingPath | null>(null);
  const documentProgress = useUploadProgress();

  const isPersonal = institutionType === "personal";

  // The server accepts a document request from a workspace with no tick, and from a ticked one
  // only as the name proof staff asked for. It accepts an Instagram request only on a workspace
  // with no tick, so during a name proof the Instagram card shows the held-tick sentence instead
  // of its form. These derivations decide what the page offers, and the refusal itself is
  // server-side.
  const offersInstagramAndDocuments = !isVerified || nameProofDueAt !== null;
  const pendingSubmission = submissions.find((s) => s.status === "pending_review") ?? null;
  const approvedSubmission = submissions.find((s) => s.status === "approved") ?? null;
  const canSubmit = offersInstagramAndDocuments && !pendingSubmission;
  const historyRows = [
    ...(tickPath === "staff" && verifiedAt !== null ? [buildStaffTickRow(verifiedAt)] : []),
    ...submissions.map(buildHistoryRow),
  ];

  useEffect(() => {
    const requiredDocs = REQUIRED_DOCUMENTS_BY_TYPE[institutionType] ?? [];
    setDocFields(
      requiredDocs.map((dt) => ({
        documentType: dt,
        fileName: "",
        file: null,
      })),
    );
  }, [institutionType]);

  const fetchHistory = async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch(`/api/v1/institutions/${institutionSlug}/verification/submissions`);
      if (res.ok) {
        const data = (await res.json()) as { submissions: SubmissionItem[] };
        setSubmissions(data.submissions);
      }
    } catch {
      // Silently degrade — history not critical to rendering the form
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    void fetchHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [institutionSlug]);

  const showSubmissionFailure = (message: string) => {
    openModal({
      title: "Pengajuan gagal",
      body: message,
      alert: true,
      actions: [{ label: "Mengerti", variant: "primary" }],
    });
  };

  const refusalMessageOf = (error: RefusalError): string => {
    const cause = error.details?.cause;
    const isClosureWithCause =
      error.code !== undefined &&
      CLOSURE_REFUSALS.includes(error.code) &&
      (cause === "staff" || cause === "automatic");
    if (isClosureWithCause) {
      return closureLineOf(cause, {
        ofOtherWorkspace: error.details?.closedInstitutionId !== institutionId,
        isPersonal,
      });
    }
    return errorMessageFor(error.code ?? null, SUBMIT_ERROR_COPY, SUBMIT_FALLBACK);
  };

  const showRefusal = async (response: Response) => {
    const error = await readRefusalError(response);
    showSubmissionFailure(refusalMessageOf(error));
    // This page was rendered before the workspace reached a state that closes the path the owner
    // pressed: a verdict landed, another owner filed first, or staff closed the workspace. Pull the
    // current state back in so it stops offering an action the server will keep refusing.
    if (error.code !== undefined && REFUSALS_THAT_RELOAD_THE_PAGE.includes(error.code)) {
      router.refresh();
      await fetchHistory();
    }
  };

  const runPathRequest = async (
    path: PendingPath,
    sendRequest: () => Promise<Response>,
    handleAccepted: (response: Response) => Promise<void>,
  ) => {
    setPendingPath(path);
    try {
      const response = await sendRequest();
      if (!response.ok) {
        await showRefusal(response);
        return;
      }
      await handleAccepted(response);
    } catch {
      showSubmissionFailure(NETWORK_ERROR_MESSAGE);
    } finally {
      setPendingPath(null);
    }
  };

  const submitUrl = `/api/v1/institutions/${institutionSlug}/verification/submit`;

  const pressMatchDomain = () =>
    runPathRequest(
      "domain",
      () =>
        sessionFetch(expectedUserId, `/api/v1/institutions/${institutionSlug}/tick/domain`, {
          method: "POST",
        }),
      async () => {
        addToast({ type: "success", message: DOMAIN_TICKED_TOAST });
        router.refresh();
      },
    );

  const sendInstagramLink = () =>
    runPathRequest(
      "instagram",
      () =>
        sessionFetch(expectedUserId, submitUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: "instagram", instagramUrl }),
        }),
      async () => {
        addToast({ type: "success", message: INSTAGRAM_SENT_TOAST });
        setInstagramUrl("");
        await fetchHistory();
      },
    );

  const uploadDocumentFile = async (uploadTarget: DocumentUploadTarget): Promise<boolean> => {
    const field = docFields.find((f) => f.documentType === uploadTarget.documentType);
    if (!field?.file) return true;
    try {
      const uploadRes = await sendFileToStorage({
        uploadUrl: uploadTarget.uploadUrl,
        contentType: verificationContentTypeOf(field.file),
        file: field.file,
        progress: documentProgress,
      });
      return uploadRes.ok;
    } catch {
      return false;
    }
  };

  const reportDocumentsAccepted = async (response: Response) => {
    const data = (await response.json()) as { documents?: DocumentUploadTarget[] };

    // Upload each document file to its presigned R2 URL.
    const uploadErrors: string[] = [];
    for (const uploadTarget of data.documents ?? []) {
      const uploaded = await uploadDocumentFile(uploadTarget);
      if (!uploaded) {
        uploadErrors.push(
          DOCUMENT_TYPE_LABELS[uploadTarget.documentType] ?? UNLABELLED_DOCUMENT_LABEL,
        );
      }
    }

    if (uploadErrors.length > 0) {
      addToast({
        type: "error",
        message: `Pengajuan dibuat, tetapi dokumen berikut gagal diunggah: ${uploadErrors.join(", ")}. Hubungi dukungan Lombakita.`,
      });
    } else {
      addToast({
        type: "success",
        message: "Dokumen berhasil dikirim. Kami akan meninjau dalam 1 sampai 3 hari kerja.",
      });
    }

    await fetchHistory();
  };

  const sendDocuments = async () => {
    for (const field of docFields) {
      if (!field.file) {
        openModal({
          title: "Dokumen belum lengkap",
          body: `Unggah dokumen ${DOCUMENT_TYPE_LABELS[field.documentType] ?? formatDisplayToken(field.documentType)} sebelum melanjutkan.`,
          actions: [{ label: "Mengerti", variant: "primary" }],
        });
        return;
      }
      if (field.file.size === 0) {
        showSubmissionFailure(EMPTY_FILE_MESSAGE);
        return;
      }
      if (field.file.size > VERIFICATION_FILE_MAX_BYTES) {
        showSubmissionFailure(DOCUMENT_TOO_LARGE_SENTENCE);
        return;
      }
    }

    const documents = docFields.map((f) => ({
      documentType: f.documentType,
      originalFileName: f.file!.name,
      fileSizeBytes: f.file!.size,
      contentType: verificationContentTypeOf(f.file!),
    }));

    documentProgress.begin(docFields.map((f) => f.file!));
    try {
      await runPathRequest(
        "documents",
        () =>
          sessionFetch(expectedUserId, submitUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ documents }),
          }),
        reportDocumentsAccepted,
      );
    } finally {
      documentProgress.end();
    }
  };

  const changeDocumentFile = (index: number, file: File | null) => {
    setDocFields((prev) =>
      prev.map((f, idx) => (idx === index ? { ...f, file, fileName: file?.name ?? "" } : f)),
    );
  };

  const cardAction = (path: PendingPath, onPress: () => void): PathCardAction => ({
    loading: pendingPath === path,
    disabled: pendingPath !== null && pendingPath !== path,
    onPress,
  });

  const copyPageUrl = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl);
      addToast({ type: "success", message: "Tautan disalin ke papan klip." });
    } catch {
      addToast({ type: "error", message: "Gagal menyalin tautan. Coba lagi." });
    }
  };

  return (
    <main className="page-shell app-page card-stack-page institution-verification-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={logoUrl} motifSeedText={displayName} />}
        title="Centang terverifikasi"
        subLine={PAGE_SUB_LINE}
        backHref={`/institution/${institutionSlug}`}
      />
      <Feedback tone="info">
        {PAGE_NOTE} <Link href="/panduan#centang">Cara mendapatkan centang</Link>
      </Feedback>

      {isSuspended ? (
        <Feedback tone="warning" lead={SUSPENDED_WORKSPACE_TITLE}>
          <p>{SUSPENDED_WORKSPACE_BODY}</p>
        </Feedback>
      ) : null}
      {isVerified && (
        <StatusBlock icon="check" title="Institusi terverifikasi">
          {tickPath !== null ? <p>{TICKED_LINES[tickPath]}</p> : null}
          {approvedSubmission?.reviewerNotes ? (
            <p>
              <strong>Catatan peninjau:</strong> {approvedSubmission.reviewerNotes}
            </p>
          ) : null}
          {tickPath === "domain" ? (
            <NameStateNotice
              nameChecked={nameChecked}
              nameProofDueAt={nameProofDueAt}
              displayName={displayName}
            />
          ) : null}
        </StatusBlock>
      )}

      {!isVerified && rejectionReason && (
        <section className="page-card">
          <div className="page-card-head">
            <h2>Verifikasi tidak berlaku</h2>
            <span className="page-card-head-action">
              <span className="status-badge" data-status="closing">
                Ditolak
              </span>
            </span>
          </div>
          <Feedback tone="error">
            <p>
              <strong>Alasan dari tim platform:</strong> {rejectionReason}
            </p>
          </Feedback>
          <p className="muted-copy">
            Perbaiki hal di atas, lalu kirim dokumen baru untuk ditinjau ulang.
          </p>
        </section>
      )}

      {!loadingHistory && pendingSubmission && (
        <StatusBlock icon="clock" title="Menunggu peninjauan">
          <p>{PENDING_REQUEST_LINE}</p>
          <p>
            Selama peninjauan berlangsung, Anda belum dapat mengirim pengajuan baru, karena peninjau
            menilai berkas yang sama dengan yang Anda kirim.
          </p>
        </StatusBlock>
      )}

      {!isVerified && (
        <EmailOrganisationCard
          tickState={tickState}
          isPersonal={isPersonal}
          action={cardAction("domain", () => void pressMatchDomain())}
        />
      )}

      {offersInstagramAndDocuments && loadingHistory && (
        <section className="page-card" aria-busy="true" aria-label="Memuat status verifikasi">
          <Skeleton variant="title" />
          <Skeleton variant="media" />
        </section>
      )}

      {!loadingHistory && canSubmit && (
        <>
          <InstagramCard
            block={instagramCardBlockOf(tickState, { isVerified, isPersonal })}
            pageUrl={pageUrl}
            instagramUrl={instagramUrl}
            onInstagramUrlChange={setInstagramUrl}
            onCopyPageUrl={() => void copyPageUrl()}
            action={cardAction("instagram", () => void sendInstagramLink())}
          />
          <DocumentsCard
            institutionType={institutionType}
            isPersonal={isPersonal}
            docFields={docFields}
            onFileChange={changeDocumentFile}
            action={cardAction("documents", () => void sendDocuments())}
            progress={documentProgress}
          />
        </>
      )}

      <section className="ui-page-section verification-history-card">
        <div className="page-card-head">
          <h2>Riwayat verifikasi</h2>
          <span className="page-card-head-action">
            <CountPill count={historyRows.length} />
          </span>
        </div>
        {loadingHistory && (
          <div className="stack-sm" aria-label="Memuat riwayat verifikasi">
            <Skeleton variant="media" />
            <Skeleton variant="media" />
          </div>
        )}
        {!loadingHistory && historyRows.length === 0 && (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Belum ada pengajuan"
            description={
              // A tick that staff gave directly has no submission behind it, so "history will
              // appear here" would be a promise nothing will keep.
              tickPath === "staff"
                ? "Institusi ini diverifikasi langsung oleh tim platform, tanpa pengajuan dokumen."
                : "Riwayat peninjauan dokumen institusi akan muncul di sini."
            }
          />
        )}
        {!loadingHistory && historyRows.length > 0 && (
          <Table label="Riwayat verifikasi" columns={HISTORY_COLUMNS} rows={historyRows} stacked />
        )}
      </section>
    </main>
  );
};
