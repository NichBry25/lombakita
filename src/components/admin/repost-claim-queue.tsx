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
  Card,
  CheckboxField,
  DetailList,
  EmptyState,
  FormField,
  FormInput,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  Skeleton,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import {
  OptionalNoteForm,
  refusalOfDecisionResponse,
  useFocusOnRefusedSubmit,
} from "@/components/admin/repost-takedown-queue";
import { repostSourcePlatformOptionsOf } from "@/components/reposts/repost-form-options";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { CLAIM_QUEUE_WORDS } from "@/lib/language/words/claim-queue-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { TAKEDOWN_QUEUE_WORDS } from "@/lib/language/words/takedown-queue-words";
import { MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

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

const claimWordsIn = (language: AppLanguage) => wordsIn(CLAIM_QUEUE_WORDS, language);

// The refusals of the claim routes in the operator's words, on top of the takedown queue's copy,
// which holds the operator actor's codes.
const claimDecisionErrorCopyOf = (language: AppLanguage): Partial<Record<string, string>> => ({
  ...wordsIn(TAKEDOWN_QUEUE_WORDS, language).refusals,
  ...claimWordsIn(language).refusals,
});

const queueStateOf = (loaded: ClaimQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url };
};

const refusalOf = (response: Response, fallback: string, language: AppLanguage): Promise<string> =>
  refusalOfDecisionResponse(response, claimDecisionErrorCopyOf(language), fallback, language);

const claimUrlOf = (claimId: string): string => `${QUEUE_URL}/${encodeURIComponent(claimId)}`;

const documentUrlOf = (claimId: string, documentIndex: number): string =>
  `${claimUrlOf(claimId)}/documents/${documentIndex}`;

