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
import { removedLinkMessageOf, toRefusal } from "@/components/reposts/repost-form-refusal";
import {
  Button,
  ButtonLink,
  Card,
  CheckboxField,
  DetailList,
  EmptyState,
  FormField,
  FormHelp,
  FormLabel,
  FormTextareaWithLimit,
  FormError,
  SelectField,
  Skeleton,
  useFocusOnRefusedSubmit,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import {
  cabangCorrectionBodyOf,
  CabangCorrectionFields,
  guidebookCorrectionBodyOf,
  GuidebookCorrectionFields,
  hasCabangCorrectionErrors,
  hasGuidebookCorrectionErrors,
  NO_GUIDEBOOK_EDITS,
  type CabangCorrectionBody,
  type CabangCorrectionContent,
  type GuidebookCorrectionBody,
  type GuidebookCorrectionContent,
  type GuidebookEdits,
  NO_STAGE_EDITS,
  stageCorrectionBodyOf,
  StageCorrectionFields,
  type StageCorrectionBody,
  type StageCorrectionContent,
  type StageEdits,
} from "@/components/admin/repost-cabang-corrections";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { TAKEDOWN_QUEUE_WORDS } from "@/lib/language/words/takedown-queue-words";
import {
  StaffTextLanguageNote,
  useStaffTextLanguageNoteId,
} from "@/components/admin/staff-text-language-note";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

// The queue as its route answers it. JSON carries the dates as ISO strings.
type RepostChannel = "hosted" | "staff_repost" | "manual_repost";

type TakedownQueueContact = { id: string; name: string; roleLabel: string | null };

export type TakedownQueueRequest = {
  id: string;
  competitionId: string;
  title: string;
  publicPath: string;
  channel: RepostChannel;
  scope: "whole_listing" | "own_contact_only";
  requesterEmail: string;
  reason: string;
  createdAt: string;
  contact: TakedownQueueContact | null;
  contactChoices: TakedownQueueContact[];
  repostContent: {
    images: { id: string; position: number; previewUrl: string | null }[];
    categories: CabangCorrectionContent[];
    guidebooks: GuidebookCorrectionContent[];
    stages: StageCorrectionContent[];
  } | null;
};

export type TakedownQueueRepost = {
  competitionId: string;
  title: string;
  channel: RepostChannel;
  takenDownKind: "organizer_request" | "staff" | "poster";
  takenDownAt: string;
  linksReleasedAt: string | null;
  takenDownByClaim: boolean;
};

export type TakedownQueueItems = {
  requests: TakedownQueueRequest[];
  takenDown: TakedownQueueRepost[];
};

type QueueState =
  | { status: "loading" }
  | { status: "failed" }
  // url is the read the entries came from, so a page still on its way is not taken for this one.
  | { status: "ready"; items: TakedownQueueItems; total: number; url: string };

type TakedownQueuePage = { items: TakedownQueueItems; total: number };

type DecisionRequest = {
  url: string;
  body?: unknown;
  successMessage: string;
  fallback: string;
};

const QUEUE_URL = "/api/platform-ops/reposts/takedown-requests";
const REPOSTS_URL = "/api/platform-ops/reposts";

const NOTE_MAX_LENGTH = 1000;

const TAKEDOWN_FORM_ID = "repost-takedown-form";
const REMOVE_CONTACT_FORM_ID = "repost-remove-contact-form";
const DISMISS_FORM_ID = "repost-dismiss-form";
const NOTE_FIELD_ID = "repost-decision-note";

const CONTACT_CHOICE_FIELD_ID = "repost-contact-choice";
const CONTACT_CHOICE_ERROR_ID = "repost-contact-choice-error";

const takedownWordsIn = (language: AppLanguage) => wordsIn(TAKEDOWN_QUEUE_WORDS, language);

const queueStateOf = (loaded: TakedownQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url };
};

type DecisionRefusal = {
  code?: string;
  message?: string;
  details?: { fields?: string[]; reason?: unknown };
};

