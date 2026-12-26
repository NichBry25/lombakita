"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useModal, useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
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
import { formatDisplayToken } from "@/lib/text/capitalize";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import {
  INSTITUTION_VERIFICATION_WORDS,
  type SystemReasonName,
} from "@/lib/language/words/institution-verification-words";
import { VERIFICATION_REFUSAL_WORDS } from "@/lib/language/words/verification-refusal-words";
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

// A note the server wrote itself is stored in Indonesian, so it is found by its text. Anything
// else was typed by a person and stays as it is.
const storedReasonIn = (reason: string, language: AppLanguage): string => {
  const storedReasons = wordsIn(INSTITUTION_VERIFICATION_WORDS, "id").systemReasons;
  const names = Object.keys(storedReasons) as SystemReasonName[];
  const name = names.find((candidate) => storedReasons[candidate] === reason);
  if (name === undefined) return reason;
  return wordsIn(INSTITUTION_VERIFICATION_WORDS, language).systemReasons[name];
};

const historyColumnsOf = (
  words: (typeof INSTITUTION_VERIFICATION_WORDS)[AppLanguage],
): readonly TableColumn[] => {
  const { columns } = words.history;
  return [
    { key: "target", header: columns.target, kind: "name", nowrap: true },
    { key: "status", header: columns.status, kind: "pill" },
    { key: "documents", header: columns.documents, kind: "number" },
    { key: "submittedAt", header: columns.submittedAt, kind: "date" },
    { key: "notes", header: columns.notes, kind: "wrap" },
  ];
};

const submissionStatusTone = (status: SubmissionItem["status"]): string => {
  if (status === "approved") return "open";
  if (status === "rejected") return "closing";
  return "awaiting";
};

const buildHistoryRow = (submission: SubmissionItem, language: AppLanguage): TableRowData => {
  const words = wordsIn(INSTITUTION_VERIFICATION_WORDS, language);
  const { reviewerNotes } = submission;
  return {
    key: submission.id,
    cells: {
      target: words.institutionTypes[submission.targetInstitutionType],
      status: (
        <span className="status-badge" data-status={submissionStatusTone(submission.status)}>
          {words.history.statuses[submission.status]}
        </span>
      ),
      documents: submission.documentCount,
      submittedAt: <LocalDate value={submission.submittedAt} format="shortDate" />,
      notes: reviewerNotes === null ? null : storedReasonIn(reviewerNotes, language),
    },
  };
};

