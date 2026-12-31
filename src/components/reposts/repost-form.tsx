"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLanguageChangeQuestion } from "@/components/language/language-change-question";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  Button,
  Feedback,
  FormActionBar,
  FormField,
  FormLabel,
  FormTextareaWithLimit,
  IconButton,
  IconButtonLink,
  PageHeader,
  useFocusOnRefusedSubmit,
  usePageTransition,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import { repostApiFetch } from "@/components/reposts/repost-api-fetch";
import { RepostCategoriesSection } from "@/components/reposts/repost-categories-section";
import { withEventDatesAsStage } from "@/components/reposts/repost-event-dates";
import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import {
  RepostLombaSection,
  type RepostPostAsControl,
} from "@/components/reposts/repost-form-fields";
import { withOnlyCabangFollowingTitle } from "@/components/reposts/repost-form-initial-values";
import {
  jsonRequest,
  toRefusal,
  withDraftOnlySentence,
  withStageErrorsAtFormRows,
  type Refusal,
} from "@/components/reposts/repost-form-refusal";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  toRepostRequestBody,
  typedWebsiteOfForm,
  type RepostCabangValues,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import {
  EMPTY_CHECK_NOTES,
  type RepostCheckNotes,
} from "@/components/reposts/repost-reading-check-rows";
import { RepostReadingControl } from "@/components/reposts/repost-reading-control";
import { RepostGuidebooksPart } from "@/components/reposts/repost-guidebooks-part";
import { withRegistrationInstructionsKept } from "@/components/reposts/repost-reading-fill";
import { RepostStagesPart } from "@/components/reposts/repost-stages-part";
import {
  isWebsiteTypedAfter,
  type WebsiteChangedBy,
} from "@/components/reposts/repost-typed-website";
import {
  CompetitionImageSection,
  type CompetitionImageItem,
} from "@/components/competitions/competition-image-section";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
import { LANGUAGE_SWITCH_WORDS } from "@/lib/language/words/language-switch-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { REPOST_REFUSAL_WORDS } from "@/lib/language/words/repost-refusal-words";

export type RepostFormStatus = "new" | "draft" | "published";

export type RepostPostAsOption = { institutionId: string; displayName: string };

// The poster form: who the page was rendered for, the workspaces the poster may post as, the one a
// saved draft is posted as ("" for the poster's own account), and the organiser name a saved
// workspace post is locked to. Staff pass no poster.
export type RepostPoster = {
  expectedUserId: string;
  postAsOptions: RepostPostAsOption[];
  postAsInstitutionId?: string;
  lockedOrganizerName: string | null;
};

type RepostFormProps = {
  // The page title: "Repost baru" on a new form, the repost's title on a saved one.
  heading: string;
  competitionId: string | null;
  status: RepostFormStatus;
  initialValues: RepostFormValues;
  initialImages?: CompetitionImageItem[];
  apiBasePath: string;
  listHref: string;
  editHrefBase: string;
  // Where the back button leads. Absent: the list.
  back?: RepostFormBack;
  poster?: RepostPoster | null;
  areSourceFieldsLocked?: boolean;
  // A Label after the title, such as the mark of a draft the Instagram worker made.
  titleMark?: ReactNode;
  // Shown above the form's first section, such as the worker's notes on its draft.
  reviewPart?: ReactNode;
  // Marks the fields that a person must compare with the post.
  marksOwnCheckFields?: boolean;
  // True for a draft the reader made.
  isReaderMade?: boolean;
};

export type RepostFormBack = { href: string; label: string };

const TAKEDOWN_FORM_ID = "repost-takedown-form";
const TAKEDOWN_REASON_ID = "repost-takedown-reason";
const TAKEDOWN_REASON_MAX_LENGTH = 1000;

