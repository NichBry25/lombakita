"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  Button,
  ButtonLink,
  Card,
  CheckboxField,
  DetailList,
  EmptyState,
  FormField,
  FormInput,
  FormLabel,
  FormTextareaWithLimit,
  Skeleton,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import {
  OptionalNoteForm,
  refusalOfDecisionResponse,
  TAKEDOWN_DECISION_ERROR_COPY,
  useFocusOnRefusedSubmit,
} from "@/components/admin/repost-takedown-queue";
import { REPOST_SOURCE_PLATFORM_OPTIONS } from "@/components/reposts/repost-form-options";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageCountOf, queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

// The queue as its route answers it. JSON carries the dates as ISO strings.
type ClaimMethod = "organization_email" | "instagram_bio" | "staff_check";
type ClaimAction = "move" | "take_down";

export type ClaimQueueItem = {
  id: string;
  status: "pending" | "disputed";
  method: ClaimMethod;
  claimAction: ClaimAction;
  proofValue: string | null;
  createdAt: string;
  documentCount: number;
  claimantName: string | null;
  claimantEmail: string;
  target: { displayName: string; publicPath: string } | null;
  competition: {
    id: string;
    title: string;
    publicPath: string;
    channel: "hosted" | "staff_repost" | "manual_repost";
    sourcePlatform: string | null;
    sourceAccount: string | null;
    originalPostUrl: string | null;
    organizerWebsiteUrl: string | null;
  };
  manualRepostMark: string | null;
  sourceChangedAfterPublishAt: string | null;
  staffCheck: string | null;
  approvedClaim: { id: string; claimantName: string | null; claimAction: ClaimAction } | null;
  overturnContent: {
    images: { id: string; position: number; previewUrl: string | null }[];
    description: string;
    categories: { id: string; title: string; description: string | null }[];
    registrationUrl: string | null;
  } | null;
};

type OverturnContent = NonNullable<ClaimQueueItem["overturnContent"]>;

type QueueState =
  | { status: "loading" }
  | { status: "failed" }
  // url is the read the claims came from, so a page still on its way is not taken for this one.
  | { status: "ready"; claims: ClaimQueueItem[]; total: number; url: string };

type ClaimQueuePage = { claims: ClaimQueueItem[]; total: number };

type DecisionRequest = {
  claimId: string;
  body: unknown;
  successMessage: string;
  // Shown instead when an approval is stored as a dispute because another claim won first.
  disputedMessage?: string;
  fallback: string;
};

type OverturnCorrectionsBody = {
  registrationUrl?: string;
  description?: string;
  categoryDescriptions?: Record<string, string>;
  removeImageIds?: string[];
};

const QUEUE_URL = "/api/platform-ops/reposts/claims";

const NOTE_MAX_LENGTH = 1000;
const REGISTRATION_URL_MAX_LENGTH = 2048;

const APPROVE_FORM_ID = "repost-claim-approve-form";
const REFUSE_FORM_ID = "repost-claim-refuse-form";
const KEEP_FORM_ID = "repost-claim-keep-form";
const OVERTURN_FORM_ID = "repost-claim-overturn-form";
const OVERTURN_NOTE_ID = "repost-claim-overturn-note";
const REGISTRATION_URL_FIELD_ID = "repost-claim-registration-url";
const LOMBA_DESCRIPTION_FIELD_ID = "repost-claim-lomba-description";

const QUEUE_LOAD_FALLBACK = "Gagal memuat antrean klaim.";
const QUEUE_LOAD_NETWORK_MESSAGE = "Gagal memuat antrean karena gangguan koneksi.";
const PENDING_HEADING = "Klaim yang menunggu";
const DISPUTED_HEADING = "Klaim yang disengketakan";
const NO_PENDING_MESSAGE = "Tidak ada klaim yang menunggu keputusan.";
const NO_DISPUTED_MESSAGE = "Tidak ada klaim yang disengketakan.";
const NOTE_MISSING_MESSAGE = "Isi catatan, maksimal 1000 karakter.";
const OVERTURN_NOTICE_LINE = "Pemegang baru perlu memeriksa setiap isian.";

