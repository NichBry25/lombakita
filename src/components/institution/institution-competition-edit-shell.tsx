"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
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
import {
  CompetitionImageSection,
  type CompetitionImageItem,
} from "@/components/competitions/competition-image-section";
import { CompetitionGuidelinesCard } from "@/components/institution/competition-guidelines-card";
import {
  HOSTED_POSTER_HEADING,
  HOSTED_POSTER_HELP_TEXT,
} from "@/components/institution/dokumen-lomba-texts";
import {
  GUIDEBOOK_LINK_HINT,
  GUIDEBOOK_LINK_SCHEME_MESSAGE,
  HostedReadingPanel,
} from "@/components/institution/hosted-reading-panel";
import { WithdrawHostCheckButton } from "@/components/institution/withdraw-host-check-button";
import { useModal, useToast } from "@/components/ui/primitives";
import { useConfirmLeavingUnsavedChanges } from "@/components/institution/use-confirm-leaving-unsaved-changes";
import {
  COMPETITION_EDITOR_PART_LABELS,
  CompetitionEditorPartsContext,
  CompetitionScheduleContext,
  CompetitionTitleContext,
  describePartLoadFailure,
  orderedPartKeys,
  type CompetitionEditorPart,
  type CompetitionEditorPartBaseKey,
  type CompetitionSchedule,
  type ScheduleMainPoint,
  type CompetitionEditorPartKey,
  type ReportCompetitionEditorPart,
} from "@/components/institution/competition-editor-parts";
import {
  FEE_CONSENT_REQUIRED_REASON,
  feeConsentBodyOf,
  PaidPublishConsent,
  type GivenFeeConsent,
  type PaidCabang,
  type PaidCabangWave,
} from "@/components/institution/paid-publish-consent";
import {
  COMPETITION_STEP_COUNT,
  COMPETITION_STEP_TITLES,
  getCompetitionResumeStep,
  getCompetitionStepHref,
  getCompetitionStepsWithMissingFields,
  stepOfMissingField,
  type CompetitionStep,
} from "@/components/institution/competition-steps";
import {
  CompetitionEditHeader,
  DraftStepNav,
  DraftStepSubLine,
  EditBarLeaveControl,
  MISSING_REQUIRED_FIELD_SENTENCE,
  PublishedSectionNav,
  type EditSectionLink,
  type EditStepLink,
} from "@/components/institution/competition-edit-frame";
import { getCompetitionFieldLabel } from "@/lib/competitions/fields";
import {
  COMPETITION_LOCATION_OPTIONS,
  getCompetitionLocationLabel,
} from "@/lib/competitions/locations";
import { getMissingCompetitionPublishFields } from "@/lib/competitions/competition-publish-required-fields";
import {
  validateCompetitionTimeline,
  type CompetitionTimelineError,
  type CompetitionTimelineField,
} from "@/lib/competitions/competition-timeline";
import {
  CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  formatContactPhone,
  type CompetitionContactView,
} from "@/lib/competitions/competition-contacts";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";
import { separatorBefore } from "@/lib/text/indonesian-list";
import {
  describePublishControl,
  getPublishBlockerReason,
  HOST_CHECK_SENT_TOAST_TEXT,
  HOST_CHECK_SENT_WITHOUT_CONSENT_TEXT,
  readConsentCarried,
  resolvePublishReasonHref,
  resolvePublishRefusalToastText,
  type PublishBlockerReason,
  type PublishReasonLinkKind,
} from "@/components/institution/competition-publish-messages";
import { useDraftAutosave, type AutosaveOutcome, type AutosaveState } from "./use-draft-autosave";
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
import {
  CANCELLATION_SECTION_LOCK_REASON,
  CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
  COMPETITION_CHANGED_DURING_EDIT_REASON,
  isPublishLockedField,
  PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
  PUBLISH_LOCK_REASONS,
  type PublishLockedField,
} from "@/lib/competitions/publish-locks";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import {
  HOST_CHECK_PENDING_LOCK_MESSAGE,
  HOST_CHECK_PENDING_LOCK_NOTE,
} from "@/lib/competitions/host-check-copy";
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
type StoredCabang = {
  id: string;
  title: string;
  position: number;
  feeWaves: PaidCabangWave[];
  registrationEnd: HostedCategoryResponse["registrationEnd"];
  resultAnnouncement: HostedCategoryResponse["resultAnnouncement"];
};

type MainFieldsSaveOutcome =
  | { status: "saved"; sentSnapshot: FormSnapshot }
  | { status: "unchanged" }
  | { status: "failed" };

type RefusalAction = "load" | "save";

const REFUSAL_COPY: Record<RefusalAction, Partial<Record<string, string>>> = {
  load: {
    competition_not_found: "Lomba tidak ditemukan.",
    forbidden: "Anda tidak memiliki akses ke lomba institusi ini.",
  },
  save: {
    competition_not_found: "Lomba tidak ditemukan.",
    forbidden: "Anda tidak memiliki akses ke lomba institusi ini.",
    competition_invalid_payload:
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
    competition_invalid_value: "Periksa isian formulir lalu coba lagi.",
    competition_field_immutable: "Beberapa bidang tidak dapat diubah setelah lomba diterbitkan.",
    competition_post_publish_blocked: "Perubahan ini tidak dapat disimpan setelah lomba terbit.",
    competition_close_waits_for_transfer_review: CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON,
    competition_changed_during_edit: COMPETITION_CHANGED_DURING_EDIT_REASON,
    competition_publish_validation_failed:
      "Bidang wajib pada lomba yang sudah terbit tidak dapat dikosongkan.",
    competition_slug_taken: "Slug ini sudah dipakai lomba lain di institusi ini. Pilih slug lain.",
    competition_public_edit_blocked_trust_removed: PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
    competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
    competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
    competition_city_missing: "Isi kota lokasi lomba.",
  },
};