// A request key names a cabang field, while the card edits it through one or two form values.
const ERROR_FIELD_OF_CATEGORY_VALUE: Partial<Record<keyof RepostCabangValues, string>> = {
  registrationEndDate: "registrationEnd",
  registrationEndTime: "registrationEnd",
  submissionDate: "submissionDeadline",
  submissionTime: "submissionDeadline",
  audienceNotStated: "audience",
};

// A list's errors stand under its own key and under one key per row and field below it.
const withoutErrorsUnder = (errors: RepostFieldErrors, base: string): RepostFieldErrors => {
  const kept: RepostFieldErrors = {};
  for (const [key, message] of Object.entries(errors)) {
    const isThisField = key === base || key.startsWith(`${base}.`);
    if (!isThisField) kept[key] = message;
  }
  return kept;
};

const withoutErrorsOfCategoryField = (
  errors: RepostFieldErrors,
  position: number,
  field: string,
): RepostFieldErrors => withoutErrorsUnder(errors, `categories.${position}.${field}`);

const withoutError = (
  errors: RepostFieldErrors,
  key: string,
  message: string,
): RepostFieldErrors => (errors[key] === message ? { ...errors, [key]: undefined } : errors);

const withoutCategoryErrors = (errors: RepostFieldErrors): RepostFieldErrors => {
  const kept: RepostFieldErrors = {};
  for (const [key, message] of Object.entries(errors)) {
    if (!key.startsWith("categories.")) kept[key] = message;
  }
  return kept;
};

const withAtLeastOneCategory = (values: RepostFormValues): RepostFormValues =>
  values.categories.length > 0
    ? values
    : { ...values, categories: [emptyRepostCabang(values.title)] };

// True while the form would send what a form nobody typed in sends. The page fills in the date the
// source was taken on, so that date alone is not something typed.
const isEmptyForm = (values: RepostFormValues): boolean => {
  const untyped = { ...EMPTY_REPOST_FORM_VALUES, sourceTakenOn: values.sourceTakenOn };
  const untypedBody = toRepostRequestBody(withAtLeastOneCategory(untyped));
  return JSON.stringify(toRepostRequestBody(values)) === JSON.stringify(untypedBody);
};

const withLockedOrganizerName = (
  values: RepostFormValues,
  poster: RepostPoster | null,
): RepostFormValues => {
  if (poster === null || poster.lockedOrganizerName === null) return values;
  return { ...values, organizerDisplayName: poster.lockedOrganizerName };
};

const DRAFT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isDraftAddress = (pathname: string, editHrefBase: string): boolean => {
  const editPrefix = `${editHrefBase}/`;
  return (
    pathname.startsWith(editPrefix) && DRAFT_ID_PATTERN.test(pathname.slice(editPrefix.length))
  );
};

const postAsChoicesOf = (options: RepostPostAsOption[], ownAccountLabel: string) => [
  { value: "", label: ownAccountLabel },
  ...options.map((option) => ({ value: option.institutionId, label: option.displayName })),
];