// A tick that staff gave directly leaves no submission, so the history shows it as a row of its own.
const buildStaffTickRow = (verifiedAt: string, language: AppLanguage): TableRowData => ({
  key: "staff-tick",
  cells: {
    target: wordsIn(INSTITUTION_VERIFICATION_WORDS, language).history.staffTick,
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

// Reads the closure sentences for the owner. A closure on another workspace of the owner names
// that workspace, and a personal workspace has no documents path, so its only way back is a staff
// restore.
const closureLineOf = (
  cause: TickPageClosureCause,
  options: { ofOtherWorkspace: boolean; isPersonal: boolean },
  language: AppLanguage,
): string => {
  const words = wordsIn(VERIFICATION_REFUSAL_WORDS, language);
  const sentence = words.closures[cause];
  const subject = options.ofOtherWorkspace
    ? sentence.replace(words.thisWorkspaceSubject, words.otherWorkspaceSubject)
    : sentence;
  return options.isPersonal
    ? subject.replace(words.closureRemedy, words.personalClosureRemedy)
    : subject;
};

// The sentence that stops the Email organisasi card from offering its button, in the order the
// domain route refuses. Null means the button may be offered.
const emailCardBlockOf = (
  tickState: TickPageState,
  isPersonal: boolean,
  language: AppLanguage,
): string | null => {
  const words = wordsIn(INSTITUTION_VERIFICATION_WORDS, language);
  if (tickState.workspaceClosure) {
    return closureLineOf(
      tickState.workspaceClosure,
      { ofOtherWorkspace: false, isPersonal },
      language,
    );
  }
  if (tickState.otherWorkspaceClosure) {
    return closureLineOf(
      tickState.otherWorkspaceClosure,
      { ofOtherWorkspace: true, isPersonal },
      language,
    );
  }
  if (tickState.hasPublishedPaidCompetition) {
    return wordsIn(VERIFICATION_REFUSAL_WORDS, language).refusals
      .institution_tick_live_paid_competition;
  }
  if (tickState.organizationEmailDomain === null) return words.email.noOrganizationEmail;
  if (tickState.websiteHost === null) return words.email.noWebsite;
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
  language: AppLanguage,
): InstagramCardBlock | null => {
  const { refusals } = wordsIn(VERIFICATION_REFUSAL_WORDS, language);
  if (tickState.workspaceClosure) {
    const line = closureLineOf(
      tickState.workspaceClosure,
      { ofOtherWorkspace: false, isPersonal: options.isPersonal },
      language,
    );
    return { tone: "warning", line };
  }
  if (!options.isVerified && tickState.hasPublishedPaidCompetition) {
    return { tone: "warning", line: refusals.institution_tick_live_paid_competition };
  }
  if (options.isVerified) return { tone: "note", line: refusals.institution_tick_already_held };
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
  const words = useWords(INSTITUTION_VERIFICATION_WORDS);
  if (nameProofDueAt !== null) {
    return (
      <Feedback tone="warning">
        <p>
          {words.nameProofBeforeDate(displayName)}
          <LocalDate value={nameProofDueAt} format="longDate" />
          {words.nameProofAfterDate}
        </p>
      </Feedback>
    );
  }
  if (nameChecked) return null;
  return <p className="muted-copy">{words.nameCheckPending}</p>;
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
  const language = useLanguage();
  const words = wordsIn(INSTITUTION_VERIFICATION_WORDS, language);
  const { refusals } = wordsIn(VERIFICATION_REFUSAL_WORDS, language);
  const block = emailCardBlockOf(tickState, isPersonal, language);
  return (
    <section className="page-card verification-card">
      <div className="page-card-head">
        <h2>{words.email.heading}</h2>
      </div>
      <p className="muted-copy">{words.email.intro}</p>
      <div className="verification-card-rule">
        {block !== null ? (
          <CardNotice>{block}</CardNotice>
        ) : (
          <>
            <p className="muted-copy">
              {words.email.addresses(tickState.organizationEmailDomain, tickState.websiteHost)}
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
                  {words.email.matchButton}
                </Button>
              </div>
            ) : (
              <CardNotice>{refusals.institution_tick_domain_mismatch}</CardNotice>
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
}) => {
  const words = useWords(INSTITUTION_VERIFICATION_WORDS);
  return (
    <section className="page-card verification-card">
      <div className="page-card-head">
        <h2>{words.social.heading}</h2>
      </div>
      {block !== null ? (
        <InstagramCardBlockLine block={block} />
      ) : (
        <>
          <div className="form-field">
            <FormLabel htmlFor="tick-instagram-url" required>
              {words.social.urlLabel}
            </FormLabel>
            <FormInput
              id="tick-instagram-url"
              type="url"
              value={instagramUrl}
              onChange={(event) => onInstagramUrlChange(event.target.value)}
              required
            />
            <FormHelp>{words.social.urlHelp}</FormHelp>
          </div>
          <div className="verification-copy-row">
            <span className="data-text">{pageUrl}</span>
            <IconButton
              icon="copy"
              label={words.social.copyName}
              variant="outline"
              onClick={onCopyPageUrl}
            />
          </div>
          <div className="card-actions">
            <Button
              type="button"
              onClick={action.onPress}
              loading={action.loading}
              disabled={action.disabled}
              leadingIcon={<Icon name="link" />}
            >
              {words.social.sendButton}
            </Button>
          </div>
        </>
      )}
    </section>
  );
};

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
}) => {
  const words = useWords(INSTITUTION_VERIFICATION_WORDS);
  const refusalWords = useWords(VERIFICATION_REFUSAL_WORDS);
  return (
    <section className="page-card verification-card">
      <div className="page-card-head">
        <h2>{words.documents.heading}</h2>
      </div>
      {isPersonal ? (
        <CardNotice>{refusalWords.refusals.institution_verification_not_applicable}</CardNotice>
      ) : (
        <>
          {/* The type is fixed at creation and cannot change: verification proves it, it does not
              choose it. Shown as a locked field, not a control. */}
          <div className="form-field">
            <FormLabel htmlFor="tick-institution-type">{words.documents.typeLabel}</FormLabel>
            <FormInput
              id="tick-institution-type"
              readOnly
              value={words.institutionTypes[institutionType]}
            />
          </div>

          <div className="verification-documents">
            <p className="record-meta">{words.documents.requiredHeading}</p>
            {docFields.map((field, i) => {
              const inputId = `doc-${field.documentType}`;
              const documentLabel =
                refusalWords.documentNames[field.documentType] ??
                formatDisplayToken(field.documentType);
              return (
                <div key={field.documentType} className="verification-document-row">
                  <FormLabel htmlFor={inputId} required>
                    {documentLabel}
                  </FormLabel>
                  <span className="verification-document-pick">
                    <span
                      className="record-meta upload-row-file"
                      title={field.fileName || undefined}
                    >
                      {field.fileName || words.documents.noFileName}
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
                      aria-label={words.documents.pickName(documentLabel)}
                      onClick={() => document.getElementById(inputId)?.click()}
                    >
                      {words.documents.pickButton}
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
              {words.documents.sendButton}
            </Button>
          </div>
          <UploadProgressBar progress={progress} />
        </>
      )}
    </section>
  );
};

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
  const language = useLanguage();
  const words = wordsIn(INSTITUTION_VERIFICATION_WORDS, language);
  const refusalWords = wordsIn(VERIFICATION_REFUSAL_WORDS, language);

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
    ...(tickPath === "staff" && verifiedAt !== null
      ? [buildStaffTickRow(verifiedAt, language)]
      : []),
    ...submissions.map((submission) => buildHistoryRow(submission, language)),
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
      title: words.failureTitle,
      body: message,
      alert: true,
      actions: [{ label: words.acknowledgeButton, variant: "primary" }],
    });
  };

  const refusalMessageOf = (error: RefusalError, path: PendingPath): string => {
    const cause = error.details?.cause;
    const isClosureWithCause =
      error.code !== undefined &&
      CLOSURE_REFUSALS.includes(error.code) &&
      (cause === "staff" || cause === "automatic");
    if (isClosureWithCause) {
      const ofOtherWorkspace = error.details?.closedInstitutionId !== institutionId;
      return closureLineOf(cause, { ofOtherWorkspace, isPersonal }, language);
    }
    const refusalsOfPath =
      path === "documents"
        ? { ...refusalWords.refusals, ...refusalWords.documentSubmissionRefusals }
        : refusalWords.refusals;
    return errorMessageFor(error.code ?? null, refusalsOfPath, refusalWords.fallback);
  };

  const showRefusal = async (response: Response, path: PendingPath) => {
    const error = await readRefusalError(response);
    showSubmissionFailure(refusalMessageOf(error, path));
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
        await showRefusal(response, path);
        return;
      }
      await handleAccepted(response);
    } catch {
      showSubmissionFailure(words.requestNotSent);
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
        addToast({ type: "success", message: words.email.matched });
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
        addToast({ type: "success", message: words.social.sent });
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
          refusalWords.documentNames[uploadTarget.documentType] ?? words.documents.otherDocument,
        );
      }
    }

    if (uploadErrors.length > 0) {
      addToast({
        type: "error",
        message: words.documents.uploadFailed(uploadErrors.join(", ")),
      });
    } else {
      addToast({ type: "success", message: words.documents.sent });
    }

    await fetchHistory();
  };

  const sendDocuments = async () => {
    for (const field of docFields) {
      if (!field.file) {
        const documentName =
          refusalWords.documentNames[field.documentType] ?? formatDisplayToken(field.documentType);
        openModal({
          title: words.documents.incompleteTitle,
          body: words.documents.incompleteBody(documentName),
          actions: [{ label: words.acknowledgeButton, variant: "primary" }],
        });
        return;
      }
      if (field.file.size === 0) {
        showSubmissionFailure(words.documents.emptyFile);
        return;
      }
      if (field.file.size > VERIFICATION_FILE_MAX_BYTES) {
        showSubmissionFailure(refusalWords.refusals.verification_document_too_large);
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
      addToast({ type: "success", message: words.social.linkCopied });
    } catch {
      addToast({ type: "error", message: words.social.linkCopyFailed });
    }
  };

  return (
    <main className="page-shell app-page card-stack-page institution-verification-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={logoUrl} motifSeedText={displayName} />}
        title={words.title}
        subLine={words.subLine}
        backHref={addressInLanguage(language, `/institution/${institutionSlug}`)}
        language={language}
      />
      <Feedback tone="info">
        {words.pageNote}{" "}
        <Link href={addressInLanguage(language, "/panduan#centang")}>{words.guideLinkName}</Link>
      </Feedback>

      {isSuspended ? (
        <Feedback tone="warning" lead={words.suspendedTitle}>
          <p>{words.suspendedBody}</p>
        </Feedback>
      ) : null}
      {isVerified && (
        <StatusBlock icon="check" title={words.verifiedTitle}>
          {tickPath !== null ? <p>{words.tickedLines[tickPath]}</p> : null}
          {approvedSubmission?.reviewerNotes ? (
            <p>
              <strong>{words.reviewerNoteLabel}</strong>{" "}
              {storedReasonIn(approvedSubmission.reviewerNotes, language)}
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
            <h2>{words.rejected.heading}</h2>
            <span className="page-card-head-action">
              <span className="status-badge" data-status="closing">
                {words.rejected.pill}
              </span>
            </span>
          </div>
          <Feedback tone="error">
            <p>
              <strong>{words.rejected.reasonLabel}</strong>{" "}
              {storedReasonIn(rejectionReason, language)}
            </p>
          </Feedback>
          <p className="muted-copy">{words.rejected.nextStep}</p>
        </section>
      )}

      {!loadingHistory && pendingSubmission && (
        <StatusBlock icon="clock" title={words.pending.title}>
          <p>{words.pending.requestLine}</p>
          <p>{words.pending.lockedNote}</p>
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
        <section
          className="page-card"
          aria-busy="true"
          aria-label={words.history.statusLoadingName}
        >
          <Skeleton variant="title" />
          <Skeleton variant="media" />
        </section>
      )}

      {!loadingHistory && canSubmit && (
        <>
          <InstagramCard
            block={instagramCardBlockOf(tickState, { isVerified, isPersonal }, language)}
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
          <h2>{words.history.heading}</h2>
          <span className="page-card-head-action">
            <CountPill count={historyRows.length} />
          </span>
        </div>
        {loadingHistory && (
          <div className="stack-sm" aria-label={words.history.loadingName}>
            <Skeleton variant="media" />
            <Skeleton variant="media" />
          </div>
        )}
        {!loadingHistory && historyRows.length === 0 && (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.history.emptyTitle}
            description={
              // A tick that staff gave directly has no submission behind it, so "history will
              // appear here" would be a promise nothing will keep.
              tickPath === "staff"
                ? words.history.emptyAfterStaffTick
                : words.history.emptyDescription
            }
          />
        )}
        {!loadingHistory && historyRows.length > 0 && (
          <Table
            label={words.history.heading}
            columns={historyColumnsOf(words)}
            rows={historyRows}
            stacked
          />
        )}
      </section>
    </main>
  );
};
