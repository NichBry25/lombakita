"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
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
  focusFirstInvalidField,
  usePageTransition,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import { repostApiFetch } from "@/components/reposts/repost-api-fetch";
import { RepostCategoriesSection } from "@/components/reposts/repost-categories-section";
import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import {
  RepostLombaSection,
  type RepostPostAsControl,
} from "@/components/reposts/repost-form-fields";
import { withOnlyCabangFollowingTitle } from "@/components/reposts/repost-form-initial-values";
import { jsonRequest, toRefusal, type Refusal } from "@/components/reposts/repost-form-refusal";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  toRepostRequestBody,
  type RepostCabangValues,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import {
  EMPTY_CHECK_NOTES,
  type RepostCheckNotes,
} from "@/components/reposts/repost-reading-check-rows";
import { RepostReadingControl } from "@/components/reposts/repost-reading-control";
import {
  CompetitionImageSection,
  type CompetitionImageItem,
} from "@/components/competitions/competition-image-section";
import {
  HOSTED_POSTER_HEADING,
  HOSTED_POSTER_HELP_TEXT,
} from "@/components/institution/dokumen-lomba-texts";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { REPOST_PUBLIC_NOTICE } from "@/lib/reposts/repost-notice";
import { STAFF_TAKEDOWN_LINKS_HELP } from "@/lib/reposts/repost-source-fields";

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
};

export type RepostFormBack = { href: string; label: string };

const LIST_BACK_LABEL = "Kembali ke daftar repost";
const NOTHING_TO_SAVE_MESSAGE = "Belum ada isian yang bisa disimpan.";
const TITLE_NEEDED_MESSAGE = "Judul wajib diisi.";
const TITLE_NEEDED_TO_SAVE_BODY =
  "Judul wajib diisi untuk menyimpan. Isian di halaman ini akan hilang jika Anda keluar.";

const POST_AS_NONE_LABEL = "Akun saya (nama tidak ditampilkan)";

const SAVE_FALLBACK = "Gagal menyimpan repost. Coba lagi.";
const PUBLISH_FALLBACK = "Gagal menayangkan repost. Coba lagi.";
const TAKEDOWN_FALLBACK = "Gagal menurunkan repost. Coba lagi.";
const DELETE_FALLBACK = "Gagal menghapus draf. Coba lagi.";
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
  topicsNotStated: "topics",
};

const withoutErrorsOfCategoryField = (
  errors: RepostFieldErrors,
  position: number,
  field: string,
): RepostFieldErrors => {
  const base = `categories.${position}.${field}`;
  const kept: RepostFieldErrors = {};
  for (const [key, message] of Object.entries(errors)) {
    const isThisField = key === base || key.startsWith(`${base}.`);
    if (!isThisField) kept[key] = message;
  }
  return kept;
};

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

const requestBodyOf = (values: RepostFormValues) => toRepostRequestBody(values);