function TakedownReasonForm({
  formId,
  onSubmit,
}: {
  formId: string;
  onSubmit: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const words = useWords(REPOST_FORM_WORDS).takedownDialog;
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsError = hasTriedToSubmit && trimmedReason.length === 0;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) return;
    void runModalTask(() => onSubmit(trimmedReason));
  };

  return (
    <form id={formId} noValidate onSubmit={submit} className="stack-md">
      <p>
        {words.offPublicPages} {words.linksHelp}
      </p>
      <FormField>
        <FormLabel htmlFor={TAKEDOWN_REASON_ID} required>
          {words.reasonLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id={TAKEDOWN_REASON_ID}
          value={reason}
          maxLength={TAKEDOWN_REASON_MAX_LENGTH}
          rows={4}
          error={showsError ? words.reasonRequired : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </form>
  );
}

// Drawn twice, once in the bar and once at the end of the form. The stylesheet shows one of the two
// by the width of the screen.
function DeleteDraftButton({
  className,
  onClick,
  disabled,
}: {
  className: string;
  onClick: () => void;
  disabled: boolean;
}) {
  const words = useWords(REPOST_FORM_WORDS);
  return (
    <Button
      className={className}
      variant="outline"
      tone="danger"
      onClick={onClick}
      disabled={disabled}
    >
      {words.form.deleteDraftButton}
    </Button>
  );
}

export function RepostForm({
  heading,
  competitionId,
  status,
  initialValues,
  initialImages = [],
  apiBasePath,
  listHref,
  editHrefBase,
  back,
  poster = null,
  areSourceFieldsLocked = false,
  titleMark,
  reviewPart,
  marksOwnCheckFields = false,
  isReaderMade = false,
}: RepostFormProps) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const { runAndNavigate } = usePageTransition();
  const confirmLeavingUnsavedChanges = useConfirmLeavingUnsavedChanges();
  const language = useLanguage();
  const words = useWords(REPOST_FORM_WORDS);
  const { requestNotSent } = useWords(COMPETITION_REFUSAL_WORDS);
  const posterWords = useWords(COMPETITION_EDITOR_WORDS).poster;
  const { publicNotice } = useWords(COMPETITION_REPOST_WORDS);
  const { pageQuestionTitle } = useWords(LANGUAGE_SWITCH_WORDS);
  const { formRef, requestErrorFocus } = useFocusOnRefusedSubmit();
  const expectedUserId = poster?.expectedUserId ?? null;
  const [startValues] = useState(() =>
    withAtLeastOneCategory(withLockedOrganizerName(initialValues, poster)),
  );
  const [values, setValues] = useState(startValues);
  // A form opened as new has no repost until its first save, image, reading or publish creates the
  // draft. The ref is what a handler reads, because a handler that awaits holds an earlier render.
  const [repostId, setRepostId] = useState(competitionId);
  const repostIdRef = useRef(competitionId);
  const draftCreationRef = useRef<Promise<string | null> | null>(null);
  const [repostStatus, setRepostStatus] = useState(status);
  // A change of the language rebuilds the page at its present address. A form opened without a
  // competition that has made its draft has the draft's address, whose page starts the form
  // again. It asks even when all is saved, because it does not know what the AI Fill panel holds.
  const hasMadeItsOwnDraft = competitionId === null && repostId !== null;
  useLanguageChangeQuestion(
    hasMadeItsOwnDraft
      ? { title: pageQuestionTitle, body: words.form.languageChangeBody, allowsChange: true }
      : null,
  );
  // The browser's Back can bring a new form back under the address its draft was given. That form
  // holds none of the draft, so the draft's own page is loaded in its place.
  useEffect(() => {
    if (repostIdRef.current !== null) return;
    if (isDraftAddress(window.location.pathname, editHrefBase)) router.refresh();
  }, [editHrefBase, router]);
  // What the server holds on who typed the website: as loaded, then as last saved.
  const [websiteStart, setWebsiteStart] = useState(() => typedWebsiteOfForm(startValues));
  const [savedBodyText, setSavedBodyText] = useState(() =>
    JSON.stringify(toRepostRequestBody(startValues)),
  );
  const bodyText = JSON.stringify(toRepostRequestBody(values, websiteStart));
  const hasUnsavedChanges = bodyText !== savedBodyText;
  // Staff are told that a website they typed lets its email owners claim the repost.
  const saysWebsiteClaim =
    poster === null &&
    !isReaderMade &&
    values.organizerWebsiteTyped &&
    values.organizerWebsiteUrl.trim() !== "";
  const [postAsInstitutionId, setPostAsInstitutionId] = useState(poster?.postAsInstitutionId ?? "");
  const [today] = useState(() => formatWibDateStamp(new Date()));
  const [caption, setCaption] = useState("");
  const [errors, setErrors] = useState<RepostFieldErrors>({});
  // What the last Pakai left to check, shown under a field only while it is empty. Never saved.
  const [checkNotes, setCheckNotes] = useState<RepostCheckNotes>(EMPTY_CHECK_NOTES);
  const [formRefusal, setFormRefusal] = useState<Refusal | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // The title follows the last save that named the repost, so a new form reads as its draft once
  // Simpan stored it under its Judul. Until then it is the page's own heading, which follows the
  // language of the page.
  const [savedHeading, setSavedHeading] = useState<string | null>(null);
  const shownHeading = savedHeading ?? heading;
  // An unnamed draft is one a poster image or Isian AI made before the Judul. It is no kept draft
  // (DEC-0351): leaving the form deletes it.
  const [hasSavedName, setHasSavedName] = useState(
    competitionId !== null && initialValues.title.trim() !== "",
  );

  const changeValue = <K extends keyof RepostFormValues>(
    key: K,
    value: RepostFormValues[K],
    changedBy: WebsiteChangedBy = "person",
  ) => {
    if (key === "sourceAccount") {
      const { organizerNeeded } = wordsIn(REPOST_REFUSAL_WORDS, language);
      setErrors((previous) => withoutError(previous, "organizerDisplayName", organizerNeeded));
    }
    setValues((previous) => {
      const next = { ...previous, [key]: value };
      if (key === "organizerWebsiteUrl") {
        const before = typedWebsiteOfForm(previous);
        next.organizerWebsiteTyped = isWebsiteTypedAfter(before, String(value), changedBy);
      }
      const first = next.categories[0];
      if (key === "title" && first && !first.titleEdited) {
        next.categories = [{ ...first, title: String(value) }, ...next.categories.slice(1)];
      }
      return next;
    });
    // A Judul typed into a form whose first cabang follows it also fills Nama cabang, so that
    // name's error goes with the Judul's.
    const first = values.categories[0];
    const fillsCabangName = key === "title" && first !== undefined && !first.titleEdited;
    setErrors((previous) => {
      // A row error names a position, which a changed list may give to another row.
      if (key === "guidebooks" || key === "stages") return withoutErrorsUnder(previous, key);
      const withoutThisField = { ...previous, [key]: undefined };
      if (!fillsCabangName) return withoutThisField;
      return withoutErrorsOfCategoryField(withoutThisField, 0, "title");
    });
  };

  const changeCategory = (position: number, patch: Partial<RepostCabangValues>) => {
    setValues((previous) => ({
      ...previous,
      categories: previous.categories.map((category, at) =>
        at === position ? { ...category, ...patch } : category,
      ),
    }));
    setErrors((previous) => {
      let remaining = previous;
      for (const field of Object.keys(patch) as (keyof RepostCabangValues)[]) {
        const errorField = ERROR_FIELD_OF_CATEGORY_VALUE[field] ?? field;
        remaining = withoutErrorsOfCategoryField(remaining, position, errorField);
      }
      if (!patch.registrationInstructions) return remaining;
      // A text on how to register answers the need of a sign-up link, and no other refusal of
      // that field.
      const { branchSourceNeeded } = wordsIn(REPOST_REFUSAL_WORDS, language);
      const signUpKey = `categories.${position}.registrationUrl`;
      return withoutError(remaining, signUpKey, branchSourceNeeded);
    });
  };

  const postAsOptions = poster?.postAsOptions ?? [];
  // A draft may still change who it is posted as. Once published, it stays.
  const canChoosePostAs = repostStatus !== "published" && postAsOptions.length > 0;
  const isOrganizerNameLocked =
    poster !== null &&
    (canChoosePostAs ? postAsInstitutionId !== "" : poster.lockedOrganizerName !== null);

  const choosePostAs = (institutionId: string) => {
    setPostAsInstitutionId(institutionId);
    const chosen = postAsOptions.find((option) => option.institutionId === institutionId);
    changeValue("organizerDisplayName", chosen?.displayName ?? "");
  };

  const postAsControl: RepostPostAsControl | null = canChoosePostAs
    ? {
        options: postAsChoicesOf(postAsOptions, words.form.postAsOwnAccount),
        value: postAsInstitutionId,
        onChange: choosePostAs,
      }
    : null;

  const changeCategoryStructure = (categories: RepostCabangValues[]) => {
    setValues((previous) => ({ ...previous, categories }));
    setErrors(withoutCategoryErrors);
  };

  const applyReadingValues = (chosen: Partial<RepostFormValues>, notes: RepostCheckNotes) => {
    const { categories, ...otherValues } = chosen;
    for (const key of Object.keys(otherValues) as (keyof typeof otherValues)[]) {
      changeValue(key, otherValues[key] as RepostFormValues[typeof key], "pakai");
    }
    if (categories) {
      // The only cabang follows the Judul the form holds after this Pakai, not the proposed one.
      const titleAfterPakai = otherValues.title ?? values.title;
      const categoriesKept = withRegistrationInstructionsKept(categories, values.categories);
      const following = withOnlyCabangFollowingTitle(categoriesKept, titleAfterPakai);
      const filled = withEventDatesAsStage(following, values.stages);
      changeCategoryStructure(filled.categories);
      if (filled.stages !== values.stages) changeValue("stages", filled.stages);
    }
    setCheckNotes(notes);
    addToast({ type: "success", message: words.form.readingApplied });
  };

  const showRefusal = (refusal: Refusal) => {
    setFormRefusal(refusal);
    setErrors(refusal.fieldErrors);
    requestErrorFocus();
  };

  const clearRefusal = () => {
    setFormRefusal(null);
    setErrors({});
  };

  // Sends the form's values to the repost of this id, or as a new draft when the id is null.
  // Returns the id they are saved under, or null once the refusal is on screen.
  const sendValues = async (savedUnderId: string | null): Promise<string | null> => {
    const isNew = savedUnderId === null;
    const url = isNew ? apiBasePath : `${apiBasePath}/${savedUnderId}`;
    const requestBody = toRepostRequestBody(values, websiteStart);
    const body = canChoosePostAs
      ? {
          ...requestBody,
          postAsInstitutionId: postAsInstitutionId === "" ? null : postAsInstitutionId,
        }
      : requestBody;
    try {
      const response = await repostApiFetch(
        expectedUserId,
        url,
        jsonRequest(isNew ? "POST" : "PATCH", body),
      );
      if (!response.ok) {
        const refusal = await toRefusal(response, words.form.saveFailed, language, {
          cabangCount: values.categories.length,
        });
        showRefusal(withStageErrorsAtFormRows(refusal, values.stages));
        return null;
      }
      const payload = (await response.json()) as { repost: { id: string } };
      const savedStart = typedWebsiteOfForm(values);
      setWebsiteStart(savedStart);
      setSavedBodyText(JSON.stringify(toRepostRequestBody(values, savedStart)));
      const savedTitle = requestBody.title.trim();
      if (savedTitle !== "") {
        setSavedHeading(savedTitle);
        setHasSavedName(true);
      }
      return payload.repost.id;
    } catch {
      showRefusal({ message: requestNotSent, fieldErrors: {}, listingPath: null });
      return null;
    }
  };

  // The address becomes the draft's own, so a reload opens the draft and not a second empty form.
  // It is rewritten in place, because a navigation would drop an upload or a reading in progress.
  const createDraft = async (): Promise<string | null> => {
    clearRefusal();
    const createdId = await sendValues(null);
    if (createdId === null) return null;
    repostIdRef.current = createdId;
    setRepostId(createdId);
    setRepostStatus("draft");
    window.history.replaceState(null, "", `${editHrefBase}/${createdId}`);
    return createdId;
  };

  // One draft per form: an image, a reading and Simpan pressed together share one creation.
  const ensureRepostId = (): Promise<string | null> => {
    if (repostIdRef.current !== null) return Promise.resolve(repostIdRef.current);
    draftCreationRef.current ??= createDraft().finally(() => {
      draftCreationRef.current = null;
    });
    return draftCreationRef.current;
  };

  // A creation already running carries the values of the press that started it, so what the form
  // holds now is sent to the draft once it exists.
  const saveRepost = async (): Promise<string | null> => {
    if (repostIdRef.current !== null) return sendValues(repostIdRef.current);
    const creationInFlight = draftCreationRef.current;
    if (creationInFlight === null) return ensureRepostId();
    const createdId = await creationInFlight;
    return createdId === null ? null : sendValues(createdId);
  };

  const isEmptyNewForm = repostId === null && isEmptyForm(values);
  const hasNoTitle = values.title.trim() === "";
  const isUnnamedDraft = repostId !== null && !hasSavedName;

  // Simpan and Tayangkan keep a draft, and a draft is kept only under its Judul.
  const refusesWithoutTitle = (): boolean => {
    if (isEmptyNewForm) {
      addToast({ type: "info", message: words.form.nothingToSave });
      return true;
    }
    if (!hasNoTitle) return false;
    showRefusal({
      message: words.form.titleNeeded,
      fieldErrors: { title: words.form.titleNeeded },
      listingPath: null,
    });
    return true;
  };

  const save = async () => {
    clearRefusal();
    if (refusesWithoutTitle()) return;
    setIsSaving(true);
    try {
      const savedId = await saveRepost();
      if (savedId === null) return;
      addToast({ type: "success", message: words.form.saved });
    } finally {
      setIsSaving(false);
    }
  };

  const publishAfterSave = async (): Promise<boolean> => {
    clearRefusal();
    if (refusesWithoutTitle()) return false;
    const savedId = await saveRepost();
    if (savedId === null) return false;
    try {
      const response = await repostApiFetch(
        expectedUserId,
        `${apiBasePath}/${savedId}/publish`,
        jsonRequest("POST"),
      );
      if (!response.ok) {
        const { publishFailed } = words.form;
        const cabangCount = values.categories.length;
        const refusal = await toRefusal(response, publishFailed, language, { cabangCount });
        const placed = withStageErrorsAtFormRows(refusal, values.stages);
        showRefusal(withDraftOnlySentence(placed, "publish", language));
        return false;
      }
    } catch {
      showRefusal({ message: requestNotSent, fieldErrors: {}, listingPath: null });
      return false;
    }
    addToast({ type: "success", message: words.form.published });
    router.push(listHref);
    return true;
  };

  const publish = () => {
    void runAndNavigate(publishAfterSave, { message: words.form.publishing });
  };

  const sendTakedown = async (body: { reason?: string }): Promise<ModalOutcome> => {
    try {
      const response = await repostApiFetch(
        expectedUserId,
        `${apiBasePath}/${repostId}/takedown`,
        jsonRequest("POST", body),
      );
      if (!response.ok) {
        return {
          ok: false,
          message: (await toRefusal(response, words.form.takedownFailed, language)).message,
        };
      }
    } catch {
      return { ok: false, message: requestNotSent };
    }
    addToast({ type: "success", message: words.form.takenDown });
    router.push(listHref);
    return { ok: true };
  };

  const openStaffTakedown = () => {
    openModal({
      title: words.takedownDialog.title,
      wide: true,
      formId: TAKEDOWN_FORM_ID,
      body: (
        <TakedownReasonForm
          formId={TAKEDOWN_FORM_ID}
          onSubmit={(reason) => sendTakedown({ reason })}
        />
      ),
      actions: [
        { label: words.takedownDialog.cancel },
        { label: words.takedownDialog.confirm, variant: "primary", tone: "danger" },
      ],
    });
  };

  const openPosterTakedown = () => {
    openModal({
      title: words.takedownDialog.title,
      body: words.takedownDialog.posterBody,
      alert: true,
      actions: [
        { label: words.takedownDialog.cancel },
        {
          label: words.takedownDialog.confirm,
          variant: "primary",
          tone: "danger",
          onClick: () => sendTakedown({}),
        },
      ],
    });
  };

  const openTakedown = poster === null ? openStaffTakedown : openPosterTakedown;

  const sendDelete = async (): Promise<ModalOutcome> => {
    try {
      const response = await repostApiFetch(
        expectedUserId,
        `${apiBasePath}/${repostId}`,
        jsonRequest("DELETE"),
      );
      if (!response.ok) {
        const refusal = await toRefusal(response, words.form.deleteFailed, language);
        return { ok: false, message: withDraftOnlySentence(refusal, "delete", language).message };
      }
    } catch {
      return { ok: false, message: requestNotSent };
    }
    addToast({ type: "success", message: words.form.draftDeleted });
    router.push(listHref);
    return { ok: true };
  };

  const openDelete = () => {
    openModal({
      title: words.deleteDialog.title,
      body: words.deleteDialog.body,
      alert: true,
      actions: [
        { label: words.deleteDialog.cancel },
        {
          label: words.deleteDialog.confirm,
          variant: "primary",
          tone: "danger",
          onClick: sendDelete,
        },
      ],
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save();
  };

  const isPublished = repostStatus === "published";
  const backHref = back?.href ?? listHref;
  const backLabel = back?.label ?? words.page.backToList;
  // Leaving a draft keeps what was typed. A published repost is not saved on the way out, because
  // its changes show on the public page at once, and a form without a Judul keeps no draft. Both
  // ask before the typing is dropped, and an unnamed draft is deleted on the way out.
  const savesOnLeave = !isPublished && hasUnsavedChanges && !isEmptyNewForm && !hasNoTitle;
  const asksBeforeLeaving =
    isUnnamedDraft || (hasUnsavedChanges && !isEmptyNewForm && !savesOnLeave);

  const saveThenLeave = async (): Promise<boolean> => {
    clearRefusal();
    const savedId = await saveRepost();
    if (savedId === null) return false;
    addToast({ type: "success", message: words.form.savedAsDraft });
    router.push(backHref);
    return true;
  };

  const leave = () => {
    void runAndNavigate(saveThenLeave, { message: words.form.savingDraft });
  };

  const deleteUnnamedDraftThenLeave = async (): Promise<boolean> => {
    const draftId = repostIdRef.current;
    if (draftId !== null) {
      try {
        await repostApiFetch(expectedUserId, `${apiBasePath}/${draftId}`, jsonRequest("DELETE"));
      } catch {
        // The retention purge deletes an unnamed draft whose delete did not reach the server.
      }
    }
    router.push(backHref);
    return true;
  };

  const leaveWithoutSaving = () => {
    const leaveBody = hasNoTitle ? words.form.titleNeededToSave : undefined;
    confirmLeavingUnsavedChanges(() => {
      if (!isUnnamedDraft) {
        router.push(backHref);
        return;
      }
      void runAndNavigate(deleteUnnamedDraftThenLeave, { message: words.form.leaving });
    }, leaveBody);
  };

  return (
    <>
      <PageHeader
        title={shownHeading === "" ? words.page.untitledTitle : shownHeading}
        titleMark={titleMark}
      />
      <form
        id="repost-form"
        ref={formRef}
        noValidate
        onSubmit={submit}
        className="competition-edit-form repost-form"
      >
        <div className="competition-edit-content">
          {formRefusal ? (
            <Feedback tone="error" id="repost-form-refusal">
              {formRefusal.message}
              {formRefusal.listingPath ? (
                <>
                  {" "}
                  <a href={addressInLanguage(language, formRefusal.listingPath)}>
                    {words.form.seeListing}
                  </a>
                </>
              ) : null}
            </Feedback>
          ) : null}
          {isPublished ? <Feedback tone="info">{words.form.liveNotice}</Feedback> : null}
          {reviewPart}
          <RepostLombaSection
            values={values}
            errors={errors}
            onChange={changeValue}
            posterPart={
              <CompetitionImageSection
                competitionId={repostId}
                createCompetitionId={ensureRepostId}
                apiBasePath={apiBasePath}
                heading={posterWords.heading}
                helpText={posterWords.help}
                initialImages={initialImages}
                expectedUserId={expectedUserId}
                embedded
                embeddedHeadingLevel="h3"
              />
            }
            guidebooksPart={
              <RepostGuidebooksPart
                guidebooks={values.guidebooks}
                errors={errors}
                uploadRoute={{
                  apiBasePath,
                  expectedUserId,
                  resolveCompetitionId: ensureRepostId,
                }}
                onChange={(guidebooks) => changeValue("guidebooks", guidebooks)}
              />
            }
            headingRowOf={(aboutHeading) => (
              <RepostReadingControl
                heading={aboutHeading}
                apiBasePath={apiBasePath}
                resolveCompetitionId={ensureRepostId}
                expectedUserId={expectedUserId}
                caption={caption}
                onCaptionChange={setCaption}
                currentValues={values}
                isOrganizerNameLocked={isOrganizerNameLocked}
                areSourceFieldsLocked={areSourceFieldsLocked}
                onUseValues={applyReadingValues}
              />
            )}
            postAs={postAsControl}
            isOrganizerNameLocked={isOrganizerNameLocked}
            areSourceFieldsLocked={areSourceFieldsLocked}
            marksOwnCheckFields={marksOwnCheckFields}
            saysWebsiteClaim={saysWebsiteClaim}
          />
          <RepostCategoriesSection
            categories={values.categories}
            errors={errors}
            checkNotes={checkNotes}
            today={today}
            onStructureChange={changeCategoryStructure}
            onCategoryChange={changeCategory}
            isPublished={isPublished}
            lombaTitle={values.title}
            marksOwnCheckFields={marksOwnCheckFields}
          />
          <RepostStagesPart
            stages={values.stages}
            errors={errors}
            onChange={(stages) => changeValue("stages", stages)}
            marksOwnCheckFields={marksOwnCheckFields}
          />
        </div>
        <Feedback tone="info">{publicNotice}</Feedback>
        {repostStatus === "draft" ? (
          <DeleteDraftButton
            className="repost-delete-draft-phone"
            onClick={openDelete}
            disabled={isSaving}
          />
        ) : null}
        <FormActionBar>
          {savesOnLeave || asksBeforeLeaving ? (
            <IconButton
              label={backLabel}
              icon="arrow-left"
              variant="plain"
              size="back"
              disabled={isSaving}
              onClick={savesOnLeave ? leave : leaveWithoutSaving}
            />
          ) : (
            <IconButtonLink
              href={backHref}
              label={backLabel}
              icon="arrow-left"
              variant="plain"
              size="back"
            />
          )}
          <div className="form-action-bar-end">
            {repostStatus === "draft" ? (
              <DeleteDraftButton
                className="repost-delete-draft-desktop"
                onClick={openDelete}
                disabled={isSaving}
              />
            ) : null}
            {isPublished ? (
              <Button variant="outline" tone="danger" onClick={openTakedown} disabled={isSaving}>
                {words.form.takeDownButton}
              </Button>
            ) : null}
            <Button type="submit" variant={isPublished ? "primary" : "outline"} loading={isSaving}>
              {words.form.saveButton}
            </Button>
            {isPublished ? null : (
              <Button variant="primary" onClick={publish} disabled={isSaving}>
                {words.form.publishButton}
              </Button>
            )}
          </div>
        </FormActionBar>
      </form>
    </>
  );
}