const METHOD_LINES: Record<ClaimMethod, string> = {
  organization_email: "Email organisasi",
  instagram_bio: "Bio Instagram",
  staff_check: "Pemeriksaan staf",
};

const PROOF_LABELS: Record<Exclude<ClaimMethod, "staff_check">, string> = {
  organization_email: "Domain yang cocok",
  instagram_bio: "Akun Instagram",
};

const CHANNEL_LINES = {
  hosted: "Dikelola di Lombakita",
  staff_repost: "Repost staf",
  manual_repost: "Repost pengunggah",
} as const;

const APPROVE_SENTENCE =
  "Klaim ini diperiksa ulang lalu disetujui: repost dipindahkan atau diturunkan sesuai pilihan pemohon. Kalau klaim lain sudah disetujui, klaim ini disimpan sebagai sengketa.";
const REFUSE_SENTENCE = "Klaim ini ditolak. Repost tidak berubah.";
const KEEP_SENTENCE = "Klaim pertama tetap berlaku. Klaim kedua ditolak dan repost tidak berubah.";
const OVERTURN_SENTENCE =
  "Klaim pertama dibatalkan. Repost dipindahkan lagi atau diturunkan sesuai klaim kedua, dan semua kontaknya dihapus.";

const APPROVED_MESSAGE = "Klaim disetujui.";
const DISPUTED_MESSAGE = "Repost sudah diklaim, jadi klaim ini disimpan sebagai sengketa.";
const REFUSED_MESSAGE = "Klaim ditolak.";
const KEPT_MESSAGE = "Klaim pertama dipertahankan.";
const OVERTURNED_MESSAGE = "Klaim pertama dibatalkan.";

const DECISION_FALLBACK = {
  approve: "Klaim gagal disetujui. Coba lagi.",
  refuse: "Klaim gagal ditolak. Coba lagi.",
  keep: "Klaim pertama gagal dipertahankan. Coba lagi.",
  overturn: "Klaim pertama gagal dibatalkan. Coba lagi.",
  document: "Dokumen gagal dibuka. Coba lagi.",
} as const;

const RELOAD_HINT = "Muat ulang halaman untuk melihat antrean terbaru.";
const POPUP_BLOCKED_MESSAGE = "Browser memblokir tab baru. Izinkan pop-up lalu coba lagi.";

// The refusals of the claim routes in the operator's words, on top of the takedown queue's copy,
// which holds the operator actor's codes.
const CLAIM_DECISION_ERROR_COPY: Partial<Record<string, string>> = {
  ...TAKEDOWN_DECISION_ERROR_COPY,
  repost_invalid_value:
    "Isian tidak valid. Periksa catatan dan tautan pendaftaran, yang harus diawali http:// atau https://.",
  repost_publish_incomplete: "Tautan pendaftaran repost yang tayang tidak boleh dikosongkan.",
  repost_claim_not_open: `Klaim ini sudah diputuskan. ${RELOAD_HINT}`,
  repost_claim_not_disputed: `Klaim ini tidak sedang disengketakan. ${RELOAD_HINT}`,
  repost_claim_target_invalid:
    "Pemohon tidak lagi menjalankan institusi tujuan, jadi klaim ini tidak bisa disetujui.",
  host_trust_removed:
    "Kepercayaan penyelenggara pemohon sudah dicabut, jadi klaim ini tidak bisa disetujui.",
  repost_claim_document_not_found: `Dokumen tidak ditemukan. ${RELOAD_HINT}`,
  repost_storage_unavailable: "Penyimpanan dokumen sedang tidak tersedia. Coba lagi nanti.",
};

const queueStateOf = (loaded: ClaimQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url };
};