const platformLabelOf = (platform: string | null, language: AppLanguage): string | null => {
  if (platform === null) return null;
  const { optionLabels } = wordsIn(REPOST_FORM_WORDS, language);
  const options = repostSourcePlatformOptionsOf(optionLabels);
  const option = options.find((candidate) => candidate.value === platform);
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
  const words = useWords(CLAIM_QUEUE_WORDS);
  const takedownWords = useWords(TAKEDOWN_QUEUE_WORDS);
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
      <p>{words.overturn.sentence}</p>
      <p>{words.overturnNotice}</p>
      <FormField>
        <FormLabel htmlFor={REGISTRATION_URL_FIELD_ID}>{words.registrationLinkLabel}</FormLabel>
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
                <img
                  src={image.previewUrl}
                  alt={takedownWords.content.imageAlt(image.position + 1)}
                />
              )}
              <CheckboxField
                checked={removedImageIds.includes(image.id)}
                onChange={(event) => toggleImage(image.id, event.target.checked)}
              >
                {takedownWords.content.removeImage(image.position + 1)}
              </CheckboxField>
            </li>
          ))}
        </ul>
      )}
      <FormField>
        <FormLabel htmlFor={LOMBA_DESCRIPTION_FIELD_ID}>
          {takedownWords.content.lombaDescription}
        </FormLabel>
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
              ? takedownWords.content.shortDescription
              : takedownWords.content.branchDescription(category.title)}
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
          {takedownWords.noteLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id={OVERTURN_NOTE_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={3}
          error={showsNoteError ? takedownWords.noteMissing : undefined}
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
  const language = useLanguage();
  const words = useWords(CLAIM_QUEUE_WORDS);
  const { channels } = useWords(TAKEDOWN_QUEUE_WORDS);
  const isDisputed = claim.status === "disputed";
  const publicPath = addressInLanguage(language, claim.competition.publicPath);
  return (
    <div className="section-heading">
      <div>
        <h3>
          <ExternalLink href={publicPath}>{claim.competition.title}</ExternalLink>
        </h3>
        <p className="muted-copy">{channels[claim.competition.channel]}</p>
      </div>
      <div className="record-actions">
        <span className="status-badge" data-status={isDisputed ? "closing" : "awaiting"}>
          {isDisputed ? words.badges.disputed : words.badges.pending}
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
  const language = useLanguage();
  const words = useWords(CLAIM_QUEUE_WORDS);
  if (claim.claimAction === "take_down") return <>{words.takeDownNow}</>;
  if (claim.target === null) return <>{words.moveToGone}</>;
  const targetPath = addressInLanguage(language, claim.target.publicPath);
  return (
    <>
      {words.moveToLead}
      <ExternalLink href={targetPath}>{claim.target.displayName}</ExternalLink>
    </>
  );
}

const claimRowsOf = (
  claim: ClaimQueueItem,
  language: AppLanguage,
): { label: string; value: ReactNode }[] => {
  const { competition } = claim;
  const words = claimWordsIn(language);
  const labels = words.facts;
  const rows: { label: string; value: ReactNode }[] = [
    { label: labels.claimant, value: claimantLineOf(claim) },
    { label: labels.method, value: words.methods[claim.method] },
    { label: labels.action, value: <ActionValue claim={claim} /> },
    { label: labels.sentAt, value: <LocalDate value={claim.createdAt} format="shortDate" /> },
  ];
  if (claim.method !== "staff_check" && claim.proofValue !== null) {
    rows.splice(2, 0, { label: words.proofLabels[claim.method], value: claim.proofValue });
  }
  const platformLabel = platformLabelOf(competition.sourcePlatform, language);
  if (platformLabel !== null || competition.sourceAccount !== null) {
    const source = [platformLabel, competition.sourceAccount].filter(Boolean).join(" · ");
    rows.push({ label: labels.source, value: source });
  }
  if (competition.originalPostUrl !== null) {
    rows.push({
      label: labels.originalPost,
      value: (
        <ExternalLink href={competition.originalPostUrl}>
          {competition.originalPostUrl}
        </ExternalLink>
      ),
    });
  }
  if (competition.organizerWebsiteUrl !== null) {
    rows.push({
      label: labels.organizerWebsite,
      value: (
        <ExternalLink href={competition.organizerWebsiteUrl}>
          {competition.organizerWebsiteUrl}
        </ExternalLink>
      ),
    });
  }
  if (claim.sourceChangedAfterPublishAt !== null) {
    rows.push({
      label: labels.changedAfterLive,
      value: <LocalDate value={claim.sourceChangedAfterPublishAt} format="shortDate" />,
    });
  }
  if (claim.approvedClaim !== null) {
    const firstClaimant = claim.approvedClaim.claimantName ?? words.noName;
    const firstAction =
      claim.approvedClaim.claimAction === "move" ? words.movedTheRepost : words.tookDownTheRepost;
    rows.push({ label: labels.firstClaim, value: `${firstClaimant}, ${firstAction}` });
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
  const words = useWords(CLAIM_QUEUE_WORDS).documents;
  if (claim.documentCount === 0) return null;
  return (
    <div className="record-actions">
      {Array.from({ length: claim.documentCount }, (_, index) => (
        <Button
          key={index}
          type="button"
          variant="link"
          size="sm"
          loading={openingKey === `${claim.id}:${index}`}
          aria-label={claim.documentCount === 1 ? words.onlyName : words.numberedName(index + 1)}
          leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
          onClick={() => onOpen(claim.id, index)}
        >
          {claim.documentCount === 1 ? words.onlyText : words.numberedText(index + 1)}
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
  const language = useLanguage();
  const words = useWords(CLAIM_QUEUE_WORDS);
  const isDisputed = claim.status === "disputed";
  return (
    <Card as="li" className="content-section stack-md">
      <ClaimHeading claim={claim} />
      <DetailList rows={claimRowsOf(claim, language)} />
      {claim.staffCheck === null ? null : <p>{claim.staffCheck}</p>}
      <DocumentButtons claim={claim} openingKey={openingKey} onOpen={actions.onOpenDocument} />
      <div className="record-actions">
        {isDisputed ? (
          <>
            <Button type="button" size="sm" onClick={actions.onKeep}>
              {words.keepButton}
            </Button>
            <Button
              type="button"
              variant="outline"
              tone="danger"
              size="sm"
              onClick={actions.onOverturn}
            >
              {words.overturnButton}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" size="sm" onClick={actions.onApprove}>
              {words.approveButton}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={actions.onRefuse}>
              {words.refuseButton}
            </Button>
          </>
        )}
        {claim.competition.channel === "staff_repost" ? (
          <ButtonLink href={`/admin/reposts/${claim.competition.id}`} variant="link" size="sm">
            {words.openRepostLink}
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
  const words = useWords(CLAIM_QUEUE_WORDS);
  return (
    <section className="stack-md">
      <h2>{title}</h2>
      {isEmpty ? (
        <EmptyState
          kind="queue-clear"
          size="compact"
          title={words.emptyTitle}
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
  const language = useLanguage();
  const words = useWords(CLAIM_QUEUE_WORDS);
  // The loaders read the language from here, so a change of language does not load the queue again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const { page, pageSize, pagingPropsFor } = useServerPagedRows(
    QUEUE_PAGE_SIZE,
    queue.status === "ready" ? queue.total : null,
  );
  const queueUrl =
    section === undefined
      ? QUEUE_URL
      : `${QUEUE_URL}?${new URLSearchParams({ section, ...queuePageParamsOf(page, pageSize) })}`;

  // Reads the claims, one page of one status when a section is shown, or answers null after a toast.
  const fetchQueue = useCallback(async (): Promise<ClaimQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        const message = claimWordsIn(languageRef.current).loadFailed;
        addToast({ type: "error", message });
        return null;
      }
      const payload = (await response.json()) as { claims: ClaimQueueItem[]; total?: number };
      return { claims: payload.claims, total: payload.total ?? 0 };
    } catch {
      const message = claimWordsIn(languageRef.current).loadConnectionFailed;
      addToast({ type: "error", message });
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
          const { fallback } = decision;
          const message = await refusalOf(response, fallback, languageRef.current);
          return { ok: false, message };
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
        const { requestNotSent } = wordsIn(COMPETITION_REFUSAL_WORDS, languageRef.current);
        return { ok: false, message: requestNotSent };
      }
    },
    [addToast, reload],
  );

  const openDocument = useCallback(
    async (claimId: string, documentIndex: number) => {
      // The tab opens at the click, because a browser blocks one opened after the request returns.
      const tab = window.open("", "_blank");
      if (tab === null) {
        const message = claimWordsIn(languageRef.current).popupBlocked;
        addToast({ type: "error", message });
        return;
      }
      setOpeningKey(`${claimId}:${documentIndex}`);
      try {
        const response = await fetch(documentUrlOf(claimId, documentIndex));
        if (!response.ok) {
          tab.close();
          const fallback = claimWordsIn(languageRef.current).fallbacks.document;
          const message = await refusalOf(response, fallback, languageRef.current);
          addToast({ type: "error", message });
          return;
        }
        const payload = (await response.json()) as { url: string };
        tab.opener = null;
        tab.location.href = payload.url;
      } catch {
        tab.close();
        const { requestNotSent } = wordsIn(COMPETITION_REFUSAL_WORDS, languageRef.current);
        addToast({ type: "error", message: requestNotSent });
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
      actions: [{ label: words.goBackButton }, { label: config.label, variant: "primary" }],
    });
  };

  const openApprove = (claim: ClaimQueueItem) =>
    openNoteDecision(claim, {
      title: words.approve.title,
      formId: APPROVE_FORM_ID,
      sentence: words.approve.sentence,
      action: "approve",
      label: words.approveButton,
      successMessage: words.done.approved,
      disputedMessage: words.done.disputed,
      fallback: words.fallbacks.approve,
    });

  const openRefuse = (claim: ClaimQueueItem) =>
    openNoteDecision(claim, {
      title: words.refuse.title,
      formId: REFUSE_FORM_ID,
      sentence: words.refuse.sentence,
      action: "refuse",
      label: words.refuseButton,
      successMessage: words.done.refused,
      fallback: words.fallbacks.refuse,
    });

  const openKeep = (claim: ClaimQueueItem) =>
    openNoteDecision(claim, {
      title: words.keep.title,
      formId: KEEP_FORM_ID,
      sentence: words.keep.sentence,
      action: "keep",
      label: words.keepButton,
      successMessage: words.done.kept,
      fallback: words.fallbacks.keep,
    });

  const openOverturn = (claim: ClaimQueueItem) => {
    if (claim.overturnContent === null) return;
    openModal({
      title: words.overturn.title,
      wide: true,
      formId: OVERTURN_FORM_ID,
      body: (
        <OverturnForm
          content={claim.overturnContent}
          onSubmit={(note, corrections) =>
            sendDecision({
              claimId: claim.id,
              body: { action: "overturn", note, corrections },
              successMessage: words.done.overturned,
              fallback: words.fallbacks.overturn,
            })
          }
        />
      ),
      actions: [
        { label: words.goBackButton },
        { label: words.overturnButton, variant: "primary", tone: "danger" },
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
        action={{ label: words.reloadButton, onSelect: () => void reload() }}
      />
    );
  }

  const pending = queue.claims.filter((claim) => claim.status === "pending");
  const disputed = queue.claims.filter((claim) => claim.status === "disputed");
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
          title={words.pendingHeading}
          emptySentence={words.noPending}
          isEmpty={pending.length === 0}
        >
          {pending.map(renderCard)}
        </QueueSection>
      ) : null}
      {shows("disputed") ? (
        <QueueSection
          title={words.disputedHeading}
          emptySentence={words.noDisputed}
          isEmpty={disputed.length === 0}
        >
          {disputed.map(renderCard)}
        </QueueSection>
      ) : null}
      {section === undefined ? null : (
        <TablePaging
          label={words.pagingName}
          className="card-list-paging"
          {...pagingPropsFor(queue.claims.length)}
        />
      )}
    </div>
  );
}