// A refused correction of a cabang names what is wrong. An Indonesian page shows the sentence the
// server wrote, an English page words the refusal as the repost form does.
const isRefusedCorrection = ({ code, details }: DecisionRefusal): boolean => {
  if (code === "repost_cabang_link_required") return true;
  const field = details?.fields?.[0];
  if (code !== "repost_invalid_value" || field === undefined) return false;
  if (field.startsWith("categories") || field.startsWith("stages")) return true;
  return field === "guidebooks";
};

export const refusalOfDecisionResponse = async (
  response: Response,
  surfaceCopy: Partial<Record<string, string>>,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const unreadCopy = response.clone();
  const payload = (await response.json().catch(() => null)) as { error?: DecisionRefusal } | null;
  const refusal = payload?.error ?? {};
  const { code, message } = refusal;
  const { fields, reason } = refusal.details ?? {};
  const removedLink = { code, reason, message, fields };
  const removedLinkMessage = removedLinkMessageOf(removedLink, fallback, language);
  if (removedLinkMessage !== null) return removedLinkMessage;
  if (!isRefusedCorrection(refusal)) {
    return errorMessageFor(code, surfaceCopy, fallback, language);
  }
  if (language === "id") return message ?? fallback;
  const worded = await toRefusal(unreadCopy, fallback, language);
  return worded.message;
};

const decisionRefusalOf = (
  response: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> =>
  refusalOfDecisionResponse(response, takedownWordsIn(language).refusals, fallback, language);

type TakedownNoteFormProps = {
  formId: string;
  sentence: string;
  // Only the poster of a manual repost is sent the note of its takedown.
  isReadOutsideStaff: boolean;
  onSubmit: (note: string, releaseLinks: boolean) => Promise<ModalOutcome>;
  // When set, the form has no "Bebaskan tautan" box and shows this line in its place.
  fixedLinksHelp?: string;
};

// The pop-up footer submits this form. A missing note shows its field error and sends nothing. The
// repost takedown of the report queue uses this form too.
export function RepostTakedownNoteForm({
  formId,
  sentence,
  isReadOutsideStaff,
  onSubmit,
  fixedLinksHelp,
}: TakedownNoteFormProps) {
  const runModalTask = useModalTask();
  const [note, setNote] = useState("");
  const [releaseLinks, setReleaseLinks] = useState(false);
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  const { formRef, requestErrorFocus } = useFocusOnRefusedSubmit();
  const trimmedNote = note.trim();
  const showsNoteError = hasTriedToSubmit && trimmedNote.length === 0;
  const languageNoteId = useStaffTextLanguageNoteId();
  const noteId = isReadOutsideStaff ? languageNoteId : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedNote.length === 0) {
      requestErrorFocus();
      return;
    }
    void runModalTask(() => onSubmit(trimmedNote, releaseLinks));
  };

  return (
    <form id={formId} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>{sentence}</p>
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID} required>
          {words.noteLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? words.noteMissing : undefined}
          onChange={(event) => setNote(event.target.value)}
          aria-describedby={noteId}
        />
        <StaffTextLanguageNote id={noteId} />
      </FormField>
      {fixedLinksHelp === undefined ? (
        <FormField>
          <CheckboxField
            checked={releaseLinks}
            onChange={(event) => setReleaseLinks(event.target.checked)}
          >
            {words.releaseLinksBox}
          </CheckboxField>
          <FormHelp>{words.releaseLinksHelp}</FormHelp>
        </FormField>
      ) : (
        <FormHelp>{fixedLinksHelp}</FormHelp>
      )}
    </form>
  );
}

type OptionalNoteFormProps = {
  formId: string;
  sentence: string;
  isReadOutsideStaff: boolean;
  onSubmit: (note: string | null) => Promise<ModalOutcome>;
};