const refusalOf = (response: Response, fallback: string): Promise<string> =>
  refusalOfDecisionResponse(response, CLAIM_DECISION_ERROR_COPY, fallback);

const claimUrlOf = (claimId: string): string => `${QUEUE_URL}/${encodeURIComponent(claimId)}`;

const documentUrlOf = (claimId: string, documentIndex: number): string =>
  `${claimUrlOf(claimId)}/documents/${documentIndex}`;

const platformLabelOf = (platform: string | null): string | null => {
  if (platform === null) return null;
  const option = REPOST_SOURCE_PLATFORM_OPTIONS.find((candidate) => candidate.value === platform);
  return option === undefined ? platform : option.label;
};

// ── The overturn pop-up ──────────────────────────────────────────────────────────────────────

const changedCategoryDescriptions = (
  categories: OverturnContent["categories"],
  edited: Record<string, string>,
): Record<string, string> => {
  const changed: Record<string, string> = {};
  for (const category of categories) {
    const stored = category.description ?? "";
    const next = edited[category.id] ?? stored;
    if (next !== stored) changed[category.id] = next;
  }
  return changed;
};

type OverturnFormProps = {
  content: OverturnContent;
  onSubmit: (note: string, corrections: OverturnCorrectionsBody) => Promise<ModalOutcome>;
};

// The pop-up footer submits this form. It sends only what staff changed, so an untouched field is
// never written again.
function OverturnForm({ content, onSubmit }: OverturnFormProps) {
  const runModalTask = useModalTask();
  const [note, setNote] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const [registrationUrl, setRegistrationUrl] = useState(content.registrationUrl ?? "");
  const [description, setDescription] = useState(content.description);
  const [categoryDescriptions, setCategoryDescriptions] = useState<Record<string, string>>({});
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([]);
  const { formRef, requestErrorFocus } = useFocusOnRefusedSubmit();
  const trimmedNote = note.trim();
  const showsNoteError = hasTriedToSubmit && trimmedNote.length === 0;

  const toggleImage = (imageId: string, isRemoved: boolean) =>
    setRemovedImageIds((current) =>
      isRemoved ? [...current, imageId] : current.filter((id) => id !== imageId),
    );

  const buildCorrections = (): OverturnCorrectionsBody => {
    const corrections: OverturnCorrectionsBody = {};
    if (registrationUrl !== (content.registrationUrl ?? "")) {
      corrections.registrationUrl = registrationUrl;
    }
    if (description !== content.description) corrections.description = description;
    const changedCategories = changedCategoryDescriptions(content.categories, categoryDescriptions);
    if (Object.keys(changedCategories).length > 0) {
      corrections.categoryDescriptions = changedCategories;
    }
    if (removedImageIds.length > 0) corrections.removeImageIds = removedImageIds;
    return corrections;
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedNote.length === 0) {
      requestErrorFocus();
      return;
    }
    void runModalTask(() => onSubmit(trimmedNote, buildCorrections()));
  };

  return (
    <form id={OVERTURN_FORM_ID} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>{OVERTURN_SENTENCE}</p>
      <p>{OVERTURN_NOTICE_LINE}</p>
      <FormField>
        <FormLabel htmlFor={REGISTRATION_URL_FIELD_ID}>Tautan pendaftaran</FormLabel>
        <FormInput
          id={REGISTRATION_URL_FIELD_ID}
          type="url"
          value={registrationUrl}
          maxLength={REGISTRATION_URL_MAX_LENGTH}
          onChange={(event) => setRegistrationUrl(event.target.value)}
        />
      </FormField>
      {content.images.length === 0 ? null : (
        <ul className="stack-sm">
          {content.images.map((image) => (
            <li key={image.id} className="stack-xs">
              {image.previewUrl === null ? null : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image.previewUrl} alt={`Gambar ${image.position + 1}`} />
              )}
              <CheckboxField
                checked={removedImageIds.includes(image.id)}
                onChange={(event) => toggleImage(image.id, event.target.checked)}
              >
                {`Hapus gambar ${image.position + 1}`}
              </CheckboxField>
            </li>
          ))}
        </ul>
      )}
      <FormField>
        <FormLabel htmlFor={LOMBA_DESCRIPTION_FIELD_ID}>Deskripsi lomba</FormLabel>
        <FormTextareaWithLimit
          id={LOMBA_DESCRIPTION_FIELD_ID}
          value={description}
          maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
          rows={4}
          onChange={(event) => setDescription(event.target.value)}
        />
      </FormField>
      {content.categories.map((category) => (
        <FormField key={category.id}>
          <FormLabel htmlFor={`repost-claim-category-${category.id}`}>
            {content.categories.length === 1
              ? "Deskripsi singkat"
              : `Deskripsi cabang: ${category.title}`}
          </FormLabel>
          <FormTextareaWithLimit
            id={`repost-claim-category-${category.id}`}
            value={categoryDescriptions[category.id] ?? category.description ?? ""}
            maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
            rows={3}
            onChange={(event) =>
              setCategoryDescriptions((current) => ({
                ...current,
                [category.id]: event.target.value,
              }))
            }
          />
        </FormField>
      ))}
      <FormField>
        <FormLabel htmlFor={OVERTURN_NOTE_ID} required>
          Catatan
        </FormLabel>
        <FormTextareaWithLimit
          id={OVERTURN_NOTE_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={3}
          error={showsNoteError ? NOTE_MISSING_MESSAGE : undefined}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </form>
  );
}