// A refused value of these two fields says what is wrong with it. Any other refused value gets the
// shared sentence of its code.
const INVALID_VALUE_COPY_BY_FIELD: Partial<Record<string, string>> = {
  locationCity: "Kota terlalu panjang. Maksimal 200 karakter.",
  guidebookUrl: GUIDEBOOK_LINK_SCHEME_MESSAGE,
};

const invalidValueCopyOf = (fields: string[] | undefined): string | null => {
  const field = fields?.find((name) => INVALID_VALUE_COPY_BY_FIELD[name] !== undefined);
  return field === undefined ? null : (INVALID_VALUE_COPY_BY_FIELD[field] ?? null);
};

const REFUSAL_FALLBACK: Record<RefusalAction, string> = {
  load: "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.",
  save: "Perubahan gagal disimpan. Coba lagi.",
};

const extractError = async (
  response: Response,
): Promise<{
  code?: string;
  failures?: PublishValidationFailure[];
  blockedFields?: string[];
  pendingCompetitionTitle?: string;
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
        };
      };
    };
    return {
      code: payload.error?.code,
      failures: payload.error?.details?.failures,
      // The competition service names the locked fields in `fields`.
      blockedFields: payload.error?.details?.blockedFields ?? payload.error?.details?.fields,
      pendingCompetitionTitle: payload.error?.details?.pendingCompetitionTitle,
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

const toDateTimeInput = (iso: string | null): string => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  // datetime-local input expects YYYY-MM-DDTHH:mm without timezone.
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const fromDateTimeInput = (value: string): string | null => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const getTimelineFieldError = (
  errors: CompetitionTimelineError[],
  field: CompetitionTimelineField,
): string | null => errors.find((error) => error.field === field)?.message ?? null;

// The sentences for the problems this form can see by itself. The toast of a refused save or
// Terbitkan and the notice on step 5 say them in the same words.
const UNSAVED_PUBLISH_REASON = "Simpan perubahan sebelum menerbitkan lomba.";
const missingFieldsPublishReason = (fieldLabels: string[]): string =>
  `Lengkapi bidang wajib sebelum menerbitkan: ${fieldLabels.join(", ")}.`;
// The card each missing field sits in, for the step 5 notice's links.
const MISSING_FIELD_SECTION_IDS: Record<string, string> = {
  Judul: "informasi-utama",
  Lokasi: "lokasi",
  "Pendaftaran mulai": "tahapan",
  "Acara mulai": "tahapan",
  "Acara berakhir": "tahapan",
};

/** "Lengkapi Lokasi, Acara mulai, dan Acara berakhir." with each field a link to its card. */
const MissingFieldsLine = ({
  fieldLabels,
  hrefOf,
}: {
  fieldLabels: string[];
  hrefOf: (fieldLabel: string) => string;
}) => (
  <>
    {"Lengkapi "}
    {fieldLabels.map((label, index) => (
      <Fragment key={label}>
        {separatorBefore(index, fieldLabels.length)}
        <Link href={hrefOf(label)}>{label}</Link>
      </Fragment>
    ))}
    .
  </>
);

const outOfOrderScheduleSentence = (message: string): string =>
  `Perbaiki urutan jadwal: ${message}`;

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
const PublishLockHint = ({
  id,
  field,
  brokenLocks,
  reason = PUBLISH_LOCK_REASONS[field],
}: PublishLockProps) => (brokenLocks.includes(field) ? null : <InfoHint id={id} text={reason} />);

// The lock reason as the field's error, keyed so the new alert is announced. Nothing while the
// value keeps to the lock.
const PublishLockError = ({
  id,
  field,
  brokenLocks,
  reason = PUBLISH_LOCK_REASONS[field],
}: PublishLockProps) =>
  brokenLocks.includes(field) ? (
    <FormError key="error" id={id}>
      {reason}
    </FormError>
  ) : null;

const describePartSaveFailure = (label: string, reason: string): string =>
  `${label} belum tersimpan. ${reason}`;

// A prizes:<id> part always carries its own label, so only the base keys are looked up here.
const labelOfBasePart = (key: CompetitionEditorPartKey): string =>
  COMPETITION_EDITOR_PART_LABELS[key as CompetitionEditorPartBaseKey];

// A cabang the shell could not read leaves the last answer in place, so a failed read never hides
// a paid cabang the viewer already saw.
const readStoredCabang = async (competitionId: string): Promise<StoredCabang[] | null> => {
  try {
    const response = await fetch(
      `/api/v1/competitions/${encodeURIComponent(competitionId)}/categories`,
      { cache: "no-store", credentials: "include" },
    );
    if (!response.ok) return null;
    const answer = (await response.json()) as { categories: HostedCategoryResponse[] };
    return answer.categories.map((cabang) => ({
      id: cabang.id,
      title: cabang.title,
      position: cabang.position,
      feeWaves: cabang.feeWaves.map((wave, position) => ({
        position,
        amount: wave.amount,
        endDate: wave.endsOn,
      })),
      registrationEnd: cabang.registrationEnd,
      resultAnnouncement: cabang.resultAnnouncement,
    }));
  } catch {
    return null;
  }
};

// The steps whose fields can be edited: the sections of a published competition.
const COMPETITION_IMAGE_API_BASE_PATH = "/api/v1/competitions";

const SECTION_STEPS = [1, 2, 3, 4] as const;
type SectionStep = (typeof SECTION_STEPS)[number];

type SummaryRow = { term: string; value: string; isLongText?: boolean };

const CONTACT_MISSING_BLOCKER = "competition_organizer_contact_missing";
const CONTACT_SECTION_ID = "kontak-peserta";
const CONTACT_TERM = "Kontak panitia";

const contactSummaryOf = (contact: CompetitionContactView): string =>
  `${contact.name} (${contact.roleLabel}) ${formatContactPhone(contact.phone)}`;

// The contact row of step 5's summary. The saved contacts are read after the page shows, so until
// they arrive the row shows only for a draft the server already says has none.
const getContactSummaryRows = (
  savedContacts: CompetitionContactView[] | null,
  contactIsMissing: boolean,
): SummaryRow[] => {
  if (savedContacts === null) return contactIsMissing ? [{ term: CONTACT_TERM, value: "" }] : [];
  return [{ term: CONTACT_TERM, value: savedContacts.map(contactSummaryOf).join(", ") }];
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
const REQUIRED_SUMMARY_TERMS = new Set([
  "Judul",
  CONTACT_TERM,
  "Lokasi",
  "Kota",
  "Pendaftaran mulai",
  "Acara mulai",
  "Acara berakhir",
  "Batas pembatalan",
]);

// The detail page's date format prints UTC, which is off by hours in WIB, so step 5 shows the
// form's own value in the browser's time zone instead.
const formatDateTimeInputValue = (value: string): string => value.replace("T", " ");

const getBasicInfoRows = (values: FormSnapshot): SummaryRow[] => [
  { term: "Judul", value: values.title },
  { term: "Deskripsi", value: values.description.trim(), isLongText: true },
  { term: "Slug", value: values.slug },
  { term: "Buku panduan", value: values.guidebookUrl.trim() },
];

const getParticipantRows = (
  values: FormSnapshot,
  cabangTitles: readonly string[],
): SummaryRow[] => {
  const rows: SummaryRow[] = [];
  if (cabangTitles.length !== 1) {
    rows.push({ term: "Cabang lomba", value: cabangTitles.join(", ") });
  }
  rows.push({ term: "Lokasi", value: getCompetitionLocationLabel(values.location) });
  if (isPhysicalLocation(toLocationOrNull(values.location))) {
    rows.push({ term: "Kota", value: values.locationCity.trim() });
  }
  return rows;
};

const getScheduleRows = (values: FormSnapshot): SummaryRow[] => [
  { term: "Pendaftaran mulai", value: formatDateTimeInputValue(values.regStart) },
  { term: "Acara mulai", value: formatDateTimeInputValue(values.evtStart) },
  { term: "Acara berakhir", value: formatDateTimeInputValue(values.evtEnd) },
];

const getCancellationRows = (values: FormSnapshot): SummaryRow[] => {
  if (!values.allowCancellation) {
    return [{ term: "Pembatalan oleh peserta", value: "Tidak diizinkan" }];
  }
  const cutoff =
    values.cutoffDays.trim() === "" ? "" : `${values.cutoffDays} hari sebelum acara mulai`;
  return [
    { term: "Pembatalan oleh peserta", value: "Diizinkan" },
    { term: "Batas pembatalan", value: cutoff },
  ];
};

const SUMMARY_ROWS_BY_STEP: Record<
  SectionStep,
  (values: FormSnapshot, cabangTitles: readonly string[]) => SummaryRow[]
> = {
  1: getBasicInfoRows,
  2: getParticipantRows,
  3: getScheduleRows,
  4: getCancellationRows,
};

const ClampedSummaryText = ({ text }: { text: string }) => {
  const textId = useId();
  const textRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);

  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || isExpanded) return;
    const measureOverflow = () => setIsOverflowing(element.scrollHeight > element.clientHeight);
    measureOverflow();
    window.addEventListener("resize", measureOverflow);
    return () => window.removeEventListener("resize", measureOverflow);
  }, [text, isExpanded]);

  return (
    <dd className="data-text summary-long-value">
      <div
        ref={textRef}
        id={textId}
        className="summary-long-text"
        data-expanded={isExpanded ? "true" : "false"}
      >
        {text}
      </div>
      {isOverflowing ? (
        <Button
          variant="link"
          size="sm"
          className="fold-toggle"
          aria-expanded={isExpanded}
          aria-controls={textId}
          onClick={() => setIsExpanded((expanded) => !expanded)}
        >
          {isExpanded ? "Tampilkan lebih sedikit" : "Lihat selengkapnya"}
          <Icon name="chevron-down" size="sm" aria-hidden="true" />
        </Button>
      ) : null}
    </dd>
  );
};