export function OptionalNoteForm({
  formId,
  sentence,
  isReadOutsideStaff,
  onSubmit,
}: OptionalNoteFormProps) {
  const runModalTask = useModalTask();
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  const [note, setNote] = useState("");
  const languageNoteId = useStaffTextLanguageNoteId();
  const noteId = isReadOutsideStaff ? languageNoteId : undefined;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedNote = note.trim();
    void runModalTask(() => onSubmit(trimmedNote === "" ? null : trimmedNote));
  };

  return (
    <form id={formId} noValidate onSubmit={submit} className="stack-md">
      <p>{sentence}</p>
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID}>{words.noteLabel}</FormLabel>
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={4}
          onChange={(event) => setNote(event.target.value)}
          aria-describedby={noteId}
        />
        <StaffTextLanguageNote id={noteId} />
      </FormField>
    </form>
  );
}

type RemoveContactEdit = {
  note: string | null;
  contactId?: string;
  removeImageIds: string[];
  categories: Record<string, CabangCorrectionBody>;
  guidebooks?: GuidebookCorrectionBody[];
  stages?: StageCorrectionBody[];
};

type RemoveContactFormProps = {
  content: NonNullable<TakedownQueueRequest["repostContent"]>;
  contactChoices: TakedownQueueContact[];
  onSubmit: (edit: RemoveContactEdit) => Promise<ModalOutcome>;
};

const contactLineOf = ({ name, roleLabel }: TakedownQueueContact): string =>
  roleLabel === null ? name : `${name} · ${roleLabel}`;

// The pop-up footer submits this form. It sends only what staff changed, so an untouched value is
// never written again. When the request's own contact is gone, staff must pick the contact to
// delete from the contacts the repost has now.
function RemoveContactForm({ content, contactChoices, onSubmit }: RemoveContactFormProps) {
  const runModalTask = useModalTask();
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  const { formRef, requestErrorFocus } = useFocusOnRefusedSubmit();
  const [chosenContactId, setChosenContactId] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const mustChooseContact = contactChoices.length > 0;
  const showsContactError = hasTriedToSubmit && mustChooseContact && chosenContactId === "";
  const [note, setNote] = useState("");
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([]);
  const [editedCabang, setEditedCabang] = useState<Record<string, CabangCorrectionBody>>({});
  const [guidebookEdits, setGuidebookEdits] = useState<GuidebookEdits>(NO_GUIDEBOOK_EDITS);
  const [stageEdits, setStageEdits] = useState<StageEdits>(NO_STAGE_EDITS);

  const toggleImage = (imageId: string, isRemoved: boolean) =>
    setRemovedImageIds((current) =>
      isRemoved ? [...current, imageId] : current.filter((id) => id !== imageId),
    );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    const isContactMissing = mustChooseContact && chosenContactId === "";
    const hasCorrectionErrors =
      hasCabangCorrectionErrors(content.categories, editedCabang) ||
      hasGuidebookCorrectionErrors(content.guidebooks, guidebookEdits);
    if (isContactMissing || hasCorrectionErrors) {
      requestErrorFocus();
      return;
    }
    const trimmedNote = note.trim();
    const edit: RemoveContactEdit = {
      note: trimmedNote === "" ? null : trimmedNote,
      removeImageIds: removedImageIds,
      categories: cabangCorrectionBodyOf(content.categories, editedCabang),
    };
    const guidebooks = guidebookCorrectionBodyOf(content.guidebooks, guidebookEdits);
    if (guidebooks.length > 0) edit.guidebooks = guidebooks;
    const stages = stageCorrectionBodyOf(content.stages, stageEdits);
    if (stages.length > 0) edit.stages = stages;
    if (mustChooseContact) edit.contactId = chosenContactId;
    void runModalTask(() => onSubmit(edit));
  };

  return (
    <form
      id={REMOVE_CONTACT_FORM_ID}
      ref={formRef}
      noValidate
      onSubmit={submit}
      className="stack-md"
    >
      <p>{words.removeContact.sentence}</p>
      {mustChooseContact ? (
        <FormField>
          <FormLabel htmlFor={CONTACT_CHOICE_FIELD_ID} required>
            {words.contactChoiceLabel}
          </FormLabel>
          <SelectField
            id={CONTACT_CHOICE_FIELD_ID}
            label={words.contactChoiceLabel}
            required
            options={contactChoices.map((contact) => ({
              value: contact.id,
              label: contactLineOf(contact),
            }))}
            value={chosenContactId}
            onChange={setChosenContactId}
            aria-invalid={showsContactError ? true : undefined}
            aria-describedby={showsContactError ? CONTACT_CHOICE_ERROR_ID : undefined}
          />
          {showsContactError ? (
            <FormError id={CONTACT_CHOICE_ERROR_ID}>{words.contactChoiceMissing}</FormError>
          ) : (
            <FormHelp>{words.contactChoiceHelp}</FormHelp>
          )}
        </FormField>
      ) : null}
      {content.images.length === 0 ? null : (
        <ul className="stack-sm">
          {content.images.map((image) => (
            <li key={image.id} className="stack-xs">
              {image.previewUrl === null ? null : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image.previewUrl} alt={words.content.imageAlt(image.position + 1)} />
              )}
              <CheckboxField
                checked={removedImageIds.includes(image.id)}
                onChange={(event) => toggleImage(image.id, event.target.checked)}
              >
                {words.content.removeImage(image.position + 1)}
              </CheckboxField>
            </li>
          ))}
        </ul>
      )}
      <GuidebookCorrectionFields
        guidebooks={content.guidebooks}
        edits={guidebookEdits}
        onChange={setGuidebookEdits}
        showsErrors={hasTriedToSubmit}
      />
      <CabangCorrectionFields
        categories={content.categories}
        edited={editedCabang}
        onChange={setEditedCabang}
        showsErrors={hasTriedToSubmit}
        idPrefix="repost-cabang"
      />
      <StageCorrectionFields stages={content.stages} edits={stageEdits} onChange={setStageEdits} />
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID}>{words.noteLabel}</FormLabel>
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={3}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </form>
  );
}