// ── The cards ────────────────────────────────────────────────────────────────────────────────

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function ClaimHeading({ claim }: { claim: ClaimQueueItem }) {
  const isDisputed = claim.status === "disputed";
  return (
    <div className="section-heading">
      <div>
        <h3>
          <ExternalLink href={claim.competition.publicPath}>{claim.competition.title}</ExternalLink>
        </h3>
        <p className="muted-copy">{CHANNEL_LINES[claim.competition.channel]}</p>
      </div>
      <div className="record-actions">
        <span className="status-badge" data-status={isDisputed ? "closing" : "awaiting"}>
          {isDisputed ? "Sengketa" : "Menunggu"}
        </span>
        {claim.manualRepostMark === null ? null : (
          <span className="status-badge" data-status="closing">
            {claim.manualRepostMark}
          </span>
        )}
      </div>
    </div>
  );
}

const claimantLineOf = (claim: ClaimQueueItem): string =>
  claim.claimantName === null
    ? claim.claimantEmail
    : `${claim.claimantName} · ${claim.claimantEmail}`;

function ActionValue({ claim }: { claim: ClaimQueueItem }) {
  if (claim.claimAction === "take_down") return <>Turunkan sekarang</>;
  if (claim.target === null) return <>Pindahkan ke institusi yang sudah tidak ada</>;
  return (
    <>
      {"Pindahkan ke "}
      <ExternalLink href={claim.target.publicPath}>{claim.target.displayName}</ExternalLink>
    </>
  );
}

