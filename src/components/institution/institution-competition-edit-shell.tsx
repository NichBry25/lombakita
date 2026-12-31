"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BarNote,
  Button,
  ButtonLink,
  CheckboxField,
  EmptyState,
  Feedback,
  FormActionBar,
  FormError,
  FormInput,
  FormInputWithLimit,
  FormInputWithUnit,
  FormLabel,
  FormLabelText,
  FormTextarea,
  Icon,
  IconButton,
  IconButtonLink,
  InfoHint,
  SelectField,
  Skeleton,
  findInvalidFields,
  focusFirstInvalidField,
  usePageTransition,
} from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  CompetitionImageSection,
  type CompetitionImageItem,
} from "@/components/competitions/competition-image-section";
import { CabangSummary, SummaryRowList } from "@/components/institution/cabang-summary";
import type { SummaryRow } from "@/components/institution/cabang-summary-rows";
import { wibDateTimeText } from "@/components/institution/competition-linimasa-editor";
import { CompetitionGuidelinesCard } from "@/components/institution/competition-guidelines-card";
import { HostedReadingPanel } from "@/components/institution/hosted-reading-panel";
import { WithdrawHostCheckButton } from "@/components/institution/withdraw-host-check-button";
import { useModal, useToast } from "@/components/ui/primitives";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import {
  type CompetitionPartSaveResult,
  type PartColleagueChange,
  CompetitionEditorPartsContext,
  CompetitionReadTimeContext,
  CompetitionScheduleContext,
  CompetitionTitleContext,
  describePartLoadFailure,
  orderedPartKeys,
  type CompetitionEditorPart,
  type CompetitionEditorPartBaseKey,
  type CompetitionSchedule,
  type ScheduleMainPoint,
  type CompetitionEditorPartKey,
  type ReaderPartKey,
  type ReportCompetitionEditorPart,
} from "@/components/institution/competition-editor-parts";
import {
  feeConsentBodyOf,
  PaidPublishConsent,
  type GivenFeeConsent,
  type PaidCabang,
  type PaidCabangWave,
} from "@/components/institution/paid-publish-consent";
import {
  COMPETITION_STEP_COUNT,
  CONTACT_SECTION_ID,
  getCompetitionResumeStep,
  getCompetitionStepHref,
  getCompetitionStepsWithMissingFields,
  stepOfMissingField,
  type CompetitionStep,
} from "@/components/institution/competition-steps";
import { CompetitionLoadFailure } from "@/components/institution/competition-load-failure";
import {
  CompetitionEditHeader,
  DraftStepNav,
  DraftStepSubLine,
  EditBarLeaveControl,
  PublishedSectionNav,
  type EditSectionLink,
  type EditStepLink,
} from "@/components/institution/competition-edit-frame";
import { competitionFieldLabelIn } from "@/lib/competitions/fields";
import {
  competitionLocationOptionsIn,
  getCompetitionLocationLabel,
} from "@/lib/competitions/locations";
import {
  getMissingCompetitionPublishFieldKeys,
  getMissingCompetitionPublishFields,
  type RequiredPublishField,
} from "@/lib/competitions/competition-publish-required-fields";
import {
  validateCompetitionTimeline,
  type CompetitionTimelineError,
  type CompetitionTimelineField,
} from "@/lib/competitions/competition-timeline";
import {
  formatContactPhone,
  type CompetitionContactView,
} from "@/lib/competitions/competition-contacts";
import { hasImplausibleTypedYear } from "@/lib/competitions/plausible-year";
import { toDateTimeLocalValue } from "@/lib/dates/date-time-local";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";
import { separatorBefore } from "@/lib/text/indonesian-list";
import {
  describePublishControl,
  getPublishBlockerReason,
  readConsentCarried,
  resolvePublishReasonHref,
  resolvePublishRefusalToastText,
  type PublishBlockerReason,
  type PublishReasonLinkKind,
} from "@/components/institution/competition-publish-messages";
import { useDraftAutosave, type AutosaveOutcome, type AutosaveState } from "./use-draft-autosave";
import {
  changedPartNameOf,
  readColleagueChange,
  type ColleagueChange,
} from "@/components/institution/competition-colleague-change";
import { useColleagueQuestions } from "@/components/institution/use-colleague-questions";
import type { CompetitionPart } from "@/server/db/schema";
import type { CompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import {
  getCompetitionHeaderPillTone,
  getCompetitionStatusLabel,
} from "@/lib/competitions/status-labels";
import {
  classifyCompetitionEdit,
  isPhysicalLocation,
  type ClassifiableCompetition,
  type EditClassificationSnapshot,
} from "@/server/competitions/edit-classification";
import { isPublishLockedField, type PublishLockedField } from "@/lib/competitions/publish-locks";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
import { PUBLISH_WORDS } from "@/lib/language/words/publish-words";
import { SERVICE_FEE_WORDS } from "@/lib/language/words/service-fee-words";
import { SYSTEM_PAGE_WORDS } from "@/lib/language/words/system-page-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import type { CompetitionLocation } from "@/server/db/schema";

type CompetitionStatus = "draft" | "published";
type CompetitionMode = "individual" | "team" | "both";

type Competition = {
  id: string;
  institutionId: string;
  slug: string;
  title: string;
  description: string;
  status: CompetitionStatus;
  mode: CompetitionMode | null;
  location: CompetitionLocation | null;
  locationCity?: string | null;
  guidebookUrl?: string | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationStartAt: string | null;
  registrationEndAt: string | null;
  eventStartAt: string | null;
  eventEndAt: string | null;
  resultAnnouncementAt: string | null;
  minimumParticipantEntries: number | null;
  allowCancellation: boolean;
  cancellationCutoffDays: number | null;
  cancelledAt?: string | null;
  frozenAt?: string | null;
  dateCheckRequiredAt?: string | null;
};

type PublishValidationFailure = {
  field: string;
  code: "missing" | "out_of_order" | "not_in_future";
  message: string;
};

type FormSnapshot = {
  title: string;
  slug: string;
  description: string;
  guidebookUrl: string;
  location: string;
  locationCity: string;
  regStart: string;
  evtStart: string;
  evtEnd: string;
  allowCancellation: boolean;
  cutoffDays: string;
};

// The cabang of a draft as stored, read for the step 5 summary and the fee consent.
export type StoredCabang = Omit<HostedCategoryResponse, "feeWaves"> & {
  feeWaves: PaidCabangWave[];
};

// The stored cabang as read, with the time the list was last edited.
type StoredCabangRead = { editedAt: string | null; cabang: StoredCabang[] };

// When each part the reader panel saves was last edited, as of the read the page shows. A part the
// page has not read has no entry.
type PageReadTimes = Partial<Record<ReaderPartKey, string | null>>;

type RefusedPartSave = Extract<CompetitionPartSaveResult, { ok: false }>;

// "asked": a colleague changed what was to be saved, and the author is asked about it.
type StepSaveOutcome = "saved" | "failed" | "asked";

type MainFieldsSaveOutcome =
  | { status: "saved"; sentSnapshot: FormSnapshot }
  | { status: "failed" }
  | { status: "asked" };

type MainFieldsSendOutcome =
  | { ok: true }
  | { ok: false; colleagueChange: ColleagueChange }
  | { ok: false; showRefusal: () => void };

type CompetitionRead = {
  // When the main fields were last edited, read before the competition itself.
  editedAt: string | null;
  competition: Competition;
  publishReadiness?: CompetitionPublishReadiness;
  // When anything of the competition was last changed, read before its content.
  lastEditedAt?: string | null;
};

// A refused value of these two fields says what is wrong with it. Any other refused value gets the
// shared sentence of its code.
const invalidValueCopyByFieldIn = (language: AppLanguage): Partial<Record<string, string>> => {
  const words = wordsIn(COMPETITION_EDITOR_WORDS, language);
  return {
    locationCity: words.cityTooLong,
    guidebookUrl: words.guidebookLinkScheme,
  };
};

const invalidValueCopyOf = (fields: string[] | undefined, language: AppLanguage): string | null => {
  const copyByField = invalidValueCopyByFieldIn(language);
  const field = fields?.find((name) => copyByField[name] !== undefined);
  return field === undefined ? null : (copyByField[field] ?? null);
};

const extractError = async (
  response: Response,
): Promise<{
  code?: string;
  failures?: PublishValidationFailure[];
  blockedFields?: string[];
  pendingCompetitionTitle?: string;
  changedParts?: CompetitionPart[];
}> => {
  try {
    const payload = (await response.json()) as {
      error?: {
        code?: string;
        details?: {
          failures?: PublishValidationFailure[];
          blockedFields?: string[];
          fields?: string[];
          pendingCompetitionTitle?: string;
          changedParts?: CompetitionPart[];
        };
      };
    };
    return {
      code: payload.error?.code,
      failures: payload.error?.details?.failures,
      // The competition service names the locked fields in `fields`.
      blockedFields: payload.error?.details?.blockedFields ?? payload.error?.details?.fields,
      pendingCompetitionTitle: payload.error?.details?.pendingCompetitionTitle,
      changedParts: payload.error?.details?.changedParts,
    };
  } catch {
    return {};
  }
};

const cutoffOrNull = (value: string): number | null => {
  if (value.trim() === "") return null;
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
};

const fromDateTimeInput = (value: string): string | null => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const formSnapshotOf = (competition: Competition): FormSnapshot => ({
  title: competition.title,
  slug: competition.slug,
  description: competition.description ?? "",
  guidebookUrl: competition.guidebookUrl ?? "",
  location: competition.location ?? "",
  locationCity: competition.locationCity ?? "",
  regStart: toDateTimeLocalValue(competition.registrationStartAt),
  evtStart: toDateTimeLocalValue(competition.eventStartAt),
  evtEnd: toDateTimeLocalValue(competition.eventEndAt),
  allowCancellation: competition.allowCancellation ?? false,
  cutoffDays: competition.cancellationCutoffDays?.toString() ?? "",
});

// A field that no longer holds what was sent was typed since, and keeps what was typed.
const withStoredWhereUntouched = (
  shown: FormSnapshot,
  sent: FormSnapshot,
  stored: FormSnapshot,
): FormSnapshot => {
  const fields = Object.keys(stored) as (keyof FormSnapshot)[];
  const entries = fields.map((field) => [
    field,
    shown[field] === sent[field] ? stored[field] : shown[field],
  ]);
  return Object.fromEntries(entries) as FormSnapshot;
};

// A date with an impossible year is judged for its year alone, never for its order.
const orderedValueOf = (value: string): string => (hasImplausibleTypedYear(value) ? "" : value);

const getTimelineFieldError = (
  errors: CompetitionTimelineError[],
  field: CompetitionTimelineField,
): string | null => errors.find((error) => error.field === field)?.message ?? null;

// The card each missing field sits in, for the step 5 notice's links.
const MISSING_FIELD_SECTION_IDS: Record<RequiredPublishField, string> = {
  title: "informasi-utama",
  location: "lokasi",
  registrationStartAt: "tahapan",
  eventStartAt: "tahapan",
  eventEndAt: "tahapan",
};

/** "Lengkapi Lokasi, Acara mulai, dan Acara berakhir." with each field a link to its card. */
const MissingFieldsLine = ({
  fields,
  hrefOf,
}: {
  fields: RequiredPublishField[];
  hrefOf: (field: RequiredPublishField) => string;
}) => {
  const language = useLanguage();
  const { completeLead } = useWords(COMPETITION_EDITOR_WORDS);
  return (
    <>
      {completeLead}
      {fields.map((field, index) => (
        <Fragment key={field}>
          {separatorBefore(index, fields.length, language)}
          <Link href={hrefOf(field)}>{competitionFieldLabelIn(field, language)}</Link>
        </Fragment>
      ))}
      .
    </>
  );
};

type PublishReason = {
  key: string;
  text: string;
  link: PublishBlockerReason["link"];
};

const snapshotEquals = (a: FormSnapshot, b: FormSnapshot): boolean =>
  a.title === b.title &&
  a.slug === b.slug &&
  a.description === b.description &&
  a.guidebookUrl === b.guidebookUrl &&
  a.location === b.location &&
  a.locationCity === b.locationCity &&
  a.regStart === b.regStart &&
  a.evtStart === b.evtStart &&
  a.evtEnd === b.evtEnd &&
  a.allowCancellation === b.allowCancellation &&
  a.cutoffDays === b.cutoffDays;

const dateFromInput = (value: string): Date | null => {
  const iso = fromDateTimeInput(value);
  return iso === null ? null : new Date(iso);
};

// The editor sees neither registrations nor money. The classifier's publish locks read neither,
// and a later close while a transfer awaits verification is refused by the server alone. It does
// know whether the competition waits for the date check, which decides if the close may move.
const buildSnapshotSeenByTheEditor = (
  dateCheckRequiredAt: Date | null,
): EditClassificationSnapshot => ({
  nonCancelledCount: 0,
  hasActiveIndividual: false,
  hasActiveTeam: false,
  activeTeamSizes: [],
  hasActiveFree: false,
  hasTransferAwaitingReview: false,
  dateCheckRequiredAt,
});

const toLocationOrNull = (value: string): CompetitionLocation | null =>
  value === "" ? null : (value as CompetitionLocation);

// The city the server would keep: none for an online or unset location, and none for a blank one.
const cityOrNullOf = (location: string, city: string): string | null => {
  if (!isPhysicalLocation(toLocationOrNull(location))) return null;
  const trimmed = city.trim();
  return trimmed === "" ? null : trimmed;
};

// The form's values in the shape saveMainFields sends them. The price belongs to the fee part and
// the close, result date, mode, team sizes and minimum to the cabang, so both sides of a comparison
// carry none of them and they never read as changed here.
const toClassifiableForm = (values: FormSnapshot): ClassifiableCompetition => ({
  title: values.title,
  slug: values.slug,
  description: values.description,
  mode: null,
  location: toLocationOrNull(values.location),
  locationCity: cityOrNullOf(values.location, values.locationCity),
  minTeamSize: null,
  maxTeamSize: null,
  registrationStartAt: dateFromInput(values.regStart),
  registrationEndAt: null,
  eventStartAt: dateFromInput(values.evtStart),
  eventEndAt: dateFromInput(values.evtEnd),
  resultAnnouncementAt: null,
  allowCancellation: values.allowCancellation,
  cancellationCutoffDays: values.allowCancellation ? cutoffOrNull(values.cutoffDays) : null,
  feeAmount: null,
  feeCurrency: null,
  paymentWindowDays: 0,
});

// The fields of a published competition's main form that the server would refuse, judged by the
// server's own classifier against the values last loaded.
const findBrokenPublishLocks = (
  saved: FormSnapshot,
  current: FormSnapshot,
  dateCheckRequiredAt: Date | null,
): PublishLockedField[] => {
  const classification = classifyCompetitionEdit(
    toClassifiableForm(saved),
    toClassifiableForm(current),
    buildSnapshotSeenByTheEditor(dateCheckRequiredAt),
  );
  return classification.blocked.filter(isPublishLockedField);
};

// The ids of the lines that describe a field, or no attribute when there are none.
const describedByIds = (...ids: Array<string | null>): string | undefined => {
  const present = ids.filter((id): id is string => id !== null);
  return present.length > 0 ? present.join(" ") : undefined;
};

type PublishLockProps = {
  id: string;
  field: PublishLockedField;
  brokenLocks: PublishLockedField[];
  reason?: string;
};

// The reason a field is locked or moves one way only after publishing, in the ⓘ beside its label.
// While the value on screen is one the server would refuse, the reason is the field's error
// instead, under the field.
const PublishLockHint = ({ id, field, brokenLocks, reason }: PublishLockProps) => {
  const { lockedField } = useWords(PUBLISH_LOCK_WORDS);
  return brokenLocks.includes(field) ? null : (
    <InfoHint id={id} text={reason ?? lockedField[field]} />
  );
};

// The lock reason as the field's error, keyed so the new alert is announced. Nothing while the
// value keeps to the lock.
const PublishLockError = ({ id, field, brokenLocks, reason }: PublishLockProps) => {
  const { lockedField } = useWords(PUBLISH_LOCK_WORDS);
  return brokenLocks.includes(field) ? (
    <FormError key="error" id={id}>
      {reason ?? lockedField[field]}
    </FormError>
  ) : null;
};

// A cabang the shell could not read leaves the last answer in place, so a failed read never hides
// a paid cabang the viewer already saw.
const readStoredCabang = async (competitionId: string): Promise<StoredCabangRead | null> => {
  try {
    const response = await fetch(
      `/api/v1/competitions/${encodeURIComponent(competitionId)}/categories`,
      { cache: "no-store", credentials: "include" },
    );
    if (!response.ok) return null;
    const answer = (await response.json()) as {
      editedAt: string | null;
      categories: HostedCategoryResponse[];
    };
    const cabangList = answer.categories.map((cabang) => ({
      ...cabang,
      feeWaves: cabang.feeWaves.map((wave, position) => ({
        position,
        amount: wave.amount,
        endDate: wave.endsOn,
      })),
    }));
    return { editedAt: answer.editedAt, cabang: cabangList };
  } catch {
    return null;
  }
};

// The load that filled the page.
type ShownLoad = { number: number; lastEditedAt: string | null };
// A read of the cabang or of the contacts: the load shown when it began, and whether it failed.
type FollowingRead = { loadNumber: number | null; failed: boolean };
type SummaryReads = "running" | "failed" | "shown";

// Whether step 5 shows what the newest load and the reads that follow it answered.
const summaryReadsOf = (
  shownLoad: ShownLoad | null,
  loadHasFailed: boolean,
  followingReads: ReadonlyArray<FollowingRead | null>,
): SummaryReads => {
  if (loadHasFailed) return "failed";
  if (shownLoad === null) return "running";
  const readsOfThisLoad = followingReads.filter((read) => read?.loadNumber === shownLoad.number);
  if (readsOfThisLoad.some((read) => read?.failed)) return "failed";
  return readsOfThisLoad.length === followingReads.length ? "shown" : "running";
};

const READ_FAILURE_ID = "publish-reads-failure";

// What stands above the summary of step 5 while nothing can be published from it.
function SummaryReadNotice({
  reads,
  onLoadAgain,
}: {
  reads: SummaryReads;
  onLoadAgain: () => void;
}) {
  const { summary } = useWords(COMPETITION_EDITOR_WORDS);
  const { retryButton } = useWords(SYSTEM_PAGE_WORDS).unexpectedError;
  if (reads === "shown") return null;
  if (reads === "running") {
    return (
      <p className="muted-copy" role="status">
        {summary.readsRunning}
      </p>
    );
  }
  return (
    <Feedback
      tone="error"
      className="publish-reasons-notice"
      action={
        <Button
          type="button"
          variant="outline"
          aria-describedby={READ_FAILURE_ID}
          onClick={onLoadAgain}
        >
          {retryButton}
        </Button>
      }
    >
      <p id={READ_FAILURE_ID}>{summary.readsFailed}</p>
    </Feedback>
  );
}

// The steps whose fields can be edited: the sections of a published competition.
const COMPETITION_IMAGE_API_BASE_PATH = "/api/v1/competitions";

const SECTION_STEPS = [1, 2, 3, 4] as const;
type SectionStep = (typeof SECTION_STEPS)[number];

const CONTACT_MISSING_BLOCKER = "competition_organizer_contact_missing";
const contactSummaryOf = (contact: CompetitionContactView): string =>
  `${contact.name} (${contact.roleLabel}) ${formatContactPhone(contact.phone)}`;

// The contact row of step 5's summary. The saved contacts are read after the page shows, so until
// they arrive the row shows only for a draft the server already says has none.
const getContactSummaryRows = (
  savedContacts: CompetitionContactView[] | null,
  contactIsMissing: boolean,
  language: AppLanguage,
): SummaryRow[] => {
  const term = wordsIn(COMPETITION_EDITOR_WORDS, language).summary.contacts;
  if (savedContacts === null) return contactIsMissing ? [{ term, value: "" }] : [];
  return [{ term, value: savedContacts.map(contactSummaryOf).join(", ") }];
};

// Resolves to the saved contacts of a competition, or to null when they cannot be read.
const readSavedContacts = async (
  competitionId: string,
): Promise<CompetitionContactView[] | null> => {
  try {
    const response = await fetch(
      `/api/v1/competitions/${encodeURIComponent(competitionId)}/contacts`,
      { cache: "no-store", credentials: "include" },
    );
    if (!response.ok) return null;
    const loaded = (await response.json()) as { contacts: CompetitionContactView[] };
    return loaded.contacts;
  } catch {
    return null;
  }
};

// The summary rows a draft cannot be published without. An empty one is marked in orange.
const requiredSummaryTermsIn = (language: AppLanguage): ReadonlySet<string> => {
  const fields = wordsIn(COMPETITION_FIELD_WORDS, language).competition;
  const { summary } = wordsIn(COMPETITION_EDITOR_WORDS, language);
  return new Set([
    fields.title,
    summary.contacts,
    fields.location,
    fields.locationCity,
    fields.registrationStartAt,
    fields.eventStartAt,
    fields.eventEndAt,
    fields.cancellationCutoffDays,
  ]);
};

// Step 5 gives a date of the form in WIB, as the public page does, while the form holds a clock time
// in the browser's zone. A value that names no moment, such as one with a mistyped year, is printed
// as it stands.
const formDateText = (value: string, language: AppLanguage): string => {
  if (value === "") return "";
  const moment = new Date(value).getTime();
  if (Number.isNaN(moment)) return value.replace("T", " ");
  return `${wibDateTimeText(moment, language)} WIB`;
};

const getBasicInfoRows = (values: FormSnapshot, language: AppLanguage): SummaryRow[] => {
  const fields = wordsIn(COMPETITION_FIELD_WORDS, language).competition;
  const { summary } = wordsIn(COMPETITION_EDITOR_WORDS, language);
  return [
    { term: fields.title, value: values.title },
    { term: fields.description, value: values.description.trim(), isLongText: true },
    { term: fields.slug, value: values.slug },
    { term: summary.guidebook, value: values.guidebookUrl.trim() },
  ];
};

const getParticipantRows = (
  values: FormSnapshot,
  cabangTitles: readonly string[],
  language: AppLanguage,
): SummaryRow[] => {
  const fields = wordsIn(COMPETITION_FIELD_WORDS, language).competition;
  const { summary } = wordsIn(COMPETITION_EDITOR_WORDS, language);
  const rows: SummaryRow[] = [];
  if (cabangTitles.length !== 1) {
    rows.push({ term: summary.cabang, value: cabangTitles.join(", ") });
  }
  const locationLabel = getCompetitionLocationLabel(values.location, language);
  rows.push({ term: fields.location, value: locationLabel });
  if (isPhysicalLocation(toLocationOrNull(values.location))) {
    rows.push({ term: fields.locationCity, value: values.locationCity.trim() });
  }
  return rows;
};

const getScheduleRows = (values: FormSnapshot, language: AppLanguage): SummaryRow[] => {
  const fields = wordsIn(COMPETITION_FIELD_WORDS, language).competition;
  return [
    { term: fields.registrationStartAt, value: formDateText(values.regStart, language) },
    { term: fields.eventStartAt, value: formDateText(values.evtStart, language) },
    { term: fields.eventEndAt, value: formDateText(values.evtEnd, language) },
  ];
};

const getCancellationRows = (values: FormSnapshot, language: AppLanguage): SummaryRow[] => {
  const fields = wordsIn(COMPETITION_FIELD_WORDS, language).competition;
  const { summary } = wordsIn(COMPETITION_EDITOR_WORDS, language);
  if (!values.allowCancellation) {
    return [{ term: fields.allowCancellation, value: summary.notAllowed }];
  }
  const cutoff = values.cutoffDays.trim() === "" ? "" : summary.cutoffValue(values.cutoffDays);
  return [
    { term: fields.allowCancellation, value: summary.allowed },
    { term: fields.cancellationCutoffDays, value: cutoff },
  ];
};

const SUMMARY_ROWS_BY_STEP: Record<
  SectionStep,
  (values: FormSnapshot, cabangTitles: readonly string[], language: AppLanguage) => SummaryRow[]
> = {
  1: (values, _cabangTitles, language) => getBasicInfoRows(values, language),
  2: getParticipantRows,
  3: (values, _cabangTitles, language) => getScheduleRows(values, language),
  4: (values, _cabangTitles, language) => getCancellationRows(values, language),
};

const StepSummarySection = ({
  step,
  rows,
  editHref,
  children,
}: {
  step: SectionStep;
  rows: SummaryRow[];
  editHref: string;
  children?: ReactNode;
}) => {
  const language = useLanguage();
  const { stepTitles, summary } = useWords(COMPETITION_EDITOR_WORDS);
  const requiredTerms = requiredSummaryTermsIn(language);
  const markedRows = rows.map((row) => ({ ...row, isRequired: requiredTerms.has(row.term) }));
  return (
    <section className="content-section" aria-labelledby={`summary-heading-${step}`}>
      <div className="section-heading">
        <h2 id={`summary-heading-${step}`}>{stepTitles[step]}</h2>
        <IconButtonLink
          href={editHref}
          icon="edit"
          label={summary.editStepName(stepTitles[step])}
          variant="outline"
        />
      </div>
      <SummaryRowList rows={markedRows} />
      {children}
    </section>
  );
};

// What becomes public and is not shown on the last step, each with a link to where it is edited.
const OtherPublishedParts = ({
  institutionSlug,
  competitionSlug,
}: {
  institutionSlug: string;
  competitionSlug: string;
}) => {
  const { partLabels, poster, sections, summary } = useWords(COMPETITION_EDITOR_WORDS);
  const parts: Array<{ label: string; step: SectionStep; sectionId: string }> = [
    { label: poster.heading, step: 1, sectionId: "dokumen-kompetisi" },
    { label: partLabels.prizes, step: 2, sectionId: "cabang-lomba" },
    { label: sections.eligibility, step: 2, sectionId: "kelayakan" },
    { label: sections.participantDocuments, step: 2, sectionId: "dokumen-peserta" },
    { label: sections.timeline, step: 3, sectionId: "tahapan" },
    { label: sections.fee, step: 4, sectionId: "biaya-pendaftaran" },
  ];
  return (
    <section className="content-section" aria-labelledby="summary-heading-other-parts">
      <div className="stack-xs">
        <h2 id="summary-heading-other-parts">{summary.otherPartsHeading}</h2>
        <p className="muted-copy">{summary.otherPartsLead}</p>
      </div>
      <ul className="other-parts-links">
        {parts.map(({ label, step, sectionId }) => (
          <li key={sectionId + label}>
            <ButtonLink
              variant="link"
              href={`${getCompetitionStepHref(institutionSlug, competitionSlug, step)}#${sectionId}`}
            >
              {label}
            </ButtonLink>
          </li>
        ))}
      </ul>
    </section>
  );
};

// The editors resolve the refusal code to this sentence, some in the language of the page and some
// in Indonesian, so either side marks it.
const isHostCheckLockSentence = (errorMessage: string): boolean =>
  [COMPETITION_EDITOR_WORDS.id, COMPETITION_EDITOR_WORDS.en].some(
    (words) => words.hostCheckLocked.body === errorMessage,
  );

export const InstitutionCompetitionEditShell = ({
  institutionSlug,
  competitionId,
  expectedUserId,
  initialPublishReadiness,
  initialImages,
  readerStartsOpen = false,
  step,
  stepChildren,
  contactEditor,
  primaryTopic = null,
  children,
}: {
  institutionSlug: string;
  competitionId: string;
  // Rule 16: the rendered-for user id, sent as `X-Expected-User-Id` on every mutation from here.
  expectedUserId: string;
  initialPublishReadiness: CompetitionPublishReadiness;
  // The posters the competition already holds. Absent: the editor shows no poster section.
  initialImages?: CompetitionImageItem[];
  // Opens the reader panel on step 1, as after the create screen's reader button.
  readerStartsOpen?: boolean;
  // Additional authoring surfaces (e.g. the cabang editor) rendered inside the page shell so the
  // page keeps a single <main>. Each reports its unsaved state and its save to the shell, which
  // saves them with the step.
  children?: ReactNode;
  // Absent: the whole editor on one page. Null: the URL named no valid step, so a draft is sent to
  // the step it should resume at, a published competition to section 1. Other statuses ignore it.
  step?: CompetitionStep | null;
  // The same sub-editors grouped by the step that shows them, rendered in place of `children` in
  // step mode so the page does not need to know the competition's status.
  stepChildren?: Partial<Record<1 | 2 | 3 | 4, ReactNode>>;
  // The contact part. The shell places it on a draft's step 5, where Terbitkan saves it before
  // publishing, and in section 1 of a published competition, where Simpan saves it.
  contactEditor?: ReactNode;
  // The first topic of the first cabang, which colours the tile before the title.
  primaryTopic?: string | null;
}) => {
  const router = useRouter();
  const { openModal } = useModal();
  const confirmLeavingUnsavedChanges = useConfirmLeavingUnsavedChanges();
  const { addToast } = useToast();
  const { begin, end, runAndNavigate } = usePageTransition();
  const language = useLanguage();
  const words = useWords(COMPETITION_EDITOR_WORDS);
  const fieldWords = useWords(COMPETITION_FIELD_WORDS).competition;
  const lockWords = useWords(PUBLISH_LOCK_WORDS);
  const publishWords = useWords(PUBLISH_WORDS);
  const consentRequiredReason = useWords(SERVICE_FEE_WORDS).publish.consentRequired;
  const uiWords = useWords(UI_WORDS);
  const { retryButton } = useWords(SYSTEM_PAGE_WORDS).unexpectedError;
  const sectionLoadingLine = useWords(COMPETITION_SECTION_WORDS).loading;
  // The reads of the competition take their sentences from here and not from their dependencies,
  // so a change of language reads nothing again and keeps what is typed.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });

  const [competition, setCompetition] = useState<Competition | null>(null);
  // Seeded from the page's server answer, then refreshed by every `load()`. `load()` runs after a
  // successful save, so a save that clears a blocker clears the reason with it — no reload.
  const [publishReadiness, setPublishReadiness] =
    useState<CompetitionPublishReadiness>(initialPublishReadiness);
  // Whether the readiness above came from a live read. A refetch that FAILS leaves the answer
  // UNKNOWN rather than stale: the server is still the authority, and pressing Terbitkan still
  // sends the attempt, whose refusal arrives as Indonesian text via `competition-publish-messages`.
  // Holding the last known value would disable the control on a reason nobody was shown.
  const [readinessIsKnown, setReadinessIsKnown] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  // True when the server answered the last load that this account has no such competition to read.
  const [competitionIsRefused, setCompetitionIsRefused] = useState(false);
  // Set by the press on the page of a failed first load, which stays on screen while that load runs.
  const [hasPressedTryAgain, setHasPressedTryAgain] = useState(false);
  // What the server answered the newest failed load with, which the page of a failed first load puts
  // into words. None after a load that threw.
  const [loadFailureCode, setLoadFailureCode] = useState<string>();
  const hasShownAddressedCard = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Publish shares the submit lock with Save but needs its own flag so the spinner lands on the
  // button that was actually pressed.
  const [isPublishing, setIsPublishing] = useState(false);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [guidebookUrl, setGuidebookUrl] = useState("");
  const [competitionLocation, setCompetitionLocation] = useState<string>("");
  const [locationCity, setLocationCity] = useState("");
  const [regStart, setRegStart] = useState("");
  const [evtStart, setEvtStart] = useState("");
  const [evtEnd, setEvtEnd] = useState("");
  const [allowCancellation, setAllowCancellation] = useState(false);
  const [cutoffDays, setCutoffDays] = useState("");

  // The cabang of a draft as stored, for the step 5 summary and the fee consent. They are written
  // by the cabang part, so they are not a field of the form snapshot.
  const [storedCabang, setStoredCabang] = useState<StoredCabang[]>([]);
  // Counts the competition reads that landed, so each one is followed by a read of the cabang.
  const [competitionReadCount, setCompetitionReadCount] = useState(0);
  // Each load() takes the next number. An answer for an older number is dropped.
  const loadNumberRef = useRef(0);
  const [shownLoad, setShownLoad] = useState<ShownLoad | null>(null);
  const [loadHasFailed, setLoadHasFailed] = useState(false);
  const [cabangRead, setCabangRead] = useState<FollowingRead | null>(null);
  const [contactsRead, setContactsRead] = useState<FollowingRead | null>(null);
  const [summaryArrivals, setSummaryArrivals] = useState(0);
  // Read by a following read when it begins, to note the load it follows.
  const shownLoadNumberRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    shownLoadNumberRef.current = shownLoad?.number ?? null;
  });
  const [feeConsent, setFeeConsent] = useState<GivenFeeConsent | null>(null);
  const feeConsentGiven = feeConsent !== null;
  // Counts the reader saves, so the cabang and contact parts mount again and read what it wrote.
  const [readerSaveCount, setReaderSaveCount] = useState(0);

  // Track the last-saved snapshot as state (not a ref) so comparisons are safe during render.
  const [savedSnapshot, setSavedSnapshot] = useState<FormSnapshot | null>(null);

  const currentSnapshot = (): FormSnapshot => ({
    title,
    slug,
    description,
    guidebookUrl,
    location: competitionLocation,
    locationCity,
    regStart,
    evtStart,
    evtEnd,
    allowCancellation,
    cutoffDays,
  });

  const restoreFormValues = useCallback((snapshot: FormSnapshot) => {
    setTitle(snapshot.title);
    setSlug(snapshot.slug);
    setDescription(snapshot.description);
    setGuidebookUrl(snapshot.guidebookUrl);
    setCompetitionLocation(snapshot.location);
    setLocationCity(snapshot.locationCity);
    setRegStart(snapshot.regStart);
    setEvtStart(snapshot.evtStart);
    setEvtEnd(snapshot.evtEnd);
    setAllowCancellation(snapshot.allowCancellation);
    setCutoffDays(snapshot.cutoffDays);
  }, []);

  const isDraftOrPublished = competition?.status === "draft" || competition?.status === "published";
  // The step a draft shows or the section a published competition shows; null for the single page.
  const activeStep = isDraftOrPublished && typeof step === "number" ? step : null;
  // Which of "Lanjut" and "Simpan dan keluar" is running, so the spinner lands on the pressed one.
  const [pendingStepAction, setPendingStepAction] = useState<"next" | "exit" | null>(null);
  const isPressRunning = isSubmitting || pendingStepAction !== null;
  const questions = useColleagueQuestions(isPressRunning);
  const { forgetQuestions } = questions;
  // When the main fields were last edited, as of the read that filled them.
  const [mainEditedAt, setMainEditedAt] = useState<string | null>(null);
  // A read of the main fields in place, which shows no skeleton.
  const [mainRead, setMainRead] = useState<"idle" | "reading" | "failed">("idle");
  // What was sent by the author's own save while the read after it has not succeeded. Until it
  // does, the other main fields may hold less than what is stored, so they take no typing.
  const [unreadSave, setUnreadSave] = useState<FormSnapshot | null>(null);
  const mainFieldsAreClosed = mainRead === "reading" || unreadSave !== null;
  const showsMainReadFailure =
    mainRead !== "reading" && (mainRead === "failed" || unreadSave !== null);
  // Main fields whose save got no answer or a server error. Each counts as changed until a save or
  // a read confirms it.
  const [unansweredFields, setUnansweredFields] = useState<ReadonlySet<string>>(new Set());
  const [pageReadTimes, setPageReadTimes] = useState<PageReadTimes>({});
  const reportReadTime = useCallback((part: ReaderPartKey, editedAt: string | null) => {
    setPageReadTimes((previous) => ({ ...previous, [part]: editedAt }));
  }, []);

  // A save that stops on fields in error says how many, in a line only screen readers get, and
  // moves focus to the first of them. The focus waits for the render that enables the form again,
  // because a field of a disabled fieldset cannot take focus.
  // The fields of the step, in the form and in the parts: the Linimasa draws the main dates.
  const stepFieldsRef = useRef<HTMLDivElement>(null);
  // The step's form, whose required and pattern rules a save that is not Lanjut checks by hand.
  const stepFormRef = useRef<HTMLFormElement>(null);
  const [invalidFieldsMessage, setInvalidFieldsMessage] = useState("");
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(stepFieldsRef.current);
  }, [errorFocusRequest]);

  // Every step change drops what was typed and not saved, so a value left on another step is never
  // sent by a later save. Step 5 may open with a suggested contact, which Terbitkan saves.
  const [renderedStep, setRenderedStep] = useState(step);
  if (step !== renderedStep) {
    setRenderedStep(step);
    forgetQuestions();
    setMainRead("idle");
    if (isDraftOrPublished && step !== undefined && savedSnapshot) {
      restoreFormValues(savedSnapshot);
    }
    if (step === COMPETITION_STEP_COUNT && competition?.status === "draft") {
      setIsLoading(true);
      setShownLoad(null);
      setLoadHasFailed(false);
      setSummaryArrivals((arrivals) => arrivals + 1);
    }
  }

  const isDirty =
    savedSnapshot !== null &&
    (unansweredFields.size > 0 || !snapshotEquals(currentSnapshot(), savedSnapshot));

  // The saved contacts, read for the summary of step 5 after each load. Null until one read
  // succeeds.
  const [savedContacts, setSavedContacts] = useState<CompetitionContactView[] | null>(null);
  const shownLoadNumber = shownLoad?.number ?? null;
  useEffect(() => {
    if (step !== COMPETITION_STEP_COUNT || shownLoadNumber === null) return;
    let isCurrent = true;
    void readSavedContacts(competitionId).then((contacts) => {
      if (!isCurrent) return;
      setContactsRead({ loadNumber: shownLoadNumber, failed: contacts === null });
      if (contacts !== null) setSavedContacts(contacts);
    });
    return () => {
      isCurrent = false;
    };
  }, [step, competitionId, shownLoadNumber]);

  const [editorParts, setEditorParts] = useState<
    Partial<Record<CompetitionEditorPartKey, CompetitionEditorPart>>
  >({});
  const reportEditorPart = useCallback<ReportCompetitionEditorPart>((key, part) => {
    setEditorParts((previous) => {
      const next = { ...previous };
      delete next[key];
      if (part !== null) next[key] = part;
      return next;
    });
  }, []);

  const partsHaveUnsavedChanges = orderedPartKeys(editorParts).some(
    (key) => editorParts[key]?.isDirty === true,
  );
  const partsBlockSave = orderedPartKeys(editorParts).some(
    (key) => editorParts[key]?.blocksSave === true,
  );
  const hasUnsavedChanges = isDirty || partsHaveUnsavedChanges;
  const publishFormValues = {
    title,
    location: competitionLocation,
    registrationStartAt: regStart,
    eventStartAt: evtStart,
    eventEndAt: evtEnd,
  };
  const missingPublishFields = getMissingCompetitionPublishFieldKeys(publishFormValues);
  const missingFieldLabels = getMissingCompetitionPublishFields(publishFormValues, language);
  // A published competition says nothing about a stored date with an impossible year, because a
  // save sends only what changed. A draft names it, because publishing reads every date.
  const isYearReported = (value: string, savedValue: string | undefined): boolean =>
    hasImplausibleTypedYear(value) && (competition?.status !== "published" || value !== savedValue);
  const mainDates = [
    { label: fieldWords.registrationStartAt, value: regStart, savedValue: savedSnapshot?.regStart },
    { label: fieldWords.eventStartAt, value: evtStart, savedValue: savedSnapshot?.evtStart },
    { label: fieldWords.eventEndAt, value: evtEnd, savedValue: savedSnapshot?.evtEnd },
  ];
  const implausibleDateNames = mainDates
    .filter(({ value, savedValue }) => isYearReported(value, savedValue))
    .map(({ label }) => label);
  const implausibleYearSentence =
    implausibleDateNames.length > 0
      ? lockWords.timeline.implausibleYearOf(implausibleDateNames.join(", "))
      : null;
  // The server judges only the fields a save sends, so only a changed date holds a save.
  const changedDateHasImplausibleYear = mainDates.some(
    ({ value, savedValue }) => value !== savedValue && hasImplausibleTypedYear(value),
  );
  const yearSentenceHoldingSave = changedDateHasImplausibleYear ? implausibleYearSentence : null;
  const yearErrorOf = (value: string, savedValue: string | undefined): string | null =>
    isYearReported(value, savedValue) ? lockWords.timeline.implausibleYear : null;
  const timelineErrors = validateCompetitionTimeline(
    {
      registrationStartAt: orderedValueOf(regStart),
      registrationEndAt: null,
      eventStartAt: orderedValueOf(evtStart),
      eventEndAt: orderedValueOf(evtEnd),
      resultAnnouncementAt: null,
    },
    language,
  );
  const regStartError = yearErrorOf(regStart, savedSnapshot?.regStart);
  const eventStartError =
    yearErrorOf(evtStart, savedSnapshot?.evtStart) ??
    getTimelineFieldError(timelineErrors, "eventStartAt");
  const eventEndError =
    yearErrorOf(evtEnd, savedSnapshot?.evtEnd) ??
    getTimelineFieldError(timelineErrors, "eventEndAt");
  const timelineIsInvalid = timelineErrors.length > 0;
  const dateCheckRequiredAt = competition?.dateCheckRequiredAt
    ? new Date(competition.dateCheckRequiredAt)
    : null;
  // What the server would refuse on a published competition, judged before anything is sent.
  const brokenPublishLocks: PublishLockedField[] =
    competition?.status === "published" && savedSnapshot !== null
      ? findBrokenPublishLocks(savedSnapshot, currentSnapshot(), dateCheckRequiredAt)
      : [];
  // A cabang with waves makes the draft paid, and the account that presses publish gives the
  // consent it needs (DEC-0337).
  const paidCabang: PaidCabang[] = storedCabang
    .filter((cabang) => cabang.feeWaves.length > 0)
    .sort((first, second) => first.position - second.position)
    .map(({ id, title: cabangTitle, feeWaves }) => ({
      id,
      title: cabangTitle,
      waves: feeWaves,
    }));
  const showsPublishControl =
    competition?.status === "draft" &&
    (activeStep === null || activeStep === COMPETITION_STEP_COUNT);
  const feeConsentIsRequired = showsPublishControl && paidCabang.length > 0;
  const feeConsentIsMissing = feeConsentIsRequired && !feeConsentGiven;
  const clientPublishIsBlocked =
    hasUnsavedChanges ||
    missingPublishFields.length > 0 ||
    implausibleYearSentence !== null ||
    timelineIsInvalid ||
    feeConsentIsMissing;

  // Whether `editorStatusMessage` below is about to say, in this form's own terms, what the
  // checklist reason would say. The two overlap on missing fields and refused dates and
  // nowhere else, which is why they cannot simply be deduplicated by code.
  const clientChecklistReasonIsRendered =
    implausibleYearSentence !== null || timelineIsInvalid || missingPublishFields.length > 0;

  // The server's reasons for refusing a publish, in the publish path's order. No reasons are shown
  // against an unknown answer: a reason is a claim about what the server will do, and the shell has
  // just failed to ask it.
  const serverBlockers = readinessIsKnown ? publishReadiness.blockers : [];
  const serverPublishReasons = serverBlockers
    // Dropped only when the sentence above really is on screen. The server's checklist can
    // refuse for reasons this form has no check for, and dropping the reason there would leave
    // a disabled control with nothing to explain it.
    .filter(
      (code) =>
        code !== "competition_publish_validation_failed" || !clientChecklistReasonIsRendered,
    )
    // This shell IS the page an edit link points at, so such a link is dropped rather than
    // rendered as a control that sends the user to the page they are already on. The contact's
    // link stays: it leads to the contact card of step 1.
    .map((code) => {
      const reason = getPublishBlockerReason(code, language);
      if (code === CONTACT_MISSING_BLOCKER) return reason;
      return reason.link?.kind === "edit" ? { ...reason, link: null } : reason;
    });

  const publishIsBlocked = clientPublishIsBlocked || serverBlockers.length > 0;

  // The host check of this draft names the button and the sentence beside it. A readiness the
  // shell could not refresh names none, so the control falls back to Terbitkan.
  const publishControl = describePublishControl(
    readinessIsKnown ? publishReadiness.hostCheck : undefined,
    language,
  );

  // Every reason publishing is blocked, one item each, for the notice on step 5: the server's
  // first, then this form's own.
  const clientPublishReasons: PublishReason[] = [
    ...(implausibleYearSentence !== null
      ? [{ key: "implausible-year", text: implausibleYearSentence, link: null }]
      : []),
    ...timelineErrors.map(({ message }, index) => ({
      key: `timeline-${index}`,
      text: words.fixScheduleOrder(message),
      link: null,
    })),
    ...(hasUnsavedChanges
      ? [{ key: "unsaved", text: words.unsavedPublishReason, link: null }]
      : []),
    ...(missingPublishFields.length > 0
      ? [
          {
            key: "missing-fields",
            text: words.missingFieldsPublishReason(missingFieldLabels.join(", ")),
            link: null,
          },
        ]
      : []),
    ...(feeConsentIsMissing
      ? [{ key: "fee-consent", text: consentRequiredReason, link: null }]
      : []),
  ];
  const publishReasons: PublishReason[] = [
    ...serverPublishReasons.map(({ code, text, link }) => ({ key: code, text, link })),
    ...clientPublishReasons,
  ];
  // The review bar counts the missing fields only when they are all that blocks publishing.
  const onlyMissingFieldsBlockPublishing =
    missingPublishFields.length > 0 && publishReasons.length === 1;

  // "siap diterbitkan" is a claim the control has to be able to back, so it is the default only
  // while the control is enabled. When a server refusal is what blocks, that refusal is on screen
  // above this line instead of a sentence here — there is always one, because a block with no client
  // check behind it is a server refusal.
  // A host check sentence is too long for the fixed action bar, so it sits in the page flow
  // (showsHostCheckNote) and the bar says nothing beside the button.
  let editorStatusMessage: string | null =
    publishIsBlocked || publishControl.note !== null || questions.hasRestingPart
      ? null
      : words.readyStatus;
  if (implausibleYearSentence !== null) {
    editorStatusMessage = implausibleYearSentence;
  } else if (timelineIsInvalid) {
    editorStatusMessage = words.fixScheduleOrder(timelineErrors[0]?.message ?? "");
  } else if (hasUnsavedChanges) {
    editorStatusMessage = words.saveBeforePublishing;
  } else if (competition?.status === "draft" && missingPublishFields.length > 0) {
    editorStatusMessage = words.completeToPublish(missingFieldLabels.join(", "));
  } else if (feeConsentIsMissing) {
    editorStatusMessage = consentRequiredReason;
  }

  const showCompetitionRead = useCallback((data: CompetitionRead) => {
    setCompetition(data.competition);
    if (data.publishReadiness) {
      setPublishReadiness(data.publishReadiness);
    }
    // A successful read clears the unknown state whether or not the optional key came with it: the
    // flag records whether the last READ succeeded, not whether that read carried a new answer.
    // Assigning it only inside the branch above latched the shell — one failed read turned the flag
    // false, and from then on only a response carrying `publishReadiness` could turn it back.
    setReadinessIsKnown(true);
    setCompetitionReadCount((count) => count + 1);
  }, []);

  const load = useCallback(
    async ({
      waitBeforeRead,
      isFirstLoad = false,
    }: { waitBeforeRead?: () => Promise<void>; isFirstLoad?: boolean } = {}) => {
      loadNumberRef.current += 1;
      const loadNumber = loadNumberRef.current;
      const isOlder = () => loadNumber !== loadNumberRef.current;
      setIsLoading(true);
      setShownLoad(null);
      setLoadHasFailed(false);
      setCompetitionIsRefused(false);
      // A read in place that this load drops would otherwise stay "reading".
      setMainRead("idle");
      if (waitBeforeRead) {
        await waitBeforeRead();
        if (isOlder()) return;
      }
      // The parts mount again, so a question about what they sent has nothing left to answer.
      forgetQuestions();
      try {
        const response = await fetch(`/api/v1/competitions/${encodeURIComponent(competitionId)}`, {
          cache: "no-store",
          credentials: "include",
        });
        if (!response.ok) {
          const { code } = await extractError(response);
          if (isOlder()) return;
          const isRefused = code === "competition_not_found" || code === "forbidden";
          // The page says a failed first load itself.
          if (isRefused || !isFirstLoad) {
            const words = wordsIn(COMPETITION_EDITOR_WORDS, languageRef.current);
            addToast({
              type: "error",
              message: errorMessageFor(
                code,
                words.loadRefusals,
                words.loadFailed,
                languageRef.current,
              ),
            });
          }
          // The read failed, so the readiness on screen is no longer an answer to anything.
          setReadinessIsKnown(false);
          setLoadHasFailed(true);
          setCompetitionIsRefused(isRefused);
          setLoadFailureCode(code);
          setIsLoading(false);
          return;
        }
        const data = (await response.json()) as CompetitionRead;
        if (isOlder()) return;
        showCompetitionRead(data);
        const stored = formSnapshotOf(data.competition);
        restoreFormValues(stored);
        setSavedSnapshot(stored);
        setMainEditedAt(data.editedAt);
        setShownLoad({ number: loadNumber, lastEditedAt: data.lastEditedAt ?? null });
        setUnreadSave(null);
        setUnansweredFields(new Set());
        setIsLoading(false);
      } catch (error) {
        if (isOlder()) return;
        setLoadHasFailed(true);
        setLoadFailureCode(undefined);
        throw error;
      }
    },
    [competitionId, addToast, forgetQuestions, showCompetitionRead, restoreFormValues],
  );

  // Reads the cabang wherever the publish control shows, and on the Jadwal step whose Linimasa shows
  // each cabang's dates, after each competition read and again when a step change brings either on
  // screen.
  const readsStoredCabang = showsPublishControl || activeStep === 3;
  useEffect(() => {
    if (!readsStoredCabang) return;
    let isCurrent = true;
    const loadNumber = shownLoadNumberRef.current;
    void readStoredCabang(competitionId).then((read) => {
      if (!isCurrent) return;
      setCabangRead({ loadNumber, failed: read === null });
      if (read === null) {
        const message = describePartLoadFailure("cabang", languageRef.current);
        addToast({ type: "error", message });
        return;
      }
      setStoredCabang(read.cabang);
      // These are dates and names to look at, so they do not replace the time of a read that
      // filled the cabang fields.
      setPageReadTimes((previous) =>
        previous.cabang === undefined ? { ...previous, cabang: read.editedAt } : previous,
      );
    });
    return () => {
      isCurrent = false;
    };
  }, [readsStoredCabang, competitionId, competitionReadCount, addToast]);

  const endThrownLoadWithoutToast = useCallback(() => {
    setReadinessIsKnown(false);
    setIsLoading(false);
  }, []);

  const endThrownReload = useCallback(() => {
    const { loadFailed } = wordsIn(COMPETITION_EDITOR_WORDS, languageRef.current);
    addToast({ type: "error", message: loadFailed });
    endThrownLoadWithoutToast();
  }, [addToast, endThrownLoadWithoutToast]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void load({ isFirstLoad: true }).catch(endThrownLoadWithoutToast);
    }, 0);
    return () => window.clearTimeout(id);
  }, [load, endThrownLoadWithoutToast]);

  // The button keeps the focus while the load runs, so it also takes presses then.
  const tryFirstLoadAgain = () => {
    if (isLoading) return;
    setHasPressedTryAgain(true);
    void load().catch(endThrownReload);
  };

  // A contact waiting on step 5 does not count as unsaved here, because Terbitkan saves it.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (competition && competition.status !== "draft" && competition.status !== "published") {
      addToast({
        type: "error",
        message: words.statusNotEditable(getCompetitionStatusLabel(competition.status, language)),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [competition?.status]);

  // "Lanjut", the step "Kembali" and the "Tinggalkan" of a section link arrive as a step change,
  // which ends their screen.
  useEffect(() => {
    if (step === undefined) return;
    end();
  }, [step, end]);

  useEffect(() => {
    if (step !== null || competition?.status !== "draft" || !savedSnapshot) return;
    const resumeStep = getCompetitionResumeStep({
      title: savedSnapshot.title,
      location: savedSnapshot.location,
      registrationStartAt: savedSnapshot.regStart,
      eventStartAt: savedSnapshot.evtStart,
      eventEndAt: savedSnapshot.evtEnd,
    });
    router.replace(getCompetitionStepHref(institutionSlug, savedSnapshot.slug, resumeStep));
  }, [step, competition?.status, savedSnapshot, institutionSlug, router]);

  // A published competition has no step 5, so a missing or review step opens its first section.
  useEffect(() => {
    if (competition?.status !== "published" || !savedSnapshot) return;
    if (step !== null && step !== COMPETITION_STEP_COUNT) return;
    router.replace(getCompetitionStepHref(institutionSlug, savedSnapshot.slug, 1));
  }, [step, competition?.status, savedSnapshot, institutionSlug, router]);

  // The lock refusal arrives when a check opened somewhere else after this page loaded. The reload
  // brings the lock and the withdraw control onto the page.
  const showHostCheckLockRefusal = () => {
    openModal({
      title: words.hostCheckLocked.title,
      alert: true,
      body: <p>{words.hostCheckLocked.body}</p>,
      actions: [{ label: words.understoodButton, variant: "primary" }],
    });
    void load().catch(endThrownReload);
  };

  // Sends one set of main fields. A refusal is handed back for the caller to show, and a request
  // that throws escapes to the caller.
  const sendMainFields = async (
    patch: Record<string, unknown>,
    seenEditedAt: string | null,
  ): Promise<MainFieldsSendOutcome> => {
    const countAsUnanswered = () =>
      setUnansweredFields((previous) => new Set([...previous, ...Object.keys(patch)]));
    let response: Response;
    try {
      response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${encodeURIComponent(competitionId)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...patch, seenEditedAt }),
        },
      );
    } catch (error) {
      countAsUnanswered();
      throw error;
    }
    if (response.ok) {
      setUnansweredFields((previous) => {
        const unconfirmed = [...previous].filter((field) => !(field in patch));
        return new Set(unconfirmed);
      });
      return { ok: true };
    }
    // A server error can come after the write, so it confirms nothing either.
    if (response.status >= 500) countAsUnanswered();
    const colleagueChange = await readColleagueChange(response);
    if (colleagueChange !== null) return { ok: false, colleagueChange };

    const { code, blockedFields } = await extractError(response);
    const invalidValueCopy =
      code === "competition_invalid_value" ? invalidValueCopyOf(blockedFields, language) : null;
    const message =
      invalidValueCopy ?? errorMessageFor(code, words.saveRefusals, words.saveFailed, language);
    const showRefusal = () => showMainFieldsRefusal(code, message, blockedFields ?? []);
    return { ok: false, showRefusal };
  };

  const showMainFieldsRefusal = (code: string | undefined, message: string, fields: string[]) => {
    if (code === "competition_host_check_pending") {
      showHostCheckLockRefusal();
      return;
    }
    // A close that waits for a transfer is not a publish lock, so the modal says what to do
    // instead of naming locked fields and the unpublish route.
    if (code === "competition_close_waits_for_transfer_review") {
      openModal({
        title: words.saveHeld.title,
        alert: true,
        body: <p>{message}</p>,
        actions: [{ label: words.understoodButton, variant: "primary" }],
      });
      return;
    }
    // A post-publish blocked or immutable-field edit is surfaced in a modal naming the
    // offending field(s) and why, per the shared-primitive rule.
    if (code === "competition_post_publish_blocked" || code === "competition_field_immutable") {
      openModal({
        title:
          code === "competition_field_immutable"
            ? words.lockedFields.immutableTitle
            : words.lockedFields.blockedTitle,
        alert: true,
        body: (
          <div className="stack-sm">
            <p>
              {code === "competition_field_immutable"
                ? words.lockedFields.immutableLead
                : words.lockedFields.blockedLead}
            </p>
            <ul>
              {fields.map((f) => (
                <li key={f}>{competitionFieldLabelIn(f, language)}</li>
              ))}
            </ul>
            <p className="form-help">{words.lockedFields.unpublishHelp}</p>
          </div>
        ),
        actions: [{ label: words.understoodButton, variant: "primary" }],
      });
    }
    addToast({ type: "error", message });
  };

  // Reads the main fields in place, without the skeleton of load(), which would drop what is typed
  // in the parts. With `sentSnapshot`, a field typed since that send keeps what was typed.
  const showStoredMainFields = async (sentSnapshot?: FormSnapshot): Promise<void> => {
    const loadNumberAtStart = loadNumberRef.current;
    const isOlderThanALoad = () => loadNumberRef.current !== loadNumberAtStart;
    setMainRead("reading");
    const failRead = () => {
      if (isOlderThanALoad()) return;
      setMainRead("failed");
      if (sentSnapshot) setUnreadSave(sentSnapshot);
    };
    try {
      const response = await fetch(`/api/v1/competitions/${encodeURIComponent(competitionId)}`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        failRead();
        return;
      }
      const data = (await response.json()) as CompetitionRead;
      if (isOlderThanALoad()) return;
      const stored = formSnapshotOf(data.competition);
      const shown = shownSnapshotRef.current;
      const sent = sentSnapshot ?? shown;
      showCompetitionRead(data);
      restoreFormValues(withStoredWhereUntouched(shown, sent, stored));
      setSavedSnapshot(stored);
      // The time moves only when every field shows what this read answered.
      if (snapshotEquals(shown, sent)) setMainEditedAt(data.editedAt);
      setUnreadSave(null);
      setUnansweredFields(new Set());
      setMainRead("idle");
    } catch {
      failRead();
    }
  };

  const saveMyMainFields = async (
    patch: Record<string, unknown>,
    sentSnapshot: FormSnapshot,
    seenEditedAt: string,
  ): Promise<void> => {
    try {
      const outcome = await sendMainFields(patch, seenEditedAt);
      if (outcome.ok) {
        setSavedSnapshot(sentSnapshot);
        await showStoredMainFields(sentSnapshot);
        return;
      }
      if ("colleagueChange" in outcome) {
        askAboutMainFields(outcome.colleagueChange, patch, sentSnapshot);
        return;
      }
      questions.showWhenClear(outcome.showRefusal);
    } catch {
      questions.showWhenClear(() => addToast({ type: "error", message: words.networkFailed }));
    }
  };

  const askAboutMainFields = (
    change: ColleagueChange,
    patch: Record<string, unknown>,
    sentSnapshot: FormSnapshot,
  ) => {
    questions.ask({
      key: "main_fields",
      change,
      partName: changedPartNameOf(change.part, "", language),
      saveMine: () => {
        // Answered: from here on the refusal's time is the time of the main fields, also when
        // this save is refused for another reason.
        setMainEditedAt(change.editedAt);
        return saveMyMainFields(patch, sentSnapshot, change.editedAt);
      },
      readLatest: () => showStoredMainFields(),
    });
  };

  // Sends the main fields this editor changed, and nothing when there is none. A refusal is shown
  // here. A request that throws escapes to the caller.
  const saveMainFields = async (): Promise<MainFieldsSaveOutcome> => {
    if (yearSentenceHoldingSave !== null) {
      addToast({ type: "error", message: yearSentenceHoldingSave });
      return { status: "failed" };
    }
    if (timelineIsInvalid) {
      addToast({
        type: "error",
        message: words.fixScheduleOrder(timelineErrors.map(({ message }) => message).join(" ")),
      });
      return { status: "failed" };
    }
    const firstBrokenLock = brokenPublishLocks[0];
    if (firstBrokenLock !== undefined) {
      addToast({ type: "error", message: lockWords.lockedField[firstBrokenLock] });
      return { status: "failed" };
    }

    const sentSnapshot = currentSnapshot();
    const patch: Record<string, unknown> = {
      title,
      slug,
      description,
      location: competitionLocation === "" ? null : competitionLocation,
      locationCity: cityOrNullOf(competitionLocation, locationCity),
      guidebookUrl: guidebookUrl.trim(),
      registrationStartAt: fromDateTimeInput(regStart),
      eventStartAt: fromDateTimeInput(evtStart),
      eventEndAt: fromDateTimeInput(evtEnd),
      allowCancellation,
      cancellationCutoffDays: allowCancellation ? cutoffOrNull(cutoffDays) : null,
    };

    if (savedSnapshot) {
      // The server drops one half of each pair when it arrives alone, so a pair is sent together.
      const isSamePlace =
        competitionLocation === savedSnapshot.location &&
        cityOrNullOf(competitionLocation, locationCity) ===
          cityOrNullOf(savedSnapshot.location, savedSnapshot.locationCity);
      const isSameCancellation =
        allowCancellation === savedSnapshot.allowCancellation &&
        cutoffDays === savedSnapshot.cutoffDays;
      const unchangedFields = {
        title: title === savedSnapshot.title,
        slug: slug === savedSnapshot.slug,
        description: description === savedSnapshot.description,
        location: isSamePlace,
        locationCity: isSamePlace,
        guidebookUrl: guidebookUrl.trim() === savedSnapshot.guidebookUrl.trim(),
        registrationStartAt: regStart === savedSnapshot.regStart,
        eventStartAt: evtStart === savedSnapshot.evtStart,
        eventEndAt: evtEnd === savedSnapshot.evtEnd,
        allowCancellation: isSameCancellation,
        cancellationCutoffDays: isSameCancellation,
      };
      for (const [field, unchanged] of Object.entries(unchangedFields)) {
        if (unchanged && !unansweredFields.has(field)) delete patch[field];
      }
    }
    if (Object.keys(patch).length === 0) return { status: "saved", sentSnapshot };

    const outcome = await sendMainFields(patch, mainEditedAt);
    if (outcome.ok) return { status: "saved", sentSnapshot };
    if ("colleagueChange" in outcome) {
      askAboutMainFields(outcome.colleagueChange, patch, sentSnapshot);
      return { status: "asked" };
    }
    outcome.showRefusal();
    return { status: "failed" };
  };

  const showPartRefusal = (
    key: CompetitionEditorPartKey,
    partLabel: string,
    result: RefusedPartSave,
  ) => {
    if (result.colleagueChange) {
      askAboutPart(key, partLabel, result.colleagueChange);
      return;
    }
    if (isHostCheckLockSentence(result.errorMessage)) {
      showHostCheckLockRefusal();
      return;
    }
    addToast({ type: "error", message: words.partSaveFailed(partLabel, result.errorMessage) });
  };

  const askAboutPart = (
    key: CompetitionEditorPartKey,
    partLabel: string,
    change: PartColleagueChange,
  ) => {
    questions.ask({
      key,
      change,
      partName: changedPartNameOf(change.part, partLabel, language),
      saveMine: async () => {
        const result = await change.saveMine();
        if (result.ok) return;
        if (result.colleagueChange) {
          askAboutPart(key, partLabel, result.colleagueChange);
          return;
        }
        questions.showWhenClear(() => showPartRefusal(key, partLabel, result));
      },
      readLatest: change.readLatest,
    });
  };

  // A reader save shows by loading the page again, which would drop a resting question with what
  // was typed for it. Beside such a question only what holds nothing typed for it is read again.
  const showReaderSave = () => {
    if (!questions.hasRestingPart) {
      setReaderSaveCount((count) => count + 1);
      void load().catch(endThrownReload);
      return;
    }
    if (!questions.isResting("contact")) setReaderSaveCount((count) => count + 1);
    void showStoredMainFields(savedSnapshot ?? undefined);
  };

  // Saves each part of this step that has unsaved changes, in the order of orderedPartKeys, and
  // stops at the first that fails, naming it.
  const saveChangedParts = async (
    isSkipped: (key: CompetitionEditorPartKey) => boolean = () => false,
  ): Promise<StepSaveOutcome> => {
    for (const key of orderedPartKeys(editorParts)) {
      const part = editorParts[key];
      if (!part?.isDirty || isSkipped(key)) continue;
      const result = await part.save();
      if (!result.ok) {
        // A prizes:<id> part always carries its own label, so only the base keys are looked up.
        const partLabel = part.label ?? words.partLabels[key as CompetitionEditorPartBaseKey];
        showPartRefusal(key, partLabel, result);
        return result.colleagueChange ? "asked" : "failed";
      }
    }
    return "saved";
  };

  // Saves the main fields, then each changed part of this step. Resolves to the main form values
  // now saved when everything saved, and to null when anything failed, with the failure already
  // shown.
  const saveCurrentStep = async (): Promise<FormSnapshot | null> => {
    setIsSubmitting(true);
    // A press sends everything again, and asks again about what is still refused.
    forgetQuestions();
    try {
      const mainOutcome = await saveMainFields();
      if (mainOutcome.status !== "saved") return null;
      // The step change restores savedSnapshot, so it must hold what was just saved.
      // load() waits until every part has saved: its skeleton unmounts the parts and would drop
      // what is typed in them.
      setSavedSnapshot(mainOutcome.sentSnapshot);
      const partsOutcome = await saveChangedParts();
      if (partsOutcome !== "saved") return null;
      addToast({ type: "success", message: words.saved });
      void load().catch(endThrownReload);
      return mainOutcome.sentSnapshot;
    } catch {
      addToast({ type: "error", message: words.networkFailed });
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  const reportFieldsInError = () => {
    const fieldCount = findInvalidFields(stepFieldsRef.current).length;
    if (fieldCount === 0) return;
    setInvalidFieldsMessage(words.checkEntries(fieldCount));
    setErrorFocusRequest((request) => request + 1);
  };

  const onSaveSection = async (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (isSubmitting || partsBlockSave) return;
    setInvalidFieldsMessage("");
    const savedValues = await saveCurrentStep();
    if (!savedValues) reportFieldsInError();
  };

  // The quiet save of a draft step: no toast on success and no reload, because the reload shows
  // the skeleton and would drop what is typed while it runs. A step that cannot save yet is
  // skipped, and Lanjut or Keluar names why.
  const autosaveCurrentStep = async (): Promise<AutosaveOutcome> => {
    const datesAreRefused = yearSentenceHoldingSave !== null || timelineIsInvalid;
    if (isSubmitting || datesAreRefused || partsBlockSave) return "skipped";
    if (stepFormRef.current && !stepFormRef.current.checkValidity()) return "skipped";
    try {
      if (!questions.isResting("main_fields")) {
        const mainOutcome = await saveMainFields();
        // A save that waits for the author's answer did not fail.
        if (mainOutcome.status === "asked") return "skipped";
        if (mainOutcome.status === "failed") return "failed";
        setSavedSnapshot(mainOutcome.sentSnapshot);
      }
      const partsOutcome = await saveChangedParts(questions.isResting);
      return partsOutcome === "asked" ? "skipped" : partsOutcome;
    } catch {
      return "failed";
    }
  };

  // Steps 1 and 4 of a draft save as the author types (D7 A). Steps 2 and 3 hold the cabang and
  // the dates, whose checks the author should see before anything is kept, so they save on Lanjut
  // and Simpan dan keluar (the developer's answer of 2026-12-14). Step 5 holds only the contact,
  // which Terbitkan saves, and a draft under a host check or frozen takes no save.
  const [editCount, setEditCount] = useState(0);
  const autosaveIsOn =
    competition?.status === "draft" &&
    (activeStep === 1 || activeStep === 4) &&
    !competition.frozenAt &&
    !publishControl.withdrawable;
  const mainFieldsAwaitAutosave = isDirty && !questions.isResting("main_fields");
  const partsAwaitAutosave = orderedPartKeys(editorParts).some(
    (key) => editorParts[key]?.isDirty === true && !questions.isResting(key),
  );
  const autosave = useDraftAutosave({
    enabled: autosaveIsOn && !questions.isModalOpen,
    hasUnsavedChanges: mainFieldsAwaitAutosave || partsAwaitAutosave,
    editKey: `${JSON.stringify(currentSnapshot())}:${editCount}`,
    save: autosaveCurrentStep,
  });

  // Arriving on step 5 loads again, after the autosave of the step that was left.
  const { waitForSave } = autosave;
  useEffect(() => {
    if (summaryArrivals === 0) return;
    void load({ waitBeforeRead: waitForSave }).catch(endThrownReload);
  }, [summaryArrivals, load, waitForSave, endThrownReload]);

  // Read after a request answers, to tell a field typed since the send from one left as sent.
  const shownSnapshotRef = useRef<FormSnapshot>(currentSnapshot());
  useLayoutEffect(() => {
    shownSnapshotRef.current = currentSnapshot();
  });

  // The save is read from this ref after the wait, so that it judges what to send from the state the
  // autosave left and not from the state at the press.
  const saveCurrentStepRef = useRef(saveCurrentStep);
  useLayoutEffect(() => {
    saveCurrentStepRef.current = saveCurrentStep;
  });
  const saveStepAfterAutosave = async (): Promise<FormSnapshot | null> => {
    await autosave.waitForSave();
    return saveCurrentStepRef.current();
  };

  const listHref = `/institution/${institutionSlug}/competitions`;
  // URLs of this competition follow the last saved slug, which a step-1 save may have just changed.
  // The step controls render only after the load, so the id fallback is never shown.
  const savedCompetitionSlug = savedSnapshot?.slug ?? competitionId;
  const contactCardHref = `${getCompetitionStepHref(institutionSlug, savedCompetitionSlug, 1)}#${CONTACT_SECTION_ID}`;
  const hrefOfPublishReasonLink = (code: string, kind: PublishReasonLinkKind): string =>
    code === CONTACT_MISSING_BLOCKER
      ? contactCardHref
      : resolvePublishReasonHref(kind, { institutionSlug, competitionSlug: savedCompetitionSlug });

  const onNextStep = async () => {
    if (isSubmitting) return;
    if (activeStep === null || activeStep === COMPETITION_STEP_COUNT) return;
    const nextStep = (activeStep + 1) as CompetitionStep;
    setInvalidFieldsMessage("");
    setPendingStepAction("next");
    begin(words.savingCompetition);
    const savedValues = await saveStepAfterAutosave();
    setPendingStepAction(null);
    if (!savedValues) {
      end();
      reportFieldsInError();
      return;
    }
    router.push(getCompetitionStepHref(institutionSlug, savedValues.slug, nextStep));
  };

  const onStepFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onNextStep();
  };

  const onSaveAndExit = () =>
    runAndNavigate(
      async () => {
        // The same required and pattern rules Lanjut gets from the form's own submit.
        if (stepFormRef.current && !stepFormRef.current.reportValidity()) return false;
        setPendingStepAction("exit");
        const savedValues = await saveStepAfterAutosave();
        setPendingStepAction(null);
        if (!savedValues) return false;
        router.push(listHref);
        return true;
      },
      { message: words.savingCompetition },
    );

  // Resolves to whether the press went through: the competition published, or a host check opened.
  const publishCompetition = async (): Promise<boolean> => {
    if (publishIsBlocked) {
      // The client's own reasons first: they are the ones this shell can see and the user can act
      // on here. If only the server is refusing, say what it said.
      addToast({
        type: "error",
        message: clientPublishIsBlocked
          ? (implausibleYearSentence ??
            (timelineIsInvalid
              ? words.fixScheduleOrder(timelineErrors.map(({ message }) => message).join(" "))
              : hasUnsavedChanges
                ? words.unsavedPublishReason
                : missingPublishFields.length > 0
                  ? words.missingFieldsPublishReason(missingFieldLabels.join(", "))
                  : consentRequiredReason))
          : (serverPublishReasons[0]?.text ?? words.publishUnavailable),
      });
      return false;
    }

    setIsSubmitting(true);
    setIsPublishing(true);
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/publish`;
    try {
      const response = await sessionFetch(expectedUserId, url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...feeConsentBodyOf(feeConsentIsRequired ? feeConsent : null, paidCabang),
          seenLastEditedAt: shownLoad?.lastEditedAt ?? null,
        }),
      });
      if (!response.ok) {
        const { code, failures, pendingCompetitionTitle, changedParts } =
          await extractError(response);
        addToast({
          type: "error",
          message: resolveSessionMismatchMessage(
            code,
            resolvePublishRefusalToastText(
              code,
              failures,
              pendingCompetitionTitle,
              storedCabang.length,
              language,
              changedParts,
            ),
            language,
          ),
        });
        // The refusal may name a reason newer than the readiness on screen.
        if (activeStep === COMPETITION_STEP_COUNT) void load().catch(endThrownReload);
        return false;
      }
      // A 202 is the host check the press opened instead of publishing.
      if (response.status === 202) {
        const consentCarried = await readConsentCarried(response);
        addToast({ type: "success", message: publishWords.hostCheckSent });
        if (paidCabang.length > 0 && !consentCarried) {
          addToast({ type: "info", message: publishWords.hostCheckSentWithoutConsent });
        }
        return true;
      }
      addToast({ type: "success", message: publishWords.published });
      return true;
    } catch {
      addToast({ type: "error", message: words.networkFailed });
      return false;
    } finally {
      setIsSubmitting(false);
      setIsPublishing(false);
    }
  };

  const onPublish = async () => {
    const pressed = await publishCompetition();
    if (pressed) void load().catch(endThrownReload);
  };

  // No reload after a press that goes through: the user is leaving the editor. A refused publish
  // reloads inside publishCompetition.
  const onPublishAndOpenManagement = () =>
    runAndNavigate(
      async () => {
        const pressed = await publishCompetition();
        if (!pressed) return false;
        router.push(
          `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(savedCompetitionSlug)}`,
        );
        return true;
      },
      { message: words.publishingCompetition },
    );

  // Page routes are slug-keyed, so the back control follows the last saved slug, which a save can
  // change before one of its parts fails.
  const backUrl = `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(savedCompetitionSlug)}`;

  // Step 1 leaves for the list, whose route skeleton is its waiting signal. Steps 2 to 5 stay on
  // this path, which shows no skeleton, so the transition screen covers the wait instead.
  const openBackTarget = () => {
    if (activeStep === null || competition?.status !== "draft") {
      router.push(backUrl);
      return;
    }
    if (activeStep === 1) {
      router.push(listHref);
      return;
    }
    const previousStep = (activeStep - 1) as CompetitionStep;
    begin(words.openingPreviousStep);
    router.push(getCompetitionStepHref(institutionSlug, savedCompetitionSlug, previousStep));
  };

  const handleBack = () => {
    if (!hasUnsavedChanges) {
      openBackTarget();
      return;
    }
    confirmLeavingUnsavedChanges(openBackTarget);
  };

  const onSectionLinkClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string,
    isCurrentSection: boolean,
  ) => {
    if (!hasUnsavedChanges || isCurrentSection) return;
    event.preventDefault();
    confirmLeavingUnsavedChanges(() => {
      begin(words.openingSection);
      router.push(href);
    });
  };

  // A draft opened without a valid step keeps the skeleton until the resume step's URL arrives.
  const isAwaitingResumeStep = step === null && competition?.status === "draft";
  // A published competition opened without a section keeps it until section 1's URL arrives.
  const isAwaitingFirstSection =
    competition?.status === "published" && (step === null || step === COMPETITION_STEP_COUNT);

  // The cards exist only after the competition is read, which is after the browser looked for the
  // card its address names. That card is brought on screen once, when the form first shows.
  const isShowingSkeleton = isLoading || isAwaitingResumeStep || isAwaitingFirstSection;
  const isShowingForm = !isShowingSkeleton && competition !== null;
  useEffect(() => {
    if (!isShowingForm || hasShownAddressedCard.current) return;
    hasShownAddressedCard.current = true;
    const addressedCardId = window.location.hash.slice(1);
    if (addressedCardId === "") return;
    document.getElementById(addressedCardId)?.scrollIntoView({ block: "start" });
  }, [isShowingForm]);

  const showsLoadFailurePage =
    !competition && !competitionIsRefused && (!isLoading || hasPressedTryAgain);
  if (showsLoadFailurePage) {
    const failureText = errorMessageFor(
      loadFailureCode,
      words.loadRefusals,
      words.loadFailed,
      language,
    );
    return (
      <CompetitionLoadFailure
        institutionSlug={institutionSlug}
        failureText={failureText}
        isRetrying={isLoading}
        onRetry={tryFirstLoadAgain}
      />
    );
  }

  if (isShowingSkeleton) {
    return (
      <main className="page-shell app-page competition-form-page">
        <div className="stack-md" aria-label={words.loadingName}>
          <Skeleton variant="title" />
          <Skeleton variant="media" />
          <Skeleton variant="media" />
        </div>
      </main>
    );
  }

  if (!competition) {
    return (
      <main className="page-shell app-page competition-form-page">
        <EmptyState
          kind="not-found"
          titleIsPageHeading
          title={words.notFound.title}
          description={words.notFound.description}
          action={{
            label: words.notFound.backToList,
            href: `/institution/${institutionSlug}/competitions`,
          }}
        />
      </main>
    );
  }

  const isDraft = competition.status === "draft";
  const isEditable = competition.status === "draft" || competition.status === "published";
  // Publishing locks some fields and lets others move one way only. Each says so in a line under
  // it, and a value the server would refuse holds Simpan back (brokenPublishLocks).
  const isPublished = competition.status === "published";
  const isCancelled = Boolean(competition.cancelledAt);
  const isFrozen = Boolean(competition.frozenAt);
  // Staff read the draft as it stands, so it stays as it is until the host withdraws the check.
  const isHostCheckPending = isDraft && publishControl.withdrawable;
  const eventStartFloor = isPublished ? savedSnapshot?.evtStart : regStart;
  const cancellationRightIsLocked = isPublished && savedSnapshot?.allowCancellation === true;
  const savedCutoffDays =
    cancellationRightIsLocked && savedSnapshot ? cutoffOrNull(savedSnapshot.cutoffDays) : null;
  const cutoffLockIsBroken = brokenPublishLocks.includes("cancellationCutoffDays");
  const showsStep = (blockStep: CompetitionStep) => activeStep === null || activeStep === blockStep;
  const showsContactEditor = contactEditor !== undefined && activeStep === 1;

  const titleField = (
    <label className="form-field">
      <FormLabelText required>{fieldWords.title}</FormLabelText>
      <FormInputWithLimit
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        required
        minLength={5}
        maxLength={200}
      />
    </label>
  );
  const slugField = (
    <div className="form-field">
      <span className="form-label-row">
        <label className="form-label" htmlFor="competition-slug">
          {fieldWords.slug}
        </label>
        {isPublished ? (
          <PublishLockHint id="slug-lock" field="slug" brokenLocks={brokenPublishLocks} />
        ) : (
          <InfoHint text={words.slugHint} />
        )}
      </span>
      <FormInput
        id="competition-slug"
        type="text"
        value={slug}
        onChange={(e) => setSlug(e.target.value)}
        readOnly={isPublished}
        aria-describedby={isPublished ? "slug-lock" : undefined}
      />
      {isPublished ? (
        <PublishLockError id="slug-lock" field="slug" brokenLocks={brokenPublishLocks} />
      ) : null}
    </div>
  );
  const descriptionField = (
    <label className="form-field">
      <FormLabelText optional>{fieldWords.description}</FormLabelText>
      <FormTextarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={4}
        maxLength={10000}
      />
    </label>
  );
  const guidebookField = (
    <div className="form-field">
      <span className="form-label-row">
        <label className="form-label" htmlFor="competition-guidebook">
          {words.guidebookLinkLabel}
        </label>
        <InfoHint text={words.guidebookLinkHint} />
      </span>
      {/* Text and not url, so a link without a scheme reaches the server and its sentence shows. */}
      <FormInput
        id="competition-guidebook"
        type="text"
        inputMode="url"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={guidebookUrl}
        onChange={(e) => setGuidebookUrl(e.target.value)}
      />
    </div>
  );
  const showsCityField = isPhysicalLocation(toLocationOrNull(competitionLocation));

  const publishReadinessNote = (
    <div
      className="record-meta"
      id="publish-readiness-message"
      data-dirty={publishIsBlocked ? "true" : undefined}
    >
      {/* Server reasons first: what the server will do outranks what this form thinks of
          itself, and a reason the user cannot fix here is the one worth reading first. */}
      {serverPublishReasons.length > 0 ? (
        <ul className="stack-xs">
          {serverPublishReasons.map((reason) => (
            <li key={reason.code} className="publish-reason">
              {reason.text}
              {reason.link ? (
                <>
                  {" "}
                  <Link href={hrefOfPublishReasonLink(reason.code, reason.link.kind)}>
                    {reason.link.label}
                  </Link>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <span>{editorStatusMessage}</span>
    </div>
  );

  // The orange dots of the left list, the bar's count and the step 5 notice all read the same
  // missing fields.
  const stepsWithMissingFields = getCompetitionStepsWithMissingFields(missingPublishFields);
  const contactIsMissing =
    readinessIsKnown && publishReadiness.blockers.includes(CONTACT_MISSING_BLOCKER);
  const navSteps: CompetitionStep[] = isDraft ? [1, 2, 3, 4, 5] : [...SECTION_STEPS];
  const stepLinks: EditStepLink[] = navSteps.map((navStep) => ({
    step: navStep,
    href: getCompetitionStepHref(institutionSlug, savedCompetitionSlug, navStep),
    isMissing: stepsWithMissingFields.has(navStep) || (contactIsMissing && navStep === 1),
  }));
  const isMissingField = (field: RequiredPublishField) => missingPublishFields.includes(field);
  const sectionLinksByStep: Record<CompetitionStep, EditSectionLink[]> = {
    1: [
      {
        id: "informasi-utama",
        label: words.sections.basics,
        isMissing: isMissingField("title"),
      },
      ...(initialImages !== undefined
        ? [{ id: "dokumen-kompetisi", label: words.sections.documents, isMissing: false }]
        : []),
      ...(showsContactEditor
        ? [{ id: CONTACT_SECTION_ID, label: words.sections.contacts, isMissing: contactIsMissing }]
        : []),
    ],
    2: [
      { id: "lokasi", label: words.sections.location, isMissing: isMissingField("location") },
      { id: "cabang-lomba", label: words.sections.cabang, isMissing: false },
      { id: "kelayakan", label: words.sections.eligibility, isMissing: false },
      { id: "dokumen-peserta", label: words.sections.participantDocuments, isMissing: false },
    ],
    3: [
      { id: "tahapan", label: words.sections.timeline, isMissing: stepsWithMissingFields.has(3) },
    ],
    4: [
      { id: "pembatalan", label: words.sections.cancellation, isMissing: false },
      { id: "biaya-pendaftaran", label: words.sections.fee, isMissing: false },
    ],
    5: [
      { id: "ringkasan", label: words.sections.summary, isMissing: false },
      ...(feeConsentIsRequired
        ? [
            {
              id: "persetujuan-biaya",
              label: words.sections.feeApproval,
              isMissing: feeConsentIsMissing,
            },
          ]
        : []),
      { id: "pedoman-kompetisi", label: words.sections.guidelines, isMissing: false },
    ],
  };
  const editNav =
    activeStep === null ? null : isDraft ? (
      <DraftStepNav
        steps={stepLinks}
        currentStep={activeStep}
        sections={sectionLinksByStep[activeStep]}
        onStepLinkClick={onSectionLinkClick}
      />
    ) : (
      <PublishedSectionNav
        steps={stepLinks}
        currentStep={activeStep}
        sections={sectionLinksByStep[activeStep]}
        onStepLinkClick={onSectionLinkClick}
      />
    );

  // Every step change resets the form to savedSnapshot and every load sets both, so the form state
  // read here is what was saved.
  const formValues = currentSnapshot();
  const cabangTitles = [...storedCabang]
    .sort((first, second) => first.position - second.position)
    .map((cabang) => cabang.title);
  const cabangInOrder = [...storedCabang].sort((first, second) => first.position - second.position);
  const contactSummaryRows = getContactSummaryRows(savedContacts, contactIsMissing, language);
  const summaryRowsOf = (summaryStep: SectionStep): SummaryRow[] => {
    const rows = SUMMARY_ROWS_BY_STEP[summaryStep](formValues, cabangTitles, language);
    return summaryStep === 1 ? [...rows, ...contactSummaryRows] : rows;
  };
  const stepSummarySections = SECTION_STEPS.map((summaryStep) => (
    <StepSummarySection
      key={summaryStep}
      step={summaryStep}
      rows={summaryRowsOf(summaryStep)}
      editHref={getCompetitionStepHref(institutionSlug, savedCompetitionSlug, summaryStep)}
    >
      {summaryStep === 2 ? <CabangSummary cabang={cabangInOrder} /> : null}
    </StepSummarySection>
  ));

  const isDraftStep = activeStep !== null && isDraft;
  const statusPill = (
    <span
      className="status-badge"
      data-status={getCompetitionHeaderPillTone({ status: competition.status, isCancelled })}
    >
      {isCancelled ? words.canceledPill : getCompetitionStatusLabel(competition.status, language)}
    </span>
  );
  const stepPartsNode =
    activeStep === null ? children : activeStep === 5 ? null : stepChildren?.[activeStep];
  const editorPartsNode = showsContactEditor ? (
    <>
      {stepPartsNode}
      <div id={CONTACT_SECTION_ID}>{contactEditor}</div>
    </>
  ) : (
    stepPartsNode
  );

  const missingFieldsBarNote =
    missingPublishFields.length > 0 ? (
      <BarNote>
        <strong>{missingPublishFields.length}</strong>
        {words.requiredLeftAfterCount(missingPublishFields.length)}
      </BarNote>
    ) : null;
  // Step 5 counts the missing fields only when they are all that blocks publishing. Its notice
  // above the cards names every reason.
  const reviewBarNote = !publishIsBlocked ? null : onlyMissingFieldsBlockPublishing ? (
    missingFieldsBarNote
  ) : (
    <BarNote>{words.cannotPublishYet}</BarNote>
  );

  // Steps 1 and 4 save as the author types, so Keluar saves only what is still waiting and leaves.
  // Steps 2 and 3 save on Simpan dan keluar. Step 5 has nothing to save before Terbitkan and only
  // leaves.
  const draftStepBarStart =
    activeStep === COMPETITION_STEP_COUNT ? (
      <EditBarLeaveControl icon="door-open" label={words.leaveButton} href={listHref} />
    ) : (
      <>
        <EditBarLeaveControl
          icon="door-open"
          label={autosaveIsOn ? words.leaveButton : words.saveAndLeaveButton}
          onClick={onSaveAndExit}
          loading={pendingStepAction === "exit"}
          disabled={isSubmitting || isHostCheckPending}
        />
        {autosaveIsOn ? (
          // A resting part is not saved, so the bar does not say that it is.
          <AutosaveStatus
            state={questions.hasRestingPart && autosave.state === "saved" ? "idle" : autosave.state}
          />
        ) : null}
      </>
    );
  const withdrawHostCheckButton = publishControl.withdrawable ? (
    <WithdrawHostCheckButton
      institutionSlug={institutionSlug}
      competitionId={competitionId}
      expectedUserId={expectedUserId}
      disabled={isSubmitting}
      onWithdrawn={() => void load().catch(endThrownReload)}
    />
  ) : null;
  const previousStepButton =
    activeStep !== null && activeStep > 1 ? (
      <Button variant="outline" type="button" onClick={handleBack} disabled={isSubmitting}>
        {words.previousButton}
      </Button>
    ) : null;
  const summaryReads = summaryReadsOf(shownLoad, loadHasFailed, [cabangRead, contactsRead]);
  const draftStepBarEnd =
    activeStep === COMPETITION_STEP_COUNT ? (
      <>
        {reviewBarNote}
        {previousStepButton}
        <Button
          type="button"
          onClick={onPublishAndOpenManagement}
          loading={isPublishing}
          disabled={
            isSubmitting ||
            publishIsBlocked ||
            !publishControl.pressable ||
            summaryReads !== "shown"
          }
          aria-describedby={publishControl.note === null ? undefined : "publish-host-check-note"}
        >
          {publishControl.label}
        </Button>
        {withdrawHostCheckButton}
      </>
    ) : (
      <>
        {activeStep === 1 ? null : missingFieldsBarNote}
        {previousStepButton}
        <Button
          type="button"
          onClick={onNextStep}
          loading={pendingStepAction === "next"}
          disabled={isSubmitting || isHostCheckPending}
        >
          {words.nextButton}
          <Icon name="arrow-right" size="sm" />
        </Button>
      </>
    );
  const draftStepBar = (
    <FormActionBar variant="page">
      {draftStepBarStart}
      <div className="form-action-bar-end">{draftStepBarEnd}</div>
    </FormActionBar>
  );

  // A published competition has no publish control, and the server names no publish reason for it.
  const savedEditorBar = (
    <FormActionBar variant={activeStep === null ? "form" : "page"}>
      <IconButton
        icon="arrow-left"
        variant="plain"
        size="back"
        label={uiWords.backArrow.nameWithPage(competition.title)}
        onClick={handleBack}
      />
      {isEditable ? (
        <div className="form-action-bar-end">
          <Button
            type="button"
            onClick={() => onSaveSection()}
            loading={isSubmitting}
            disabled={isFrozen || partsBlockSave}
            aria-describedby={isFrozen ? "competition-frozen-note" : undefined}
            leadingIcon={<Icon name="save" />}
          >
            {words.saveButton}
          </Button>
        </div>
      ) : null}
    </FormActionBar>
  );

  // Only the whole-page editor (no step in the URL) shows a draft's Simpan and Terbitkan together.
  const wholePageDraftBar = (
    <FormActionBar>
      <IconButton
        icon="arrow-left"
        variant="plain"
        size="back"
        label={uiWords.backArrow.nameWithPage(competition.title)}
        onClick={handleBack}
      />
      <div className="form-action-bar-end">
        {publishReadinessNote}
        <Button
          type="button"
          onClick={() => onSaveSection()}
          loading={isSubmitting}
          disabled={isHostCheckPending}
          leadingIcon={<Icon name="save" />}
        >
          {words.saveButton}
        </Button>
        <Button
          variant="outline"
          type="button"
          onClick={onPublish}
          loading={isPublishing}
          disabled={isSubmitting || publishIsBlocked || !publishControl.pressable}
          aria-describedby={describedByIds(
            "publish-readiness-message",
            publishControl.note === null ? null : "publish-host-check-note",
          )}
        >
          {publishControl.label}
        </Button>
        {withdrawHostCheckButton}
      </div>
    </FormActionBar>
  );

  // The three dates of the competition itself, which the Linimasa of the stages part edits.
  const scheduleMainPoints: ScheduleMainPoint[] = [
    {
      key: "registrationStart",
      label: fieldWords.registrationStartAt,
      value: regStart,
      onChange: setRegStart,
      required: true,
      error: regStartError,
      isInvalid: Boolean(regStartError),
      lockHint: null,
      lockError: null,
      lockId: null,
    },
    {
      key: "eventStart",
      label: fieldWords.eventStartAt,
      value: evtStart,
      onChange: setEvtStart,
      required: true,
      min: orderedValueOf(eventStartFloor ?? "") || undefined,
      max: orderedValueOf(evtEnd) || undefined,
      error: eventStartError,
      isInvalid: Boolean(eventStartError) || brokenPublishLocks.includes("eventStartAt"),
      lockHint: isPublished ? (
        <PublishLockHint
          id="event-start-lock"
          field="eventStartAt"
          brokenLocks={brokenPublishLocks}
        />
      ) : null,
      lockError: isPublished ? (
        <PublishLockError
          id="event-start-lock"
          field="eventStartAt"
          brokenLocks={brokenPublishLocks}
        />
      ) : null,
      lockId: isPublished ? "event-start-lock" : null,
    },
    {
      key: "eventEnd",
      label: fieldWords.eventEndAt,
      value: evtEnd,
      onChange: setEvtEnd,
      required: true,
      min: orderedValueOf(evtStart) || undefined,
      error: eventEndError,
      isInvalid: Boolean(eventEndError) || brokenPublishLocks.includes("eventEndAt"),
      lockHint: isPublished ? (
        <PublishLockHint id="event-end-lock" field="eventEndAt" brokenLocks={brokenPublishLocks} />
      ) : null,
      lockError: isPublished ? (
        <PublishLockError id="event-end-lock" field="eventEndAt" brokenLocks={brokenPublishLocks} />
      ) : null,
      lockId: isPublished ? "event-end-lock" : null,
    },
  ];
  const cabangDatesOf = (pick: (cabang: StoredCabang) => StoredCabang["registrationEnd"]) =>
    cabangInOrder.flatMap((cabang) => {
      const dateAndTime = pick(cabang);
      return dateAndTime ? [{ cabangTitle: cabang.title, ...dateAndTime }] : [];
    });
  const schedule: CompetitionSchedule = {
    mainPoints: scheduleMainPoints,
    mainDatesAreClosed: mainFieldsAreClosed,
    registrationCloses: cabangDatesOf((cabang) => cabang.registrationEnd),
    resultAnnouncements: cabangDatesOf((cabang) => cabang.resultAnnouncement),
    cabangStepHref: getCompetitionStepHref(institutionSlug, savedCompetitionSlug, 2),
    offersSuggestedStages: isDraft,
  };

  // Steps 1 to 3 hold required fields. A published competition says what a save does, and a frozen
  // one has its notice instead.
  const activeStepHasMissingField = stepLinks.some(
    (link) => link.step === activeStep && link.isMissing,
  );
  const headerSubLine = isDraftStep ? (
    <DraftStepSubLine
      step={activeStep}
      hasRequiredFields={activeStep <= 3}
      hasMissingRequiredField={activeStepHasMissingField}
    />
  ) : isPublished && !isFrozen && activeStep !== null ? (
    `${words.participantsNotified}${
      activeStepHasMissingField ? ` ${words.frame.missingFieldSentence}` : ""
    }`
  ) : null;

  // The host check sentence sits in the page flow and never in the fixed action bar. The last step
  // of the wizard shows it beside its button, which shows only while nothing blocks publishing. The
  // whole-page editor keeps it rendered while the host edits, because its publish button stays in
  // the bar.
  const showsHostCheckNote =
    publishControl.note !== null &&
    isDraft &&
    (activeStep === null || (activeStep === COMPETITION_STEP_COUNT && !publishIsBlocked));

  return (
    <main
      className="page-shell app-page competition-form-page"
      data-layout={activeStep === null ? undefined : "steps"}
    >
      <CompetitionEditHeader
        title={competition.title}
        topic={primaryTopic}
        statusPill={statusPill}
        subLine={headerSubLine}
      />
      <div className="competition-edit-layout">
        {editNav}
        <div
          className="competition-edit-content"
          ref={stepFieldsRef}
          onInput={() => setEditCount((count) => count + 1)}
          onBlurCapture={autosave.saveNow}
        >
          {isFrozen ? (
            <Feedback tone="warning" id="competition-frozen-note">
              {publishWords.frozenMessage}
            </Feedback>
          ) : null}
          {isHostCheckPending ? (
            <Feedback tone="info" id="competition-host-check-lock-note">
              {words.hostCheckLocked.note}
            </Feedback>
          ) : null}
          {mainRead === "reading" ? (
            <p className="muted-copy" role="status">
              {sectionLoadingLine}
            </p>
          ) : null}
          {showsMainReadFailure ? (
            <Feedback
              tone="error"
              action={
                unreadSave ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void showStoredMainFields(unreadSave)}
                  >
                    {retryButton}
                  </Button>
                ) : undefined
              }
            >
              {words.loadFailed}
            </Feedback>
          ) : null}
          <p role="status" className="sr-only">
            {invalidFieldsMessage}
          </p>

          {isDraftStep && activeStep === COMPETITION_STEP_COUNT && publishIsBlocked ? (
            <Feedback
              tone="warning"
              lead={words.draftCannotPublishYet}
              className="publish-reasons-notice"
            >
              <ul className="publish-reasons-list">
                {publishReasons.map((reason) => (
                  <li key={reason.key}>
                    {reason.key === "missing-fields" ? (
                      <MissingFieldsLine
                        fields={missingPublishFields}
                        hrefOf={(field) =>
                          `${getCompetitionStepHref(
                            institutionSlug,
                            savedCompetitionSlug,
                            stepOfMissingField(field),
                          )}#${MISSING_FIELD_SECTION_IDS[field]}`
                        }
                      />
                    ) : (
                      reason.text
                    )}
                    {reason.link ? (
                      <>
                        {" "}
                        <ButtonLink
                          variant="link"
                          href={hrefOfPublishReasonLink(reason.key, reason.link.kind)}
                        >
                          {reason.link.label}
                        </ButtonLink>
                      </>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Feedback>
          ) : null}
          {showsHostCheckNote ? (
            <Feedback
              tone={publishControl.tone}
              className="publish-reasons-notice"
              id="publish-host-check-note"
            >
              {publishControl.note}
            </Feedback>
          ) : null}

          {!isEditable || activeStep === 5 ? null : (
            <form
              ref={stepFormRef}
              onSubmit={isDraftStep ? onStepFormSubmit : onSaveSection}
              className="competition-edit-form"
            >
              <fieldset
                className="competition-edit-form-fields"
                role="none"
                disabled={isSubmitting || isFrozen || isHostCheckPending || mainFieldsAreClosed}
              >
                {showsStep(1) ? (
                  <section className="content-section" id="informasi-utama">
                    <div className="section-heading">
                      <div>
                        <h2>{words.sections.basics}</h2>
                      </div>
                    </div>
                    {activeStep === null ? (
                      <>
                        {titleField}
                        {slugField}
                        {descriptionField}
                        {guidebookField}
                      </>
                    ) : (
                      <>
                        {titleField}
                        {descriptionField}
                        {slugField}
                        {guidebookField}
                      </>
                    )}
                  </section>
                ) : null}

                {showsStep(1) && initialImages !== undefined ? (
                  <div id="dokumen-kompetisi">
                    <HostedReadingPanel
                      competitionId={competitionId}
                      expectedUserId={expectedUserId}
                      isPublished={isPublished}
                      startsOpen={readerStartsOpen}
                      isReadOnly={isFrozen || isHostCheckPending}
                      mainEditedAt={mainEditedAt}
                      cabangEditedAt={pageReadTimes.cabang}
                      contactsEditedAt={pageReadTimes.contacts}
                      askRestingQuestion={questions.askAgain}
                      currentValues={{
                        title,
                        description,
                        location: competitionLocation,
                        locationCity,
                        guidebookUrl,
                        registrationStartAt: regStart,
                        eventStartAt: evtStart,
                        eventEndAt: evtEnd,
                      }}
                      onSaved={showReaderSave}
                      posterPart={
                        <CompetitionImageSection
                          competitionId={competitionId}
                          apiBasePath={COMPETITION_IMAGE_API_BASE_PATH}
                          heading={words.poster.heading}
                          helpText={words.poster.help}
                          initialImages={initialImages}
                          expectedUserId={expectedUserId}
                          embedded
                        />
                      }
                    />
                  </div>
                ) : null}

                {showsStep(2) ? (
                  <section className="content-section" id="lokasi">
                    <div className="section-heading control-heading">
                      <span className="form-label-row">
                        <h2 id="competition-location-label">
                          {fieldWords.location}
                          {isDraft ? (
                            <>
                              <span className="form-label-marker" aria-hidden="true">
                                {" *"}
                              </span>
                              <span className="sr-only">{uiWords.fieldMarker.required}</span>
                            </>
                          ) : null}
                        </h2>
                        {isPublished ? (
                          <PublishLockHint
                            id="location-lock"
                            field="location"
                            brokenLocks={brokenPublishLocks}
                          />
                        ) : null}
                      </span>
                      <div className="location-select">
                        <SelectField
                          label={fieldWords.location}
                          id="competition-location"
                          value={competitionLocation}
                          required={isDraft}
                          placeholder={words.locationPlaceholder}
                          options={competitionLocationOptionsIn(language)}
                          onChange={setCompetitionLocation}
                        />
                        {isPublished ? (
                          <PublishLockError
                            id="location-lock"
                            field="location"
                            brokenLocks={brokenPublishLocks}
                          />
                        ) : null}
                      </div>
                    </div>
                    {showsCityField ? (
                      <label className="form-field">
                        <FormLabelText required>{fieldWords.locationCity}</FormLabelText>
                        <FormInput
                          type="text"
                          value={locationCity}
                          onChange={(e) => setLocationCity(e.target.value)}
                          required
                          maxLength={200}
                        />
                      </label>
                    ) : null}
                  </section>
                ) : null}

                {showsStep(4) ? (
                  <fieldset className="content-section competition-policy-fieldset" id="pembatalan">
                    <legend className="sr-only">{words.cancellation.heading}</legend>
                    <div className="section-heading">
                      <span className="form-label-row">
                        <h2>{words.cancellation.heading}</h2>
                        {cancellationRightIsLocked ? (
                          <InfoHint
                            id="allow-cancellation-lock"
                            text={lockWords.cancellationSection}
                          />
                        ) : null}
                      </span>
                    </div>
                    <div className="cancellation-row">
                      <CheckboxField
                        checked={allowCancellation}
                        onChange={(e) => setAllowCancellation(e.target.checked)}
                        disabled={cancellationRightIsLocked}
                        aria-describedby={
                          cancellationRightIsLocked ? "allow-cancellation-lock" : undefined
                        }
                      >
                        {words.cancellation.allowLabel}
                      </CheckboxField>
                      {allowCancellation ? (
                        <div className="form-field cancellation-cutoff-field">
                          <FormLabel htmlFor="cancellation-cutoff" required>
                            {fieldWords.cancellationCutoffDays}
                          </FormLabel>
                          <FormInputWithUnit
                            id="cancellation-cutoff"
                            unit={words.cancellation.cutoffUnit(cutoffDays)}
                            type="number"
                            value={cutoffDays}
                            onChange={(e) => setCutoffDays(e.target.value)}
                            min={0}
                            max={savedCutoffDays ?? undefined}
                            aria-invalid={cutoffLockIsBroken ? true : undefined}
                            aria-describedby={describedByIds(
                              cancellationRightIsLocked ? "allow-cancellation-lock" : null,
                              cutoffLockIsBroken ? "cancellation-cutoff-lock" : null,
                            )}
                          />
                          {cutoffLockIsBroken ? (
                            <PublishLockError
                              id="cancellation-cutoff-lock"
                              field="cancellationCutoffDays"
                              brokenLocks={brokenPublishLocks}
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </fieldset>
                ) : null}
              </fieldset>
            </form>
          )}

          {activeStep === 5 ? (
            <>
              <SummaryReadNotice
                reads={summaryReads}
                onLoadAgain={() => void load().catch(endThrownReload)}
              />
              <div id="ringkasan" className="competition-edit-cards">
                {stepSummarySections}
                <OtherPublishedParts
                  institutionSlug={institutionSlug}
                  competitionSlug={savedCompetitionSlug}
                />
              </div>
            </>
          ) : null}

          <CompetitionEditorPartsContext.Provider value={reportEditorPart}>
            <CompetitionReadTimeContext.Provider value={reportReadTime}>
              <CompetitionScheduleContext.Provider value={schedule}>
                <CompetitionTitleContext.Provider value={title}>
                  {editorPartsNode === null || editorPartsNode === undefined ? null : (
                    <fieldset
                      className="competition-editor-parts"
                      role="none"
                      disabled={!isEditable || isSubmitting || isFrozen || isHostCheckPending}
                    >
                      <Fragment key={readerSaveCount}>{editorPartsNode}</Fragment>
                    </fieldset>
                  )}
                </CompetitionTitleContext.Provider>
              </CompetitionScheduleContext.Provider>
            </CompetitionReadTimeContext.Provider>
          </CompetitionEditorPartsContext.Provider>

          {isDraft && (activeStep === null || activeStep === COMPETITION_STEP_COUNT) ? (
            <>
              {feeConsentIsRequired ? (
                <section
                  id="persetujuan-biaya"
                  className="content-section stack-md"
                  aria-labelledby="persetujuan-biaya-heading"
                >
                  <h2 id="persetujuan-biaya-heading" className="section-title">
                    {words.sections.feeApproval}
                  </h2>
                  <PaidPublishConsent
                    competitionId={competitionId}
                    paidCabang={paidCabang}
                    cabangCount={storedCabang.length}
                    onConsentChange={setFeeConsent}
                  />
                </section>
              ) : null}
              <div id="pedoman-kompetisi">
                <CompetitionGuidelinesCard />
              </div>
            </>
          ) : null}
        </div>
      </div>
      {isDraftStep ? draftStepBar : isDraft ? wholePageDraftBar : savedEditorBar}
    </main>
  );
};

// What the autosave of a draft step is doing, read out as it changes.
function AutosaveStatus({ state }: { state: AutosaveState }) {
  const { autosave } = useWords(COMPETITION_EDITOR_WORDS);
  return (
    <span className="edit-bar-autosave" role="status" data-state={state}>
      {autosave[state]}
    </span>
  );
}