// True while the form would send what a form nobody typed in sends. The page fills in the date the
// source was taken on, so that date alone is not something typed.
const isEmptyForm = (values: RepostFormValues): boolean => {
  const untyped = { ...EMPTY_REPOST_FORM_VALUES, sourceTakenOn: values.sourceTakenOn };
  const untypedBody = requestBodyOf(withAtLeastOneCategory(untyped));
  return JSON.stringify(requestBodyOf(values)) === JSON.stringify(untypedBody);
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

const postAsChoicesOf = (options: RepostPostAsOption[]) => [
  { value: "", label: POST_AS_NONE_LABEL },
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
      <p>Repost turun dari halaman publik. {STAFF_TAKEDOWN_LINKS_HELP}</p>
      <FormField>
        <FormLabel htmlFor={TAKEDOWN_REASON_ID} required>
          Alasan
        </FormLabel>
        <FormTextareaWithLimit
          id={TAKEDOWN_REASON_ID}
          value={reason}
          maxLength={TAKEDOWN_REASON_MAX_LENGTH}
          rows={4}
          error={showsError ? "Isi alasan penurunan." : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </form>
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
}: RepostFormProps) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const { runAndNavigate } = usePageTransition();
  const confirmLeavingUnsavedChanges = useConfirmLeavingUnsavedChanges();
  const formRef = useRef<HTMLFormElement>(null);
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
  // The browser's Back can bring a new form back under the address its draft was given. That form
  // holds none of the draft, so the draft's own page is loaded in its place.
  useEffect(() => {
    if (repostIdRef.current !== null) return;
    if (isDraftAddress(window.location.pathname, editHrefBase)) router.refresh();
  }, [editHrefBase, router]);
  const [savedBodyText, setSavedBodyText] = useState(() =>
    JSON.stringify(requestBodyOf(startValues)),
  );
  const hasUnsavedChanges = JSON.stringify(requestBodyOf(values)) !== savedBodyText;
  const [postAsInstitutionId, setPostAsInstitutionId] = useState(poster?.postAsInstitutionId ?? "");
  const [today] = useState(() => formatWibDateStamp(new Date()));
  const [caption, setCaption] = useState("");
  const [errors, setErrors] = useState<RepostFieldErrors>({});
  // What the last Pakai left to check, shown under a field only while it is empty. Never saved.
  const [checkNotes, setCheckNotes] = useState<RepostCheckNotes>(EMPTY_CHECK_NOTES);
  const [formRefusal, setFormRefusal] = useState<Refusal | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  // The title follows the last save that named the repost, so a new form reads as its draft once
  // Simpan stored it under its Judul.
  const [shownHeading, setShownHeading] = useState(heading);
  // An unnamed draft is one a poster image or Isian AI made before the Judul. It is no kept draft
  // (DEC-0351): leaving the form deletes it.
  const [hasSavedName, setHasSavedName] = useState(
    competitionId !== null && initialValues.title.trim() !== "",
  );

  const changeValue = <K extends keyof RepostFormValues>(key: K, value: RepostFormValues[K]) => {
    setValues((previous) => {
      const next = { ...previous, [key]: value };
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
      return remaining;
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
        options: postAsChoicesOf(postAsOptions),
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
      changeValue(key, otherValues[key] as RepostFormValues[typeof key]);
    }
    if (categories) {
      // The only cabang follows the Judul the form holds after this Pakai, not the proposed one.
      const titleAfterPakai = otherValues.title ?? values.title;
      changeCategoryStructure(withOnlyCabangFollowingTitle(categories, titleAfterPakai));
    }
    setCheckNotes(notes);
    addToast({ type: "success", message: "Isian dari postingan dipakai. Periksa lalu simpan." });
  };

  const showRefusal = (refusal: Refusal) => {
    setFormRefusal(refusal);
    setErrors(refusal.fieldErrors);
    requestAnimationFrame(() => focusFirstInvalidField(formRef.current));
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
    const requestBody = requestBodyOf(values);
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
        showRefusal(await toRefusal(response, SAVE_FALLBACK, values.categories.length, "id"));
        return null;
      }
      const payload = (await response.json()) as { repost: { id: string } };
      setSavedBodyText(JSON.stringify(requestBody));
      const savedTitle = requestBody.title.trim();
      if (savedTitle !== "") {
        setShownHeading(savedTitle);
        setHasSavedName(true);
      }
      return payload.repost.id;
    } catch {
      showRefusal({ message: NETWORK_ERROR_MESSAGE, fieldErrors: {}, listingPath: null });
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
      addToast({ type: "info", message: NOTHING_TO_SAVE_MESSAGE });
      return true;
    }
    if (!hasNoTitle) return false;
    showRefusal({
      message: TITLE_NEEDED_MESSAGE,
      fieldErrors: { title: TITLE_NEEDED_MESSAGE },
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
      addToast({ type: "success", message: "Repost tersimpan." });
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
        showRefusal(await toRefusal(response, PUBLISH_FALLBACK, values.categories.length, "id"));
        return false;
      }
    } catch {
      showRefusal({ message: NETWORK_ERROR_MESSAGE, fieldErrors: {}, listingPath: null });
      return false;
    }
    addToast({ type: "success", message: "Repost tayang." });
    router.push(listHref);
    return true;
  };

  const publish = () => {
    void runAndNavigate(publishAfterSave, { message: "Menayangkan repost" });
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
          message: (await toRefusal(response, TAKEDOWN_FALLBACK, undefined, "id")).message,
        };
      }
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
    addToast({ type: "success", message: "Repost diturunkan." });
    router.push(listHref);
    return { ok: true };
  };

  const openStaffTakedown = () => {
    openModal({
      title: "Turunkan repost ini?",
      wide: true,
      formId: TAKEDOWN_FORM_ID,
      body: (
        <TakedownReasonForm
          formId={TAKEDOWN_FORM_ID}
          onSubmit={(reason) => sendTakedown({ reason })}
        />
      ),
      actions: [
        { label: "Batal" },
        { label: "Turunkan repost", variant: "primary", tone: "danger" },
      ],
    });
  };

  const openPosterTakedown = () => {
    openModal({
      title: "Turunkan repost ini?",
      body: "Info lomba ini hilang dari Lombakita dan tidak bisa ditayangkan lagi.",
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Turunkan repost",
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
        return {
          ok: false,
          message: (await toRefusal(response, DELETE_FALLBACK, undefined, "id")).message,
        };
      }
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
    addToast({ type: "success", message: "Draf dihapus." });
    router.push(listHref);
    return { ok: true };
  };

  const openDelete = () => {
    openModal({
      title: "Hapus draf ini?",
      body: "Draf ini dihapus dan tautannya bebas dipakai lagi.",
      alert: true,
      actions: [
        { label: "Batal" },
        { label: "Hapus Draf", variant: "primary", tone: "danger", onClick: sendDelete },
      ],
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save();
  };

  const isPublished = repostStatus === "published";
  const backHref = back?.href ?? listHref;
  const backLabel = back?.label ?? LIST_BACK_LABEL;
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
    addToast({ type: "success", message: "Repost tersimpan sebagai draf." });
    router.push(backHref);
    return true;
  };

  const leave = () => {
    void runAndNavigate(saveThenLeave, { message: "Menyimpan draf" });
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
    const leaveBody = hasNoTitle ? TITLE_NEEDED_TO_SAVE_BODY : undefined;
    confirmLeavingUnsavedChanges(() => {
      if (!isUnnamedDraft) {
        router.push(backHref);
        return;
      }
      void runAndNavigate(deleteUnnamedDraftThenLeave, { message: "Keluar" });
    }, leaveBody);
  };

  return (
    <>
      <PageHeader
        title={shownHeading === "" ? "Repost tanpa judul" : shownHeading}
        titleMark={titleMark}
      />
      <form
        id="repost-form"
        ref={formRef}
        noValidate
        onSubmit={submit}
        className="competition-edit-form"
      >
        <div className="competition-edit-content">
          {formRefusal ? (
            <Feedback tone="error" id="repost-form-refusal">
              {formRefusal.message}
              {formRefusal.listingPath ? (
                <>
                  {" "}
                  <a href={formRefusal.listingPath}>Lihat listing</a>
                </>
              ) : null}
            </Feedback>
          ) : null}
          {isPublished ? (
            <Feedback tone="info">
              Repost ini tayang. Perubahan langsung terlihat di halaman publik.
            </Feedback>
          ) : null}
          {reviewPart}
          <RepostLombaSection
            values={values}
            errors={errors}
            onChange={changeValue}
            checkNotes={checkNotes.lomba}
            caption={caption}
            onCaptionChange={setCaption}
            posterPart={
              <CompetitionImageSection
                competitionId={repostId}
                createCompetitionId={ensureRepostId}
                apiBasePath={apiBasePath}
                heading={HOSTED_POSTER_HEADING}
                helpText={HOSTED_POSTER_HELP_TEXT}
                initialImages={initialImages}
                expectedUserId={expectedUserId}
                embedded
                embeddedHeadingLevel="h4"
              />
            }
            readingControl={
              <RepostReadingControl
                apiBasePath={apiBasePath}
                resolveCompetitionId={ensureRepostId}
                expectedUserId={expectedUserId}
                caption={caption}
                currentValues={values}
                isOrganizerNameLocked={isOrganizerNameLocked}
                areSourceFieldsLocked={areSourceFieldsLocked}
                onUseValues={applyReadingValues}
              />
            }
            postAs={postAsControl}
            isOrganizerNameLocked={isOrganizerNameLocked}
            areSourceFieldsLocked={areSourceFieldsLocked}
          />
          <RepostCategoriesSection
            categories={values.categories}
            errors={errors}
            checkNotes={checkNotes.cabang}
            today={today}
            onStructureChange={changeCategoryStructure}
            onCategoryChange={changeCategory}
            isPublished={isPublished}
          />
        </div>
        {poster !== null ? <Feedback tone="info">{REPOST_PUBLIC_NOTICE}</Feedback> : null}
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
              <Button variant="outline" tone="danger" onClick={openDelete} disabled={isSaving}>
                Hapus Draf
              </Button>
            ) : null}
            {isPublished ? (
              <Button variant="outline" tone="danger" onClick={openTakedown} disabled={isSaving}>
                Turunkan
              </Button>
            ) : null}
            <Button type="submit" variant={isPublished ? "primary" : "outline"} loading={isSaving}>
              Simpan
            </Button>
            {isPublished ? null : (
              <Button variant="primary" onClick={publish} disabled={isSaving}>
                Tayangkan
              </Button>
            )}
          </div>
        </FormActionBar>
      </form>
    </>
  );
}