const claimRowsOf = (claim: ClaimQueueItem): { label: string; value: ReactNode }[] => {
  const { competition } = claim;
  const rows: { label: string; value: ReactNode }[] = [
    { label: "Pemohon", value: claimantLineOf(claim) },
    { label: "Cara bukti", value: METHOD_LINES[claim.method] },
    { label: "Tindakan", value: <ActionValue claim={claim} /> },
    { label: "Dikirim", value: <LocalDate value={claim.createdAt} format="shortDate" /> },
  ];
  if (claim.method !== "staff_check" && claim.proofValue !== null) {
    rows.splice(2, 0, { label: PROOF_LABELS[claim.method], value: claim.proofValue });
  }
  const platformLabel = platformLabelOf(competition.sourcePlatform);
  if (platformLabel !== null || competition.sourceAccount !== null) {
    const source = [platformLabel, competition.sourceAccount].filter(Boolean).join(" · ");
    rows.push({ label: "Sumber", value: source });
  }
  if (competition.originalPostUrl !== null) {
    rows.push({
      label: "Unggahan asli",
      value: (
        <ExternalLink href={competition.originalPostUrl}>
          {competition.originalPostUrl}
        </ExternalLink>
      ),
    });
  }
  if (competition.organizerWebsiteUrl !== null) {
    rows.push({
      label: "Situs penyelenggara",
      value: (
        <ExternalLink href={competition.organizerWebsiteUrl}>
          {competition.organizerWebsiteUrl}
        </ExternalLink>
      ),
    });
  }
  if (claim.sourceChangedAfterPublishAt !== null) {
    rows.push({
      label: "Diubah setelah tayang",
      value: <LocalDate value={claim.sourceChangedAfterPublishAt} format="shortDate" />,
    });
  }
  if (claim.approvedClaim !== null) {
    const firstClaimant = claim.approvedClaim.claimantName ?? "Tanpa nama";
    const firstAction =
      claim.approvedClaim.claimAction === "move" ? "memindahkan repost" : "menurunkan repost";
    rows.push({ label: "Klaim pertama", value: `${firstClaimant}, ${firstAction}` });
  }
  return rows;
};

function DocumentButtons({
  claim,
  openingKey,
  onOpen,
}: {
  claim: ClaimQueueItem;
  openingKey: string | null;
  onOpen: (claimId: string, documentIndex: number) => void;
}) {
  if (claim.documentCount === 0) return null;
  return (
    <div className="record-actions">
      {Array.from({ length: claim.documentCount }, (_, index) => (
        <Button
          key={index}
          type="button"
          variant="outline"
          size="sm"
          loading={openingKey === `${claim.id}:${index}`}
          onClick={() => onOpen(claim.id, index)}
        >
          {claim.documentCount === 1 ? "Buka dokumen" : `Buka dokumen ${index + 1}`}
        </Button>
      ))}
    </div>
  );
}

type ClaimCardActions = {
  onApprove: () => void;
  onRefuse: () => void;
  onKeep: () => void;
  onOverturn: () => void;
  onOpenDocument: (claimId: string, documentIndex: number) => void;
};

function ClaimCard({
  claim,
  openingKey,
  actions,
}: {
  claim: ClaimQueueItem;
  openingKey: string | null;
  actions: ClaimCardActions;
}) {
  const isDisputed = claim.status === "disputed";
  return (
    <Card as="li" className="content-section stack-md">
      <ClaimHeading claim={claim} />
      <DetailList rows={claimRowsOf(claim)} />
      {claim.staffCheck === null ? null : <p>{claim.staffCheck}</p>}
      <DocumentButtons claim={claim} openingKey={openingKey} onOpen={actions.onOpenDocument} />
      <div className="record-actions">
        {isDisputed ? (
          <>
            <Button type="button" size="sm" onClick={actions.onKeep}>
              Pertahankan klaim pertama
            </Button>
            <Button
              type="button"
              variant="outline"
              tone="danger"
              size="sm"
              onClick={actions.onOverturn}
            >
              Batalkan klaim pertama
            </Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" onClick={actions.onApprove}>
              Setujui
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={actions.onRefuse}>
              Tolak
            </Button>
          </>
        )}
        {claim.competition.channel === "staff_repost" ? (
          <ButtonLink href={`/admin/reposts/${claim.competition.id}`} variant="link" size="sm">
            Buka repost
          </ButtonLink>
        ) : null}
      </div>
    </Card>
  );
}

function QueueSection({
  title,
  emptySentence,
  isEmpty,
  children,
}: {
  title: string;
  emptySentence: string;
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
          description={emptySentence}
        />
      ) : (
        <ul className="stack-md">{children}</ul>
      )}
    </section>
  );
}

// The staff Klaim tab: the claims that wait on staff and the disputed ones, each decided through its
// own route.
// The two lists of the Klaim queue, each on its own page.
export type RepostClaimQueueSection = "pending" | "disputed";