function RequestHeading({ request }: { request: TakedownQueueRequest }) {
  const language = useLanguage();
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  return (
    <div className="section-heading">
      <div>
        <h3>
          <a
            href={addressInLanguage(language, request.publicPath)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {request.title}
          </a>
        </h3>
        <p className="muted-copy">{words.channels[request.channel]}</p>
      </div>
    </div>
  );
}

function ContactValue({ request }: { request: TakedownQueueRequest }) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  if (request.contact === null) return <>{words.contactChanged}</>;
  return <>{contactLineOf(request.contact)}</>;
}

function RequestCard({
  request,
  onTakeDown,
  onRemoveContact,
  onDismiss,
}: {
  request: TakedownQueueRequest;
  onTakeDown: () => void;
  onRemoveContact: () => void;
  onDismiss: () => void;
}) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  const labels = words.requestFacts;
  const rows: { label: string; value: ReactNode }[] = [
    { label: labels.requested, value: words.scopes[request.scope] },
    { label: labels.requesterEmail, value: request.requesterEmail },
    { label: labels.reason, value: request.reason },
    { label: labels.sentAt, value: <LocalDate value={request.createdAt} format="shortDate" /> },
  ];
  if (request.scope === "own_contact_only") {
    rows.splice(1, 0, { label: labels.contact, value: <ContactValue request={request} /> });
  }
  const hasContactToRemove = request.contact !== null || request.contactChoices.length > 0;
  const canRemoveContact = request.scope === "own_contact_only" && hasContactToRemove;
  return (
    <Card as="li" className="content-section stack-md">
      <RequestHeading request={request} />
      <DetailList rows={rows} />
      <div className="record-actions">
        <Button type="button" variant="outline" tone="danger" size="sm" onClick={onTakeDown}>
          {words.takeDownButton}
        </Button>
        {canRemoveContact ? (
          <Button type="button" variant="outline" tone="danger" size="sm" onClick={onRemoveContact}>
            {words.removeContactButton}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
          {words.dismissButton}
        </Button>
        {request.channel === "staff_repost" ? (
          <ButtonLink href={`/admin/reposts/${request.competitionId}`} variant="link" size="sm">
            {words.openRepostLink}
          </ButtonLink>
        ) : null}
      </div>
    </Card>
  );
}

function TakenDownCard({
  repost,
  onReleaseLinks,
  onRestore,
}: {
  repost: TakedownQueueRepost;
  onReleaseLinks: () => void;
  onRestore: () => void;
}) {
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  const labels = words.takenDownFacts;
  const rows: { label: string; value: ReactNode }[] = [
    { label: labels.takenDown, value: words.kindLines[repost.takenDownKind] },
    { label: labels.date, value: <LocalDate value={repost.takenDownAt} format="shortDate" /> },
  ];
  if (repost.linksReleasedAt !== null) {
    rows.push({
      label: labels.linksReleased,
      value: <LocalDate value={repost.linksReleasedAt} format="shortDate" />,
    });
  }
  const canReleaseLinks = repost.linksReleasedAt === null;
  const canRestore = repost.takenDownKind === "staff" || repost.takenDownByClaim;
  return (
    <Card as="li" className="content-section stack-md">
      <div className="section-heading">
        <div>
          <h3>{repost.title}</h3>
          <p className="muted-copy">{words.channels[repost.channel]}</p>
        </div>
      </div>
      <DetailList rows={rows} />
      {canReleaseLinks || canRestore ? (
        <div className="record-actions record-actions-end">
          {canReleaseLinks ? (
            <Button type="button" variant="outline" size="sm" onClick={onReleaseLinks}>
              {words.releaseLinksBox}
            </Button>
          ) : null}
          {canRestore ? (
            <Button type="button" variant="outline" size="sm" onClick={onRestore}>
              {words.restoreButton}
            </Button>
          ) : null}
        </div>
      ) : null}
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
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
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

const requestUrlOf = (requestId: string): string => `${QUEUE_URL}/${encodeURIComponent(requestId)}`;

const repostUrlOf = (competitionId: string, route: string): string =>
  `${REPOSTS_URL}/${encodeURIComponent(competitionId)}/${route}`;

// The staff Penurunan tab: open takedown requests and the reposts that are taken down, each decided
// through its own route.
// The two lists of the Penurunan queue, each on its own page.
export type RepostTakedownQueueSection = "requests" | "takenDown";

export function RepostTakedownQueue({ section }: { section?: RepostTakedownQueueSection } = {}) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = useWords(TAKEDOWN_QUEUE_WORDS);
  // The loader reads the language from here, so a change of language does not load the queue again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const { page, pageSize, pagingPropsFor } = useServerPagedRows(
    QUEUE_PAGE_SIZE,
    queue.status === "ready" ? queue.total : null,
  );
  const queueUrl =
    section === undefined
      ? QUEUE_URL
      : `${QUEUE_URL}?${new URLSearchParams({ section, ...queuePageParamsOf(page, pageSize) })}`;

  // Reads the queue, one page of one list when a section is shown, or answers null after a toast.
  const fetchQueue = useCallback(async (): Promise<TakedownQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        const message = takedownWordsIn(languageRef.current).loadFailed;
        addToast({ type: "error", message });
        return null;
      }
      const payload = (await response.json()) as { queue: TakedownQueueItems; total?: number };
      return { items: payload.queue, total: payload.total ?? 0 };
    } catch {
      const message = takedownWordsIn(languageRef.current).loadConnectionFailed;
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
        const response = await fetch(decision.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(decision.body ?? {}),
        });
        if (!response.ok) {
          const { fallback } = decision;
          const message = await decisionRefusalOf(response, fallback, languageRef.current);
          return { ok: false, message };
        }
        addToast({ type: "success", message: decision.successMessage });
        void reload();
        return { ok: true };
      } catch {
        const { requestNotSent } = wordsIn(COMPETITION_REFUSAL_WORDS, languageRef.current);
        return { ok: false, message: requestNotSent };
      }
    },
    [addToast, reload],
  );

  const openTakeDown = (request: TakedownQueueRequest) => {
    openModal({
      title: words.takeDown.title,
      wide: true,
      formId: TAKEDOWN_FORM_ID,
      body: (
        <RepostTakedownNoteForm
          formId={TAKEDOWN_FORM_ID}
          sentence={words.takeDown.sentence}
          isReadOutsideStaff={request.channel === "manual_repost"}
          onSubmit={(note, releaseLinks) =>
            sendDecision({
              url: requestUrlOf(request.id),
              body: { action: "take_down", note, releaseLinks },
              successMessage: words.done.takenDown,
              fallback: words.fallbacks.takeDown,
            })
          }
        />
      ),
      actions: [
        { label: words.goBackButton },
        { label: words.takeDownButton, variant: "primary", tone: "danger" },
      ],
    });
  };

  const openRemoveContact = (request: TakedownQueueRequest) => {
    if (request.repostContent === null) return;
    openModal({
      title: words.removeContact.title,
      wide: true,
      formId: REMOVE_CONTACT_FORM_ID,
      body: (
        <RemoveContactForm
          content={request.repostContent}
          contactChoices={request.contactChoices}
          onSubmit={(edit) =>
            sendDecision({
              url: requestUrlOf(request.id),
              body: { action: "remove_contact", ...edit },
              successMessage: words.done.contactRemoved,
              fallback: words.fallbacks.removeContact,
            })
          }
        />
      ),
      actions: [
        { label: words.goBackButton },
        { label: words.removeContactButton, variant: "primary", tone: "danger" },
      ],
    });
  };

  const openDismiss = (request: TakedownQueueRequest) => {
    openModal({
      title: words.dismiss.title,
      wide: true,
      formId: DISMISS_FORM_ID,
      body: (
        <OptionalNoteForm
          formId={DISMISS_FORM_ID}
          sentence={words.dismiss.sentence}
          isReadOutsideStaff={false}
          onSubmit={(note) =>
            sendDecision({
              url: requestUrlOf(request.id),
              body: { action: "dismiss", note },
              successMessage: words.done.dismissed,
              fallback: words.fallbacks.dismiss,
            })
          }
        />
      ),
      actions: [{ label: words.goBackButton }, { label: words.dismissButton, variant: "primary" }],
    });
  };

  const openReleaseLinks = (repost: TakedownQueueRepost) => {
    openModal({
      title: words.release.title,
      body: <p>{words.release.sentence}</p>,
      actions: [
        { label: words.goBackButton },
        {
          label: words.releaseLinksBox,
          variant: "primary",
          onClick: () =>
            sendDecision({
              url: repostUrlOf(repost.competitionId, "release-links"),
              successMessage: words.done.linksReleased,
              fallback: words.fallbacks.releaseLinks,
            }),
        },
      ],
    });
  };

  const openRestore = (repost: TakedownQueueRepost) => {
    openModal({
      title: words.restore.title,
      body: <p>{words.restore.sentence}</p>,
      actions: [
        { label: words.goBackButton },
        {
          label: words.restoreButton,
          variant: "primary",
          onClick: () =>
            sendDecision({
              url: repostUrlOf(repost.competitionId, "restore"),
              successMessage: words.done.restored,
              fallback: words.fallbacks.restore,
            }),
        },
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

  const { requests, takenDown } = queue.items;
  const shownCount = section === undefined ? 1 : queue.items[section].length;
  // Without a section the queue shows every list, as a test of one card needs it.
  const shows = (list: RepostTakedownQueueSection): boolean =>
    section === undefined || section === list;

  return (
    <div className="stack-md">
      {shows("requests") ? (
        <QueueSection
          title={words.requestsHeading}
          emptySentence={words.noRequests}
          isEmpty={requests.length === 0}
        >
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              onTakeDown={() => openTakeDown(request)}
              onRemoveContact={() => openRemoveContact(request)}
              onDismiss={() => openDismiss(request)}
            />
          ))}
        </QueueSection>
      ) : null}
      {shows("takenDown") ? (
        <QueueSection
          title={words.takenDownHeading}
          emptySentence={words.noTakenDown}
          isEmpty={takenDown.length === 0}
        >
          {takenDown.map((repost) => (
            <TakenDownCard
              key={repost.competitionId}
              repost={repost}
              onReleaseLinks={() => openReleaseLinks(repost)}
              onRestore={() => openRestore(repost)}
            />
          ))}
        </QueueSection>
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