function SummaryMissing({ term }: { term: string }) {
  return (
    <span className="summary-missing" data-required={REQUIRED_SUMMARY_TERMS.has(term) || undefined}>
      Belum diisi
    </span>
  );
}

const StepSummarySection = ({
  step,
  rows,
  editHref,
}: {
  step: SectionStep;
  rows: SummaryRow[];
  editHref: string;
}) => (
  <section className="content-section" aria-labelledby={`summary-heading-${step}`}>
    <div className="section-heading">
      <h2 id={`summary-heading-${step}`}>{COMPETITION_STEP_TITLES[step]}</h2>
      <IconButtonLink
        href={editHref}
        icon="edit"
        label={`Edit ${COMPETITION_STEP_TITLES[step].toLowerCase()}`}
        variant="outline"
      />
    </div>
    <dl className="edit-summary-rows">
      {rows.map((row) => (
        <div key={row.term}>
          <dt>{row.term}</dt>
          {row.value === "" ? (
            <dd>
              <SummaryMissing term={row.term} />
            </dd>
          ) : row.isLongText ? (
            <ClampedSummaryText text={row.value} />
          ) : (
            <dd className="data-text">{row.value}</dd>
          )}
        </div>
      ))}
    </dl>
  </section>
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

  const restoreFormValues = (snapshot: FormSnapshot) => {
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
  };

  const isDraftOrPublished = competition?.status === "draft" || competition?.status === "published";
  // The step a draft shows or the section a published competition shows; null for the single page.
  const activeStep = isDraftOrPublished && typeof step === "number" ? step : null;
  // Which of "Lanjut" and "Simpan dan keluar" is running, so the spinner lands on the pressed one.
  const [pendingStepAction, setPendingStepAction] = useState<"next" | "exit" | null>(null);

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
    if (isDraftOrPublished && step !== undefined && savedSnapshot) {
      restoreFormValues(savedSnapshot);
    }
  }

  const isDirty = savedSnapshot !== null && !snapshotEquals(currentSnapshot(), savedSnapshot);

  // The saved contacts, read for the summary of step 5 once the competition has loaded. Null until
  // read and when the read fails.
  const [savedContacts, setSavedContacts] = useState<CompetitionContactView[] | null>(null);
  const competitionHasLoaded = competition !== null;
  useEffect(() => {
    if (step !== COMPETITION_STEP_COUNT || !competitionHasLoaded) return;
    let isCurrent = true;
    void readSavedContacts(competitionId).then((contacts) => {
      if (isCurrent) setSavedContacts(contacts);
    });
    return () => {
      isCurrent = false;
    };
  }, [step, competitionId, competitionHasLoaded]);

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
  const missingPublishFields = getMissingCompetitionPublishFields({
    title,
    location: competitionLocation,
    registrationStartAt: regStart,
    eventStartAt: evtStart,
    eventEndAt: evtEnd,
  });
  const timelineErrors = validateCompetitionTimeline({
    registrationStartAt: regStart,
    registrationEndAt: null,
    eventStartAt: evtStart,
    eventEndAt: evtEnd,
    resultAnnouncementAt: null,
  });
  const eventStartError = getTimelineFieldError(timelineErrors, "eventStartAt");
  const eventEndError = getTimelineFieldError(timelineErrors, "eventEndAt");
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
    timelineIsInvalid ||
    feeConsentIsMissing;

  // Whether `editorStatusMessage` below is about to say, in this form's own terms, what the
  // checklist reason would say. The two overlap on missing fields and out-of-order dates and
  // nowhere else, which is why they cannot simply be deduplicated by code.
  const clientChecklistReasonIsRendered = timelineIsInvalid || missingPublishFields.length > 0;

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
      const reason = getPublishBlockerReason(code, "id");
      if (code === CONTACT_MISSING_BLOCKER) return reason;
      return reason.link?.kind === "edit" ? { ...reason, link: null } : reason;
    });

  const publishIsBlocked = clientPublishIsBlocked || serverBlockers.length > 0;

  // The host check of this draft names the button and the sentence beside it. A readiness the
  // shell could not refresh names none, so the control falls back to Terbitkan.
  const publishControl = describePublishControl(
    readinessIsKnown ? publishReadiness.hostCheck : undefined,
    "id",
  );

  // Every reason publishing is blocked, one item each, for the notice on step 5: the server's
  // first, then this form's own.
  const clientPublishReasons: PublishReason[] = [
    ...timelineErrors.map(({ message }, index) => ({
      key: `timeline-${index}`,
      text: outOfOrderScheduleSentence(message),
      link: null,
    })),
    ...(hasUnsavedChanges ? [{ key: "unsaved", text: UNSAVED_PUBLISH_REASON, link: null }] : []),
    ...(missingPublishFields.length > 0
      ? [
          {
            key: "missing-fields",
            text: missingFieldsPublishReason(missingPublishFields),
            link: null,
          },
        ]
      : []),
    ...(feeConsentIsMissing
      ? [{ key: "fee-consent", text: FEE_CONSENT_REQUIRED_REASON, link: null }]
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
  const readyStatusMessage = "Semua perubahan tersimpan dan siap diterbitkan";
  // A host check sentence is too long for the fixed action bar, so it sits in the page flow
  // (showsHostCheckNote) and the bar says nothing beside the button.
  let editorStatusMessage: string | null =
    publishIsBlocked || publishControl.note !== null ? null : readyStatusMessage;
  if (timelineIsInvalid) {
    editorStatusMessage = outOfOrderScheduleSentence(timelineErrors[0]?.message ?? "");
  } else if (hasUnsavedChanges) {
    editorStatusMessage = "Simpan perubahan sebelum menerbitkan";
  } else if (competition?.status === "draft" && missingPublishFields.length > 0) {
    editorStatusMessage = `Lengkapi untuk menerbitkan: ${missingPublishFields.join(", ")}`;
  } else if (feeConsentIsMissing) {
    editorStatusMessage = FEE_CONSENT_REQUIRED_REASON;
  }

  const load = useCallback(async () => {
    setIsLoading(true);
    const response = await fetch(`/api/v1/competitions/${encodeURIComponent(competitionId)}`, {
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      const { code } = await extractError(response);
      addToast({
        type: "error",
        message: errorMessageFor(code, REFUSAL_COPY.load, REFUSAL_FALLBACK.load),
      });
      // The read failed, so the readiness on screen is no longer an answer to anything. Drop it.
      setReadinessIsKnown(false);
      setIsLoading(false);
      return;
    }
    const data = (await response.json()) as {
      competition: Competition;
      publishReadiness?: CompetitionPublishReadiness;
    };
    setCompetition(data.competition);
    if (data.publishReadiness) {
      setPublishReadiness(data.publishReadiness);
    }
    // A successful read clears the unknown state whether or not the optional key came with it: the
    // flag records whether the last READ succeeded, not whether that read carried a new answer.
    // Assigning it only inside the branch above latched the shell — one failed read turned the flag
    // false, and from then on only a response carrying `publishReadiness` could turn it back.
    setReadinessIsKnown(true);
    const loadedTitle = data.competition.title;
    const loadedSlug = data.competition.slug;
    const loadedDescription = data.competition.description ?? "";
    const loadedGuidebookUrl = data.competition.guidebookUrl ?? "";
    const loadedLocation = data.competition.location ?? "";
    const loadedLocationCity = data.competition.locationCity ?? "";
    const loadedRegStart = toDateTimeInput(data.competition.registrationStartAt);
    const loadedEvtStart = toDateTimeInput(data.competition.eventStartAt);
    const loadedEvtEnd = toDateTimeInput(data.competition.eventEndAt);
    const loadedAllowCancellation = data.competition.allowCancellation ?? false;
    const loadedCutoffDays = data.competition.cancellationCutoffDays?.toString() ?? "";

    setTitle(loadedTitle);
    setSlug(loadedSlug);
    setDescription(loadedDescription);
    setGuidebookUrl(loadedGuidebookUrl);
    setCompetitionLocation(loadedLocation);
    setLocationCity(loadedLocationCity);
    setRegStart(loadedRegStart);
    setEvtStart(loadedEvtStart);
    setEvtEnd(loadedEvtEnd);
    setAllowCancellation(loadedAllowCancellation);
    setCutoffDays(loadedCutoffDays);

    setSavedSnapshot({
      title: loadedTitle,
      slug: loadedSlug,
      description: loadedDescription,
      guidebookUrl: loadedGuidebookUrl,
      location: loadedLocation,
      locationCity: loadedLocationCity,
      regStart: loadedRegStart,
      evtStart: loadedEvtStart,
      evtEnd: loadedEvtEnd,
      allowCancellation: loadedAllowCancellation,
      cutoffDays: loadedCutoffDays,
    });
    setCompetitionReadCount((count) => count + 1);
    setIsLoading(false);
  }, [competitionId, addToast]);

  // Reads the cabang wherever the publish control shows, and on the Jadwal step whose Linimasa shows
  // each cabang's dates, after each competition read and again when a step change brings either on
  // screen.
  const readsStoredCabang = showsPublishControl || activeStep === 3;
  useEffect(() => {
    if (!readsStoredCabang) return;
    let isCurrent = true;
    void readStoredCabang(competitionId).then((read) => {
      if (!isCurrent) return;
      if (read === null) {
        addToast({ type: "error", message: describePartLoadFailure("cabang") });
        return;
      }
      setStoredCabang(read);
    });
    return () => {
      isCurrent = false;
    };
  }, [readsStoredCabang, competitionId, competitionReadCount, addToast]);

  const endThrownReload = () => {
    addToast({ type: "error", message: REFUSAL_FALLBACK.load });
    setReadinessIsKnown(false);
    setIsLoading(false);
  };

  useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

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
        message: `Lomba berstatus ${getCompetitionStatusLabel(competition.status, "id")} tidak dapat diubah.`,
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
      title: "Draf terkunci",
      alert: true,
      body: <p>{HOST_CHECK_PENDING_LOCK_MESSAGE}</p>,
      actions: [{ label: "Mengerti", variant: "primary" }],
    });
    void load().catch(endThrownReload);
  };

  // Sends the main fields, or nothing for a published form without changes. A refusal shows its own
  // toast or modal. A request that throws escapes to saveCurrentStep.
  const saveMainFields = async (): Promise<MainFieldsSaveOutcome> => {
    if (timelineIsInvalid) {
      addToast({
        type: "error",
        message: outOfOrderScheduleSentence(timelineErrors.map(({ message }) => message).join(" ")),
      });
      return { status: "failed" };
    }
    const firstBrokenLock = brokenPublishLocks[0];
    if (firstBrokenLock !== undefined) {
      addToast({ type: "error", message: PUBLISH_LOCK_REASONS[firstBrokenLock] });
      return { status: "failed" };
    }
    if (isPublished && !isDirty) return { status: "unchanged" };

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

    if (isPublished && savedSnapshot) {
      const unchangedFields = {
        title: title === savedSnapshot.title,
        slug: slug === savedSnapshot.slug,
        description: description === savedSnapshot.description,
        location: competitionLocation === savedSnapshot.location,
        locationCity:
          cityOrNullOf(competitionLocation, locationCity) ===
          cityOrNullOf(savedSnapshot.location, savedSnapshot.locationCity),
        guidebookUrl: guidebookUrl.trim() === savedSnapshot.guidebookUrl.trim(),
        registrationStartAt: regStart === savedSnapshot.regStart,
        eventStartAt: evtStart === savedSnapshot.evtStart,
        eventEndAt: evtEnd === savedSnapshot.evtEnd,
        allowCancellation: allowCancellation === savedSnapshot.allowCancellation,
        cancellationCutoffDays:
          cutoffDays === savedSnapshot.cutoffDays &&
          allowCancellation === savedSnapshot.allowCancellation,
      };
      for (const [field, unchanged] of Object.entries(unchangedFields)) {
        if (unchanged) delete patch[field];
      }
    }

    const response = await sessionFetch(
      expectedUserId,
      `/api/v1/competitions/${encodeURIComponent(competitionId)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      },
    );

    if (!response.ok) {
      const { code, blockedFields } = await extractError(response);
      const invalidValueCopy =
        code === "competition_invalid_value" ? invalidValueCopyOf(blockedFields) : null;
      const message =
        invalidValueCopy ?? errorMessageFor(code, REFUSAL_COPY.save, REFUSAL_FALLBACK.save);
      if (code === "competition_host_check_pending") {
        showHostCheckLockRefusal();
        return { status: "failed" };
      }
      // A close that waits for a transfer is not a publish lock, so the modal says what to do
      // instead of naming locked fields and the unpublish route.
      if (code === "competition_close_waits_for_transfer_review") {
        openModal({
          title: "Perubahan belum dapat disimpan",
          alert: true,
          body: <p>{message}</p>,
          actions: [{ label: "Mengerti", variant: "primary" }],
        });
        return { status: "failed" };
      }
      // A post-publish blocked or immutable-field edit is surfaced in a modal naming the
      // offending field(s) and why, per the shared-primitive rule.
      if (code === "competition_post_publish_blocked" || code === "competition_field_immutable") {
        const fields = blockedFields ?? [];
        openModal({
          title:
            code === "competition_field_immutable"
              ? "Bidang tidak dapat diubah"
              : "Perubahan ditolak",
          alert: true,
          body: (
            <div className="stack-sm">
              <p>
                {code === "competition_field_immutable"
                  ? "Bidang berikut tidak dapat diubah setelah lomba diterbitkan:"
                  : "Perubahan berikut tidak dapat disimpan setelah lomba terbit:"}
              </p>
              <ul>
                {fields.map((f) => (
                  <li key={f}>{getCompetitionFieldLabel(f)}</li>
                ))}
              </ul>
              <p className="form-help">
                Untuk mengubah bidang ini, batalkan publikasi lomba terlebih dahulu (ini akan
                membatalkan semua pendaftaran yang ada).
              </p>
            </div>
          ),
          actions: [{ label: "Mengerti", variant: "primary" }],
        });
        addToast({ type: "error", message });
        return { status: "failed" };
      }
      addToast({ type: "error", message });
      return { status: "failed" };
    }

    return { status: "saved", sentSnapshot };
  };

  // Saves each part of this step that has unsaved changes, in the order of orderedPartKeys, and
  // stops at the first that fails, naming it.
  const saveChangedParts = async (): Promise<boolean> => {
    for (const key of orderedPartKeys(editorParts)) {
      const part = editorParts[key];
      if (!part?.isDirty) continue;
      const result = await part.save();
      if (!result.ok) {
        // The editors resolve the refusal code to this shared sentence, so the sentence marks it.
        if (result.errorMessage === HOST_CHECK_PENDING_LOCK_MESSAGE) {
          showHostCheckLockRefusal();
          return false;
        }
        const partLabel = part.label ?? labelOfBasePart(key);
        addToast({
          type: "error",
          message: describePartSaveFailure(partLabel, result.errorMessage),
        });
        return false;
      }
    }
    return true;
  };

  // Saves the main fields, then each changed part of this step. Resolves to the main form values
  // now saved when everything saved, and to null when anything failed, with the failure already
  // shown.
  const saveCurrentStep = async (): Promise<FormSnapshot | null> => {
    setIsSubmitting(true);
    try {
      const mainOutcome = await saveMainFields();
      if (mainOutcome.status === "failed") return null;
      if (mainOutcome.status === "saved") {
        // The step change restores savedSnapshot, so it must hold what was just saved.
        // load() waits until every part has saved: its skeleton unmounts the parts and would drop
        // what is typed in them.
        setSavedSnapshot(mainOutcome.sentSnapshot);
      }
      const partsSaved = await saveChangedParts();
      if (!partsSaved) return null;
      addToast({ type: "success", message: "Perubahan tersimpan." });
      void load().catch(endThrownReload);
      if (mainOutcome.status === "unchanged") return currentSnapshot();
      return mainOutcome.sentSnapshot;
    } catch {
      addToast({ type: "error", message: NETWORK_ERROR_MESSAGE });
      return null;
    } finally {
      setIsSubmitting(false);
    }
  };

  const reportFieldsInError = () => {
    const fieldCount = findInvalidFields(stepFieldsRef.current).length;
    if (fieldCount === 0) return;
    setInvalidFieldsMessage(`Periksa ${fieldCount} isian`);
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
    if (isSubmitting || timelineIsInvalid || partsBlockSave) return "skipped";
    if (stepFormRef.current && !stepFormRef.current.checkValidity()) return "skipped";
    try {
      const mainOutcome = await saveMainFields();
      if (mainOutcome.status === "failed") return "failed";
      if (mainOutcome.status === "saved") setSavedSnapshot(mainOutcome.sentSnapshot);
      const partsSaved = await saveChangedParts();
      return partsSaved ? "saved" : "failed";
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
  const autosave = useDraftAutosave({
    enabled: autosaveIsOn,
    hasUnsavedChanges,
    editKey: `${JSON.stringify(currentSnapshot())}:${editCount}`,
    save: autosaveCurrentStep,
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
    begin("Menyimpan lomba…");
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
      { message: "Menyimpan lomba…" },
    );

  // Resolves to whether the press went through: the competition published, or a host check opened.
  const publishCompetition = async (): Promise<boolean> => {
    if (publishIsBlocked) {
      // The client's own reasons first: they are the ones this shell can see and the user can act
      // on here. If only the server is refusing, say what it said.
      addToast({
        type: "error",
        message: clientPublishIsBlocked
          ? timelineIsInvalid
            ? outOfOrderScheduleSentence(timelineErrors.map(({ message }) => message).join(" "))
            : hasUnsavedChanges
              ? UNSAVED_PUBLISH_REASON
              : missingPublishFields.length > 0
                ? missingFieldsPublishReason(missingPublishFields)
                : FEE_CONSENT_REQUIRED_REASON
          : (serverPublishReasons[0]?.text ?? "Lomba belum dapat diterbitkan saat ini."),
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
        body: JSON.stringify(
          feeConsentBodyOf(feeConsentIsRequired ? feeConsent : null, paidCabang),
        ),
      });
      if (!response.ok) {
        const { code, failures, pendingCompetitionTitle } = await extractError(response);
        addToast({
          type: "error",
          message: resolveSessionMismatchMessage(
            code,
            resolvePublishRefusalToastText(
              code,
              failures,
              pendingCompetitionTitle,
              storedCabang.length,
              "id",
            ),
          ),
        });
        // The refusal may name a reason newer than the readiness on screen.
        if (activeStep === COMPETITION_STEP_COUNT) void load().catch(endThrownReload);
        return false;
      }
      // A 202 is the host check the press opened instead of publishing.
      if (response.status === 202) {
        const consentCarried = await readConsentCarried(response);
        addToast({ type: "success", message: HOST_CHECK_SENT_TOAST_TEXT });
        if (paidCabang.length > 0 && !consentCarried) {
          addToast({ type: "info", message: HOST_CHECK_SENT_WITHOUT_CONSENT_TEXT });
        }
        return true;
      }
      addToast({ type: "success", message: "Lomba diterbitkan." });
      return true;
    } catch {
      addToast({ type: "error", message: NETWORK_ERROR_MESSAGE });
      return false;
    } finally {
      setIsSubmitting(false);
      setIsPublishing(false);
    }
  };

  const onPublish = async () => {
    const pressed = await publishCompetition();
    if (pressed) void load();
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
      { message: "Menerbitkan lomba…" },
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
    begin("Membuka langkah sebelumnya…");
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
      begin("Membuka bagian lomba…");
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
  useEffect(() => {
    if (isShowingSkeleton || hasShownAddressedCard.current) return;
    hasShownAddressedCard.current = true;
    const addressedCardId = window.location.hash.slice(1);
    if (addressedCardId === "") return;
    document.getElementById(addressedCardId)?.scrollIntoView({ block: "start" });
  }, [isShowingSkeleton]);

  if (isShowingSkeleton) {
    return (
      <main className="page-shell app-page competition-form-page">
        <div className="stack-md" aria-label="Memuat formulir lomba">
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
          title="Lomba tidak ditemukan"
          description="Formulir lomba tidak dapat dimuat."
          action={{
            label: "Kembali ke daftar",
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
      <FormLabelText required>Judul</FormLabelText>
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
          Slug
        </label>
        {isPublished ? (
          <PublishLockHint id="slug-lock" field="slug" brokenLocks={brokenPublishLocks} />
        ) : (
          <InfoHint text="Gunakan huruf kecil, angka, dan tanda hubung." />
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
      <FormLabelText optional>Deskripsi</FormLabelText>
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
          Tautan buku panduan
        </label>
        <InfoHint text={GUIDEBOOK_LINK_HINT} />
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
  const isMissingField = (label: string) => missingPublishFields.includes(label);
  const sectionLinksByStep: Record<CompetitionStep, EditSectionLink[]> = {
    1: [
      {
        id: "informasi-utama",
        label: "Informasi utama",
        isMissing: isMissingField("Judul"),
      },
      ...(initialImages !== undefined
        ? [{ id: "dokumen-kompetisi", label: "Dokumen lomba", isMissing: false }]
        : []),
      ...(showsContactEditor
        ? [{ id: CONTACT_SECTION_ID, label: CONTACT_TERM, isMissing: contactIsMissing }]
        : []),
    ],
    2: [
      { id: "lokasi", label: "Lokasi", isMissing: isMissingField("Lokasi") },
      { id: "cabang-lomba", label: "Cabang lomba", isMissing: false },
      { id: "kelayakan", label: "Kelayakan", isMissing: false },
      { id: "dokumen-peserta", label: "Dokumen peserta", isMissing: false },
    ],
    3: [{ id: "tahapan", label: "Linimasa", isMissing: stepsWithMissingFields.has(3) }],
    4: [
      { id: "pembatalan", label: "Pembatalan", isMissing: false },
      { id: "biaya-pendaftaran", label: "Biaya pendaftaran", isMissing: false },
    ],
    5: [
      { id: "ringkasan", label: "Ringkasan", isMissing: false },
      ...(feeConsentIsRequired
        ? [{ id: "persetujuan-biaya", label: "Persetujuan biaya", isMissing: feeConsentIsMissing }]
        : []),
      { id: "pedoman-kompetisi", label: "Pedoman lomba", isMissing: false },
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
  const contactSummaryRows = getContactSummaryRows(savedContacts, contactIsMissing);
  const summaryRowsOf = (summaryStep: SectionStep): SummaryRow[] => {
    const rows = SUMMARY_ROWS_BY_STEP[summaryStep](formValues, cabangTitles);
    return summaryStep === 1 ? [...rows, ...contactSummaryRows] : rows;
  };
  const stepSummarySections = SECTION_STEPS.map((summaryStep) => (
    <StepSummarySection
      key={summaryStep}
      step={summaryStep}
      rows={summaryRowsOf(summaryStep)}
      editHref={getCompetitionStepHref(institutionSlug, savedCompetitionSlug, summaryStep)}
    />
  ));

  const isDraftStep = activeStep !== null && isDraft;
  const statusPill = (
    <span
      className="status-badge"
      data-status={getCompetitionHeaderPillTone({ status: competition.status, isCancelled })}
    >
      {isCancelled ? "Dibatalkan" : getCompetitionStatusLabel(competition.status, "id")}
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
        <strong>{missingPublishFields.length}</strong> isian wajib belum diisi
      </BarNote>
    ) : null;
  // Step 5 counts the missing fields only when they are all that blocks publishing. Its notice
  // above the cards names every reason.
  const reviewBarNote = !publishIsBlocked ? null : onlyMissingFieldsBlockPublishing ? (
    missingFieldsBarNote
  ) : (
    <BarNote>Belum bisa diterbitkan</BarNote>
  );

  // Steps 1 and 4 save as the author types, so Keluar saves only what is still waiting and leaves.
  // Steps 2 and 3 save on Simpan dan keluar. Step 5 has nothing to save before Terbitkan and only
  // leaves.
  const draftStepBarStart =
    activeStep === COMPETITION_STEP_COUNT ? (
      <EditBarLeaveControl icon="door-open" label="Keluar" href={listHref} />
    ) : (
      <>
        <EditBarLeaveControl
          icon="door-open"
          label={autosaveIsOn ? "Keluar" : "Simpan dan keluar"}
          onClick={onSaveAndExit}
          loading={pendingStepAction === "exit"}
          disabled={isSubmitting || isHostCheckPending}
        />
        {autosaveIsOn ? <AutosaveStatus state={autosave.state} /> : null}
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
        Kembali
      </Button>
    ) : null;
  const draftStepBarEnd =
    activeStep === COMPETITION_STEP_COUNT ? (
      <>
        {reviewBarNote}
        {previousStepButton}
        <Button
          type="button"
          onClick={onPublishAndOpenManagement}
          loading={isPublishing}
          disabled={isSubmitting || publishIsBlocked || !publishControl.pressable}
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
          Lanjut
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
        label={`Kembali ke ${competition.title}`}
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
            Simpan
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
        label={`Kembali ke ${competition.title}`}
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
          Simpan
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
      label: "Pendaftaran mulai",
      value: regStart,
      onChange: setRegStart,
      required: true,
      error: null,
      isInvalid: false,
      lockHint: null,
      lockError: null,
      lockId: null,
    },
    {
      key: "eventStart",
      label: "Acara mulai",
      value: evtStart,
      onChange: setEvtStart,
      required: true,
      min: eventStartFloor || undefined,
      max: evtEnd || undefined,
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
      label: "Acara berakhir",
      value: evtEnd,
      onChange: setEvtEnd,
      required: true,
      min: evtStart || undefined,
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
  const cabangInOrder = [...storedCabang].sort((first, second) => first.position - second.position);
  const cabangDatesOf = (pick: (cabang: StoredCabang) => StoredCabang["registrationEnd"]) =>
    cabangInOrder.flatMap((cabang) => {
      const dateAndTime = pick(cabang);
      return dateAndTime ? [{ cabangTitle: cabang.title, ...dateAndTime }] : [];
    });
  const schedule: CompetitionSchedule = {
    mainPoints: scheduleMainPoints,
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
    `Perubahan yang memengaruhi peserta akan mengirim notifikasi.${
      activeStepHasMissingField ? ` ${MISSING_REQUIRED_FIELD_SENTENCE}` : ""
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
              {ORGANIZER_COMPETITION_FROZEN_MESSAGE}
            </Feedback>
          ) : null}
          {isHostCheckPending ? (
            <Feedback tone="info" id="competition-host-check-lock-note">
              {HOST_CHECK_PENDING_LOCK_NOTE}
            </Feedback>
          ) : null}
          <p role="status" className="sr-only">
            {invalidFieldsMessage}
          </p>

          {isDraftStep && activeStep === COMPETITION_STEP_COUNT && publishIsBlocked ? (
            <Feedback
              tone="warning"
              lead="Draf belum bisa diterbitkan."
              className="publish-reasons-notice"
            >
              <ul className="publish-reasons-list">
                {publishReasons.map((reason) => (
                  <li key={reason.key}>
                    {reason.key === "missing-fields" ? (
                      <MissingFieldsLine
                        fieldLabels={missingPublishFields}
                        hrefOf={(label) =>
                          `${getCompetitionStepHref(
                            institutionSlug,
                            savedCompetitionSlug,
                            stepOfMissingField(label),
                          )}#${MISSING_FIELD_SECTION_IDS[label] ?? ""}`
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
                disabled={isSubmitting || isFrozen || isHostCheckPending}
              >
                {showsStep(1) ? (
                  <section className="content-section" id="informasi-utama">
                    <div className="section-heading">
                      <div>
                        <h2>Informasi utama</h2>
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
                      onSaved={() => {
                        setReaderSaveCount((count) => count + 1);
                        void load();
                      }}
                      posterPart={
                        <CompetitionImageSection
                          competitionId={competitionId}
                          apiBasePath={COMPETITION_IMAGE_API_BASE_PATH}
                          heading={HOSTED_POSTER_HEADING}
                          helpText={HOSTED_POSTER_HELP_TEXT}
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
                          Lokasi
                          {isDraft ? (
                            <>
                              <span className="form-label-marker" aria-hidden="true">
                                {" *"}
                              </span>
                              <span className="sr-only"> (wajib)</span>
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
                          label="Lokasi"
                          id="competition-location"
                          value={competitionLocation}
                          required={isDraft}
                          placeholder="Pilih lokasi"
                          options={[...COMPETITION_LOCATION_OPTIONS]}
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
                        <FormLabelText required>Kota</FormLabelText>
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
                    <legend className="sr-only">Kebijakan pembatalan peserta</legend>
                    <div className="section-heading">
                      <span className="form-label-row">
                        <h2>Kebijakan pembatalan peserta</h2>
                        {cancellationRightIsLocked ? (
                          <InfoHint
                            id="allow-cancellation-lock"
                            text={CANCELLATION_SECTION_LOCK_REASON}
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
                        Izinkan peserta membatalkan pendaftaran sendiri
                      </CheckboxField>
                      {allowCancellation ? (
                        <div className="form-field cancellation-cutoff-field">
                          <FormLabel htmlFor="cancellation-cutoff" required>
                            Batas pembatalan
                          </FormLabel>
                          <FormInputWithUnit
                            id="cancellation-cutoff"
                            unit="hari sebelum acara mulai"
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
            <div id="ringkasan" className="competition-edit-cards">
              {stepSummarySections}
            </div>
          ) : null}

          <CompetitionEditorPartsContext.Provider value={reportEditorPart}>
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
                    Persetujuan biaya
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

const AUTOSAVE_STATUS_TEXT: Record<AutosaveState, string> = {
  idle: "",
  saving: "Menyimpan…",
  saved: "Tersimpan",
  failed: "Gagal menyimpan",
};

// What the autosave of a draft step is doing, read out as it changes.
function AutosaveStatus({ state }: { state: AutosaveState }) {
  return (
    <span className="edit-bar-autosave" role="status" data-state={state}>
      {AUTOSAVE_STATUS_TEXT[state]}
    </span>
  );
}