export function RepostClaimQueue({ section }: { section?: RepostClaimQueueSection } = {}) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const { page, setPage, pageSize, changePageSize } = useServerPagedRows(QUEUE_PAGE_SIZE);
  const queueUrl =
    section === undefined
      ? QUEUE_URL
      : `${QUEUE_URL}?${new URLSearchParams({ section, ...queuePageParamsOf(page, pageSize) })}`;

  // Reads the claims, one page of one status when a section is shown, or answers null after a toast.
  const fetchQueue = useCallback(async (): Promise<ClaimQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        addToast({ type: "error", message: QUEUE_LOAD_FALLBACK });
        return null;
      }
      const payload = (await response.json()) as { claims: ClaimQueueItem[]; total?: number };
      return { claims: payload.claims, total: payload.total ?? 0 };
    } catch {
      addToast({ type: "error", message: QUEUE_LOAD_NETWORK_MESSAGE });
      return null;
    }
  }, [addToast, queueUrl]);

  const reload = useCallback(async () => {
    setQueue({ status: "loading" });
    const loaded = await fetchQueue();
    setQueue(queueStateOf(loaded, queueUrl));
  }, [fetchQueue, queueUrl, setQueue]);

  useEffect(() => {
    let active = true;
    void fetchQueue().then((loaded) => {
      if (active) setQueue(queueStateOf(loaded, queueUrl));
    });
    return () => {
      active = false;
    };
  }, [fetchQueue, queueUrl]);

  const sendDecision = useCallback(
    async (decision: DecisionRequest): Promise<ModalOutcome> => {
      try {
        const response = await fetch(claimUrlOf(decision.claimId), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(decision.body),
        });
        if (!response.ok) {
          return { ok: false, message: await refusalOf(response, decision.fallback) };
        }
        const payload = (await response.json().catch(() => null)) as {
          claim?: { outcome?: string };
        } | null;
        const wasStoredAsDispute =
          payload?.claim?.outcome === "disputed" && decision.disputedMessage !== undefined;
        const message = wasStoredAsDispute ? decision.disputedMessage : decision.successMessage;
        addToast({ type: "success", message: message ?? decision.successMessage });
        void reload();
        return { ok: true };
      } catch {
        return { ok: false, message: NETWORK_ERROR_MESSAGE };
      }
    },
    [addToast, reload],
  );

  const openDocument = useCallback(
    async (claimId: string, documentIndex: number) => {
      // The tab opens at the click, because a browser blocks one opened after the request returns.
      const tab = window.open("", "_blank");
      if (tab === null) {
        addToast({ type: "error", message: POPUP_BLOCKED_MESSAGE });
        return;
      }
      setOpeningKey(`${claimId}:${documentIndex}`);
      try {
        const response = await fetch(documentUrlOf(claimId, documentIndex));
        if (!response.ok) {
          tab.close();
          addToast({
            type: "error",
            message: await refusalOf(response, DECISION_FALLBACK.document),
          });
          return;
        }
        const payload = (await response.json()) as { url: string };
        tab.opener = null;
        tab.location.href = payload.url;
      } catch {
        tab.close();
        addToast({ type: "error", message: NETWORK_ERROR_MESSAGE });
      } finally {
        setOpeningKey(null);
      }
    },
    [addToast],
  );

  const openNoteDecision = (
    claim: ClaimQueueItem,
    config: {
      title: string;
      formId: string;
      sentence: string;
      action: "approve" | "refuse" | "keep";
      label: string;
      successMessage: string;
      disputedMessage?: string;
      fallback: string;
    },
  ) => {
    openModal({
      title: config.title,
      wide: true,
      formId: config.formId,
      body: (
        <OptionalNoteForm
          formId={config.formId}
          sentence={config.sentence}
          onSubmit={(note) =>
            sendDecision({
              claimId: claim.id,
              body: { action: config.action, note },
              successMessage: config.successMessage,
              disputedMessage: config.disputedMessage,
              fallback: config.fallback,
            })
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: config.label, variant: "primary" }],
    });
  };

  const openApprove = (claim: ClaimQueueItem) =>
    openNoteDecision(claim, {
      title: "Setujui klaim ini?",
      formId: APPROVE_FORM_ID,
      sentence: APPROVE_SENTENCE,
      action: "approve",
      label: "Setujui",
      successMessage: APPROVED_MESSAGE,
      disputedMessage: DISPUTED_MESSAGE,
      fallback: DECISION_FALLBACK.approve,
    });

  const openRefuse = (claim: ClaimQueueItem) =>
    openNoteDecision(claim, {
      title: "Tolak klaim ini?",
      formId: REFUSE_FORM_ID,
      sentence: REFUSE_SENTENCE,
      action: "refuse",
      label: "Tolak",
      successMessage: REFUSED_MESSAGE,
      fallback: DECISION_FALLBACK.refuse,
    });

  const openKeep = (claim: ClaimQueueItem) =>
    openNoteDecision(claim, {
      title: "Pertahankan klaim pertama?",
      formId: KEEP_FORM_ID,
      sentence: KEEP_SENTENCE,
      action: "keep",
      label: "Pertahankan klaim pertama",
      successMessage: KEPT_MESSAGE,
      fallback: DECISION_FALLBACK.keep,
    });

  const openOverturn = (claim: ClaimQueueItem) => {
    if (claim.overturnContent === null) return;
    openModal({
      title: "Batalkan klaim pertama?",
      wide: true,
      formId: OVERTURN_FORM_ID,
      body: (
        <OverturnForm
          content={claim.overturnContent}
          onSubmit={(note, corrections) =>
            sendDecision({
              claimId: claim.id,
              body: { action: "overturn", note, corrections },
              successMessage: OVERTURNED_MESSAGE,
              fallback: DECISION_FALLBACK.overturn,
            })
          }
        />
      ),
      actions: [
        { label: "Batal" },
        { label: "Batalkan klaim pertama", variant: "primary", tone: "danger" },
      ],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label="Memuat antrean klaim"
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

  const pending = queue.claims.filter((claim) => claim.status === "pending");
  const disputed = queue.claims.filter((claim) => claim.status === "disputed");
  // A decision can empty the last page of a list, so the list steps back to the page before it.
  if (section !== undefined && queue.claims.length === 0 && page > 1) {
    setPage(page - 1);
    return null;
  }
  // Without a section the queue shows every list, as a test of one card needs it.
  const shows = (list: RepostClaimQueueSection): boolean =>
    section === undefined || section === list;
  const renderCard = (claim: ClaimQueueItem) => (
    <ClaimCard
      key={claim.id}
      claim={claim}
      openingKey={openingKey}
      actions={{
        onApprove: () => openApprove(claim),
        onRefuse: () => openRefuse(claim),
        onKeep: () => openKeep(claim),
        onOverturn: () => openOverturn(claim),
        onOpenDocument: (claimId, documentIndex) => void openDocument(claimId, documentIndex),
      }}
    />
  );

  return (
    <div className="stack-md">
      {shows("pending") ? (
        <QueueSection
          title={PENDING_HEADING}
          emptySentence={NO_PENDING_MESSAGE}
          isEmpty={pending.length === 0}
        >
          {pending.map(renderCard)}
        </QueueSection>
      ) : null}
      {shows("disputed") ? (
        <QueueSection
          title={DISPUTED_HEADING}
          emptySentence={NO_DISPUTED_MESSAGE}
          isEmpty={disputed.length === 0}
        >
          {disputed.map(renderCard)}
        </QueueSection>
      ) : null}
      {section === undefined ? null : (
        <TablePaging
          label="Halaman antrean klaim"
          className="card-list-paging"
          firstIndex={(page - 1) * pageSize}
          shownCount={queue.claims.length}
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
