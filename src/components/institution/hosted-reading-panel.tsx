"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, ChoiceCard, FormError, InfoHint, UploadProgressBar } from "@/components/ui";
import {
  useModal,
  useModalMainActionDisabled,
  useModalMainActionLabel,
  useModalTask,
  useToast,
  type ModalOutcome,
} from "@/components/ui/primitives";
import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import { toCategoryValues } from "@/components/reposts/repost-form-initial-values";
import {
  documentRefusalOf,
  NOTHING_FOUND_MESSAGE,
  ReadingSourceFields,
  ReadingStartRow,
  requestReading,
  uploadReadingDocument,
  WEBSITE_FIELD_KEY,
  type ReadingRoute,
} from "@/components/reposts/repost-reading-control";
import {
  checkRowsOf,
  IMAGE_CUT_OFF_LINE,
  type CheckRow,
} from "@/components/reposts/repost-reading-check-rows";
import {
  feeOf,
  joinParts,
  leftOutImageLineOf,
  longDateOf,
  ReadingCheckRowView,
  ReadingRowView,
  websiteSkipLineOf,
  type ReadingRowDisplay,
} from "@/components/reposts/repost-reading-panel";
import {
  emptyHostedCabang,
  fromHostedCategoryResponse,
  toHostedCategoriesRequestBody,
  type HostedCabangValues,
} from "@/components/institution/competition-cabang-values";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import {
  formatContactPhone,
  MAX_COMPETITION_CONTACTS,
  type CompetitionContactView,
} from "@/lib/competitions/competition-contacts";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWib } from "@/lib/dates/date-format";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import type { HostedCategoryInput } from "@/server/competitions/hosted-cabang-fields";
import { HOSTED_CABANG_CHECK_FIELDS } from "@/server/competitions/hosted-reading-check-fields";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type {
  HostedCompetitionProposal,
  HostedProposal,
} from "@/server/competitions/hosted-reading-proposal";
import type { HostedReadingResult } from "@/server/competitions/hosted-reading-service";

// The guidebook link field, on the start screen of Buat lomba and on Langkah 1.
export const GUIDEBOOK_LINK_HINT =
  "Tautan ke buku panduan lomba. Lombakita tidak menyimpan berkasnya.";

// The refusal of a guidebook link that is not a whole http or https address without spaces, on
// the same two screens. The server refuses all of them with one code and one field.
export const GUIDEBOOK_LINK_SCHEME_MESSAGE =
  "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.";

const HEADING_ID = "hosted-reading-heading";
const READ_BUTTON_LABEL = "Isian AI";
const SAVE_BUTTON_LABEL = "Simpan yang dipilih";
const NEXT_PAGE_LABEL = "Berikutnya";
const PREVIOUS_PAGE_LABEL = "Sebelumnya";
const DISMISS_LABEL = "Abaikan";
const RESULT_TITLE = "Hasil baca";
const RESULT_FORM_ID = "hosted-reading-result";
const COMPETITION_GROUP = "Data lomba";
const CONTACTS_GROUP = "Kontak panitia";
const NEW_CABANG_CHOICE = "Tambahkan sebagai cabang baru";
const EXISTING_CABANG_CHOICE = "Isi cabang yang sudah ada";

const COMPETITION_SAVED = "Data lomba tersimpan.";
const CABANG_SAVED = "Cabang tersimpan.";
const CONTACTS_SAVED = "Kontak tersimpan.";

const READING_API_BASE_PATH = "/api/v1/competitions";
const DOCUMENT_INPUT_ID = "hosted-reading-document";

const COMPETITION_SAVE_FALLBACK = "Perubahan gagal disimpan. Coba lagi.";

const SAVE_REFUSAL_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_host_check_pending: HOST_CHECK_PENDING_LOCK_MESSAGE,
};

type CompetitionField = keyof HostedCompetitionProposal;

const COMPETITION_ROWS: ReadonlyArray<{ field: CompetitionField; label: string }> = [
  { field: "title", label: REPOST_FIELD_LABELS.title },
  { field: "description", label: REPOST_FIELD_LABELS.description },
  { field: "location", label: REPOST_FIELD_LABELS.location },
  { field: "locationCity", label: REPOST_FIELD_LABELS.locationCity },
  { field: "guidebookUrl", label: REPOST_FIELD_LABELS.guidebookUrl },
  { field: "registrationStartAt", label: REPOST_FIELD_LABELS.registrationStartDate },
  { field: "eventStartAt", label: REPOST_FIELD_LABELS.eventStartDate },
  { field: "eventEndAt", label: REPOST_FIELD_LABELS.eventEndDate },
];

const COMPETITION_DATE_FIELDS: readonly CompetitionField[] = [
  "registrationStartAt",
  "eventStartAt",
  "eventEndAt",
];

export type HostedCurrentValues = Record<CompetitionField, string>;

type CabangField =
  | "title"
  | "registrationEnd"
  | "submissionDeadline"
  | "resultAnnouncement"
  | "audience"
  | "mode"
  | "minTeamSize"
  | "maxTeamSize"
  | "fee"
  | "topics"
  | "description";

type DateAndTimeValue = { date: string; time: string | null } | null;

// The shown dates are strings, so no-break spaces keep a date and "pukul" with its time on one line.
// A break may still fall between a date and its "pukul".
const withNoBreakSpaces = (text: string): string => text.replaceAll(" ", "\u00a0");

const dateAndTimeLineOf = (value: NonNullable<DateAndTimeValue>): string => {
  const date = withNoBreakSpaces(longDateOf(value.date));
  if (value.time === null) return date;
  return `${date} pukul\u00a0${value.time}`;
};

type ProposedRow = { key: string; display: ReadingRowDisplay };

const competitionLinesOf = (field: CompetitionField, value: string): string[] => {
  if (COMPETITION_DATE_FIELDS.includes(field))
    return [withNoBreakSpaces(formatWib(value, "longDate"))];
  if (field === "location") return [getCompetitionLocationLabel(value) || value];
  return [value];
};

const competitionRowsOf = (
  proposal: HostedCompetitionProposal,
  current: HostedCurrentValues,
): ProposedRow[] =>
  COMPETITION_ROWS.flatMap(({ field, label }) => {
    const value = proposal[field];
    if (value === undefined) return [];
    const display = {
      label,
      lines: competitionLinesOf(field, value),
      needsCheck: field === "guidebookUrl",
      replacesCurrent: current[field] !== "",
    };
    return [{ key: `competition:${field}`, display }];
  });

// A row that would replace a saved value starts unticked, and a row that fills an empty one ticked.
const initiallyUntickedRowsOf = (
  proposal: HostedCompetitionProposal,
  current: HostedCurrentValues,
): Record<string, boolean> => {
  const replacingRows = competitionRowsOf(proposal, current).filter(
    (row) => row.display.replacesCurrent,
  );
  return Object.fromEntries(replacingRows.map((row) => [row.key, true]));
};

const contactRowsOf = (contacts: HostedProposal["contacts"]): ProposedRow[] =>
  contacts.map((contact, position) => ({
    key: `contact:${position}`,
    display: {
      label: contact.name,
      lines: [joinParts(contact.roleLabel, formatContactPhone(contact.phone))],
      needsCheck: true,
      replacesCurrent: false,
    },
  }));

const cabangRowOf = (
  position: number,
  field: CabangField,
  label: string,
  lines: string[],
): ProposedRow => ({
  key: `cabang:${position}:${field}`,
  display: { label, lines, needsCheck: false, replacesCurrent: false },
});

const cabangRowsOf = (cabang: HostedCategoryInput, position: number): ProposedRow[] => {
  const labels = REPOST_CATEGORY_FIELD_LABELS;
  const values = toCategoryValues(cabang);
  const rows: ProposedRow[] = [];
  if (cabang.title !== "") rows.push(cabangRowOf(position, "title", labels.title, [cabang.title]));
  if (cabang.registrationEnd !== null) {
    const line = dateAndTimeLineOf(cabang.registrationEnd);
    rows.push(cabangRowOf(position, "registrationEnd", labels.registrationEnd, [line]));
  }
  if (cabang.submissionDeadline !== null) {
    const line = dateAndTimeLineOf(cabang.submissionDeadline);
    rows.push(cabangRowOf(position, "submissionDeadline", labels.submissionDeadline, [line]));
  }
  if (cabang.resultAnnouncement !== null) {
    const line = dateAndTimeLineOf(cabang.resultAnnouncement);
    rows.push(cabangRowOf(position, "resultAnnouncement", labels.resultAnnouncement, [line]));
  }
  if (cabang.audience.length > 0) {
    rows.push(
      cabangRowOf(position, "audience", labels.audience, [formatAudienceLabels(cabang.audience)]),
    );
  }
  if (cabang.mode !== null) {
    rows.push(cabangRowOf(position, "mode", labels.mode, [getCompetitionModeLabel(cabang.mode)]));
  }
  if (cabang.minTeamSize !== null) {
    rows.push(
      cabangRowOf(position, "minTeamSize", labels.minTeamSize, [String(cabang.minTeamSize)]),
    );
  }
  if (cabang.maxTeamSize !== null) {
    rows.push(
      cabangRowOf(position, "maxTeamSize", labels.maxTeamSize, [String(cabang.maxTeamSize)]),
    );
  }
  const fee = feeOf(values);
  if (fee !== null) rows.push(cabangRowOf(position, "fee", labels.feeState, [fee]));
  if (cabang.topics.length > 0) {
    const topicNames = cabang.topics.map((topic) => getCompetitionTopicLabel(topic)).join(", ");
    rows.push(cabangRowOf(position, "topics", labels.topics, [topicNames]));
  }
  if (cabang.description !== null && cabang.description !== "") {
    rows.push(cabangRowOf(position, "description", labels.description, [cabang.description]));
  }
  return rows;
};

// What a ticked field of a proposed cabang sets on the editor's cabang values.
const cabangPatchOf = (
  cabang: HostedCategoryInput,
  fields: ReadonlySet<CabangField>,
): Partial<HostedCabangValues> => {
  const values = toCategoryValues(cabang);
  const patch: Partial<HostedCabangValues> = {};
  if (fields.has("title")) Object.assign(patch, { title: values.title, titleEdited: true });
  if (fields.has("registrationEnd")) {
    patch.registrationEndDate = values.registrationEndDate;
    patch.registrationEndTime = values.registrationEndTime;
  }
  if (fields.has("submissionDeadline")) {
    patch.submissionDate = values.submissionDate;
    patch.submissionTime = values.submissionTime;
  }
  if (fields.has("resultAnnouncement")) {
    patch.resultAnnouncementDate = cabang.resultAnnouncement?.date ?? "";
    patch.resultAnnouncementTime = cabang.resultAnnouncement?.time ?? "";
  }
  if (fields.has("audience")) patch.audience = values.audience;
  if (fields.has("mode")) patch.mode = values.mode;
  if (fields.has("minTeamSize")) patch.minTeamSize = values.minTeamSize;
  if (fields.has("maxTeamSize")) patch.maxTeamSize = values.maxTeamSize;
  if (fields.has("fee")) {
    patch.feeState = values.feeState;
    patch.feeWaves = values.feeWaves;
  }
  if (fields.has("topics")) patch.topics = values.topics;
  if (fields.has("description")) patch.description = values.description;
  return patch;
};

// A published competition's pop-up offers no cabang, so the checks of a cabang field have no row.
const visibleChecksOf = (checks: ReadingCheck[], isPublished: boolean): ReadingCheck[] =>
  isPublished
    ? checks.filter((check) => !HOSTED_CABANG_CHECK_FIELDS.includes(check.field))
    : checks;

const refusalCodeOf = async (response: Response): Promise<string | null> => {
  try {
    const body = (await response.json()) as { error?: { code?: unknown } };
    return typeof body.error?.code === "string" ? body.error.code : null;
  } catch {
    return null;
  }
};

const saveRefusalTextOf = async (response: Response, fallback: string): Promise<string> =>
  errorMessageFor(await refusalCodeOf(response), SAVE_REFUSAL_COPY, fallback);

// The note of a saved part is a line to show after its success, for what the save left out.
type PartResult = { ok: true; note?: string } | { ok: false; message: string };

type TickedChoices = {
  proposal: HostedProposal;
  isTicked: (key: string) => boolean;
  isFilledInto: (cabangPosition: number) => boolean;
};

const tickedCompetitionBody = (choices: TickedChoices): Record<string, string> => {
  const body: Record<string, string> = {};
  for (const { field } of COMPETITION_ROWS) {
    const value = choices.proposal.competition[field];
    if (value !== undefined && choices.isTicked(`competition:${field}`)) body[field] = value;
  }
  return body;
};

const tickedCabangFieldsOf = (choices: TickedChoices, position: number): Set<CabangField> => {
  const prefix = `cabang:${position}:`;
  const fields = new Set<CabangField>();
  for (const row of cabangRowsOf(
    choices.proposal.cabang[position] as HostedCategoryInput,
    position,
  )) {
    if (choices.isTicked(row.key)) fields.add(row.key.slice(prefix.length) as CabangField);
  }
  return fields;
};

const tickedContactsOf = (choices: TickedChoices): HostedProposal["contacts"] =>
  choices.proposal.contacts.filter((_, position) => choices.isTicked(`contact:${position}`));

type SaveRoute = { expectedUserId: string; competitionId: string };

const saveCompetitionFields = async (
  route: SaveRoute,
  body: Record<string, string>,
): Promise<PartResult> => {
  const response = await sessionFetch(
    route.expectedUserId,
    `${READING_API_BASE_PATH}/${encodeURIComponent(route.competitionId)}`,
    jsonRequest("PATCH", body),
  );
  if (response.ok) return { ok: true };
  return { ok: false, message: await saveRefusalTextOf(response, COMPETITION_SAVE_FALLBACK) };
};

type CategoriesAnswer = { categories: HostedCategoryResponse[]; locked: boolean };

const loadCategories = async (competitionId: string): Promise<HostedCategoryResponse[] | null> => {
  const response = await fetch(
    `${READING_API_BASE_PATH}/${encodeURIComponent(competitionId)}/categories`,
    {
      cache: "no-store",
      credentials: "include",
    },
  );
  if (!response.ok) return null;
  return ((await response.json()) as CategoriesAnswer).categories;
};

// The editor's cabang list after the ticked fields: the first group fills the one existing cabang
// when it was told to, and every other group is appended as a new cabang.
const cabangListAfter = (
  existing: HostedCabangValues[],
  choices: TickedChoices,
): HostedCabangValues[] => {
  const next = [...existing];
  choices.proposal.cabang.forEach((cabang, position) => {
    const fields = tickedCabangFieldsOf(choices, position);
    if (fields.size === 0) return;
    const patch = cabangPatchOf(cabang, fields);
    const fillsExisting = position === 0 && choices.isFilledInto(0) && next[0] !== undefined;
    if (fillsExisting) {
      next[0] = { ...(next[0] as HostedCabangValues), ...patch };
      return;
    }
    next.push({ ...emptyHostedCabang(), ...patch });
  });
  return next;
};

const saveCabangFields = async (
  route: SaveRoute,
  choices: TickedChoices,
  language: AppLanguage,
): Promise<PartResult> => {
  const fallback = wordsIn(BRANCH_EDITOR_WORDS, language).several.saveFallback;
  const stored = await loadCategories(route.competitionId);
  if (stored === null) return { ok: false, message: fallback };
  const next = cabangListAfter(stored.map(fromHostedCategoryResponse), choices);
  const response = await sessionFetch(
    route.expectedUserId,
    `${READING_API_BASE_PATH}/${encodeURIComponent(route.competitionId)}/categories`,
    jsonRequest("PUT", toHostedCategoriesRequestBody(next)),
  );
  if (response.ok) return { ok: true };
  const refusal = await toRefusal(response, fallback, undefined, language);
  return { ok: false, message: refusal.message };
};

const loadContacts = async (competitionId: string): Promise<CompetitionContactView[] | null> => {
  const response = await fetch(
    `${READING_API_BASE_PATH}/${encodeURIComponent(competitionId)}/contacts`,
    {
      cache: "no-store",
      credentials: "include",
    },
  );
  if (!response.ok) return null;
  return ((await response.json()) as { contacts: CompetitionContactView[] }).contacts;
};

const contactsNotAddedNoteOf = (count: number): string =>
  `${count} kontak tidak ditambahkan karena sudah ada atau melebihi ${MAX_COMPETITION_CONTACTS}.`;

const saveContacts = async (
  route: SaveRoute,
  choices: TickedChoices,
  language: AppLanguage,
): Promise<PartResult> => {
  const fallback = wordsIn(COMPETITION_SECTION_WORDS, language).contacts.saveFallback;
  const saved = await loadContacts(route.competitionId);
  if (saved === null) return { ok: false, message: fallback };
  const savedNumbers = new Set(saved.map((contact) => contact.phone));
  const ticked = tickedContactsOf(choices);
  const newContacts = ticked.filter((contact) => !savedNumbers.has(contact.phone));
  const added = newContacts.slice(0, MAX_COMPETITION_CONTACTS - saved.length);
  const notAddedCount = ticked.length - added.length;
  const note = notAddedCount > 0 ? contactsNotAddedNoteOf(notAddedCount) : undefined;
  if (added.length === 0) return { ok: true, note };

  const rows = [...saved, ...added].map((contact) => ({
    name: contact.name,
    phone: formatContactPhone(contact.phone),
    roleLabel: contact.roleLabel,
  }));
  const response = await sessionFetch(
    route.expectedUserId,
    `${READING_API_BASE_PATH}/${encodeURIComponent(route.competitionId)}/contacts`,
    jsonRequest("PUT", { contacts: rows }),
  );
  if (response.ok) return { ok: true, note };
  return { ok: false, message: await saveRefusalTextOf(response, fallback) };
};

type ReadingOpen = {
  result: HostedReadingResult;
  // The cabang the draft held when the reading arrived, to offer filling the only one.
  storedCabangCount: number;
};

type HostedReadingPanelProps = {
  competitionId: string;
  expectedUserId: string;
  isPublished: boolean;
  // Open at once, as after the create screen's reader button.
  startsOpen: boolean;
  // Frozen, or a host check is pending: the reader stays visible and cannot start.
  isReadOnly: boolean;
  currentValues: HostedCurrentValues;
  onSaved: () => void;
  // The posters, drawn first in the section because the reading reads them too.
  posterPart?: ReactNode;
};

// One section for everything a reading reads: the posters, a guidebook document and a website.
// Isian AI proposes values, which open in a pop-up, a page per group, for the organizer to keep or
// leave out. Nothing is written before the press of Simpan yang dipilih.
export function HostedReadingPanel({
  competitionId,
  expectedUserId,
  isPublished,
  startsOpen,
  isReadOnly,
  currentValues,
  onSaved,
  posterPart,
}: HostedReadingPanelProps) {
  const language = useLanguage();
  const documentsHeading = useWords(COMPETITION_EDITOR_WORDS).sections.documents;
  const documentsWords = useWords(COMPETITION_SECTION_WORDS).documentsPart;
  const { addToast } = useToast();
  const { openModal } = useModal();
  const documentInputRef = useRef<HTMLInputElement>(null);
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [fieldErrors, setFieldErrors] = useState<RepostFieldErrors>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  const [isReading, setIsReading] = useState(false);
  const documentProgress = useUploadProgress();
  const readingNumber = useRef(0);

  const route: ReadingRoute = {
    expectedUserId,
    apiBasePath: READING_API_BASE_PATH,
    competitionId,
  };

  const chooseDocument = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (file === null) return;
    const documentRefusal = documentRefusalOf(file);
    setRefusal(documentRefusal);
    setDocumentFile(documentRefusal === null ? file : null);
  };

  const changeWebsiteUrl = (value: string) => {
    setWebsiteUrl(value);
    setFieldErrors({});
  };

  // Competition, then cabang, then contacts, stopping at the first refusal, which the pop-up shows.
  // A part with nothing ticked is skipped.
  const saveTicked = async (
    reading: ReadingOpen,
    unticked: Record<string, boolean>,
    cabangChoice: "new" | "existing",
  ): Promise<ModalOutcome> => {
    const choices: TickedChoices = {
      proposal: reading.result.proposal,
      isTicked: (key) => !unticked[key],
      isFilledInto: (cabangPosition) =>
        cabangPosition === 0 && cabangChoice === "existing" && reading.storedCabangCount === 1,
    };
    const saveRoute: SaveRoute = { expectedUserId, competitionId };
    const competitionBody = tickedCompetitionBody(choices);
    const cabangIsTicked =
      !isPublished &&
      choices.proposal.cabang.some((_, at) => tickedCabangFieldsOf(choices, at).size > 0);
    const parts: Array<{ isTicked: boolean; saved: string; save: () => Promise<PartResult> }> = [
      {
        isTicked: Object.keys(competitionBody).length > 0,
        saved: COMPETITION_SAVED,
        save: () => saveCompetitionFields(saveRoute, competitionBody),
      },
      {
        isTicked: cabangIsTicked,
        saved: CABANG_SAVED,
        save: () => saveCabangFields(saveRoute, choices, language),
      },
      {
        isTicked: tickedContactsOf(choices).length > 0,
        saved: CONTACTS_SAVED,
        save: () => saveContacts(saveRoute, choices, language),
      },
    ];
    let savedAnything = false;
    try {
      for (const part of parts) {
        if (!part.isTicked) continue;
        const result = await part.save();
        if (!result.ok) return { ok: false, message: result.message };
        addToast({ type: "success", message: part.saved });
        if (result.note !== undefined) addToast({ type: "info", message: result.note });
        savedAnything = true;
      }
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    } finally {
      if (savedAnything) onSaved();
    }
    return { ok: true };
  };

  const showResult = async (result: HostedReadingResult) => {
    const { proposal, imageCutOff } = result;
    const checkRows = checkRowsOf(visibleChecksOf(result.checks, isPublished));
    const offersCabang = !isPublished && proposal.cabang.length > 0;
    const isEmpty =
      Object.keys(proposal.competition).length === 0 &&
      proposal.contacts.length === 0 &&
      !offersCabang &&
      checkRows.length === 0 &&
      !imageCutOff;
    if (isEmpty) {
      addToast({ type: "info", message: NOTHING_FOUND_MESSAGE });
      return;
    }
    const stored = offersCabang ? await loadCategories(competitionId) : null;
    const storedCabangCount = stored?.length ?? 0;
    const reading: ReadingOpen = { result, storedCabangCount };
    const pages = resultPagesOf(reading, isPublished, currentValues);
    readingNumber.current += 1;
    openModal({
      title: RESULT_TITLE,
      wide: true,
      formId: RESULT_FORM_ID,
      body: (
        <HostedReadingDialog
          key={readingNumber.current}
          reading={reading}
          pages={pages}
          checkRows={checkRows}
          imageCutOff={imageCutOff}
          initiallyUnticked={initiallyUntickedRowsOf(proposal.competition, currentValues)}
          initialCabangChoice={storedCabangCount === 1 && startsOpen ? "existing" : "new"}
          websiteSkipLine={websiteSkipLineOf(result.websiteSkipReason ?? null)}
          onSave={(unticked, cabangChoice) => saveTicked(reading, unticked, cabangChoice)}
        />
      ),
      actions:
        pages.length === 0
          ? [{ label: DISMISS_LABEL }]
          : [
              { label: "Batal" },
              {
                label: pages.length > 1 ? NEXT_PAGE_LABEL : SAVE_BUTTON_LABEL,
                variant: "primary",
              },
            ],
    });
  };

  const readFiles = async () => {
    setRefusal(null);
    setFieldErrors({});
    setIsReading(true);
    if (documentFile !== null) documentProgress.begin([documentFile]);
    try {
      let documentKey: string | undefined;
      if (documentFile !== null) {
        const upload = await uploadReadingDocument(route, documentFile, documentProgress);
        documentProgress.end();
        if ("refusal" in upload) {
          setRefusal(upload.refusal);
          return;
        }
        documentKey = upload.value;
      }
      const trimmedWebsiteUrl = websiteUrl.trim();
      const reading = await requestReading<HostedReadingResult>(route, {
        documentKey,
        websiteUrl: trimmedWebsiteUrl === "" ? undefined : trimmedWebsiteUrl,
      });
      if ("refusal" in reading) {
        const refusedFields = reading.fieldErrors ?? {};
        setFieldErrors(refusedFields);
        setRefusal(refusedFields[WEBSITE_FIELD_KEY] ? null : reading.refusal);
        return;
      }
      await showResult(reading.value);
    } catch {
      setRefusal(NETWORK_ERROR_MESSAGE);
    } finally {
      documentProgress.end();
      setIsReading(false);
    }
  };

  const readOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void readFiles();
  };

  return (
    <section className="content-section stack-md" aria-labelledby={HEADING_ID}>
      <span className="form-label-row">
        <h2 className="section-title" id={HEADING_ID}>
          {documentsHeading}
        </h2>
        <InfoHint text={documentsWords.helpLine} />
      </span>
      {posterPart}
      <div className="stack-md">
        <h3 className="dokumen-part-title">{documentsWords.readerHeading}</h3>
        <ReadingSourceFields
          documentInputId={DOCUMENT_INPUT_ID}
          documentInputRef={documentInputRef}
          documentFile={documentFile}
          websiteUrl={websiteUrl}
          fieldErrors={fieldErrors}
          isReading={isReading || isReadOnly}
          onChooseDocument={chooseDocument}
          onReleaseDocument={() => setDocumentFile(null)}
          onChangeWebsiteUrl={changeWebsiteUrl}
          onReadOnEnter={readOnEnter}
        />
        {refusal ? <FormError id="hosted-reading-error">{refusal}</FormError> : null}
      </div>
      <ReadingStartRow>
        <Button
          variant="primary"
          loading={isReading}
          disabled={isReadOnly}
          onClick={() => void readFiles()}
        >
          {READ_BUTTON_LABEL}
        </Button>
      </ReadingStartRow>
      <UploadProgressBar progress={documentProgress} />
    </section>
  );
}

type ResultPage = {
  key: string;
  heading: string;
  rows: ProposedRow[];
  // The first cabang of a draft that holds one cabang may fill it instead of adding one.
  offersExistingCabang: boolean;
};

// The pop-up's pages: the competition's data, the contacts, then one page per cabang of a draft.
// A group with nothing read has no page.
const resultPagesOf = (
  reading: ReadingOpen,
  isPublished: boolean,
  currentValues: HostedCurrentValues,
): ResultPage[] => {
  const { proposal } = reading.result;
  const cabangPages: ResultPage[] = isPublished
    ? []
    : proposal.cabang.map((cabang, position) => ({
        key: `cabang-${position}`,
        heading: cabang.title === "" ? `Cabang ${position + 1}` : cabang.title,
        rows: cabangRowsOf(cabang, position),
        offersExistingCabang: position === 0 && reading.storedCabangCount === 1,
      }));
  const pages: ResultPage[] = [
    {
      key: "competition",
      heading: COMPETITION_GROUP,
      rows: competitionRowsOf(proposal.competition, currentValues),
      offersExistingCabang: false,
    },
    {
      key: "contacts",
      heading: CONTACTS_GROUP,
      rows: contactRowsOf(proposal.contacts),
      offersExistingCabang: false,
    },
    ...cabangPages,
  ];
  return pages.filter((page) => page.rows.length > 0);
};

function CabangChoice({
  headingId,
  choice,
  onChoose,
}: {
  headingId: string;
  choice: "new" | "existing";
  onChoose: (choice: "new" | "existing") => void;
}) {
  return (
    <div role="radiogroup" aria-labelledby={headingId} className="stack-sm">
      <ChoiceCard
        title={NEW_CABANG_CHOICE}
        selected={choice === "new"}
        onSelect={() => onChoose("new")}
      />
      <ChoiceCard
        title={EXISTING_CABANG_CHOICE}
        selected={choice === "existing"}
        onSelect={() => onChoose("existing")}
      />
    </div>
  );
}

function ReadingClosingLines({
  leftOutImagePositions,
  websiteSkipLine,
  imageCutOff,
}: {
  leftOutImagePositions: number[];
  websiteSkipLine: string | null;
  imageCutOff: boolean;
}) {
  return (
    <>
      {leftOutImagePositions.map((position) => (
        <p className="form-help" key={position}>
          {leftOutImageLineOf(position)}
        </p>
      ))}
      {websiteSkipLine === null ? null : <p className="form-help">{websiteSkipLine}</p>}
      {imageCutOff ? <p className="form-help">{IMAGE_CUT_OFF_LINE}</p> : null}
    </>
  );
}

// The pop-up body: one page of read values at a time, each with its checkbox. The main button
// reads Berikutnya until the last page, where it saves what is ticked on every page. A reading
// with no page holds only checks, which the body shows with no main action.
function HostedReadingDialog({
  reading,
  pages,
  checkRows,
  imageCutOff,
  initiallyUnticked,
  initialCabangChoice,
  websiteSkipLine,
  onSave,
}: {
  reading: ReadingOpen;
  pages: ResultPage[];
  checkRows: CheckRow[];
  imageCutOff: boolean;
  initiallyUnticked: Record<string, boolean>;
  initialCabangChoice: "new" | "existing";
  websiteSkipLine: string | null;
  onSave: (
    unticked: Record<string, boolean>,
    cabangChoice: "new" | "existing",
  ) => Promise<ModalOutcome>;
}) {
  const runTask = useModalTask();
  const setMainActionLabel = useModalMainActionLabel();
  const setMainActionDisabled = useModalMainActionDisabled();
  const [pageIndex, setPageIndex] = useState(0);
  const [unticked, setUnticked] = useState(initiallyUnticked);
  const [cabangChoice, setCabangChoice] = useState(initialCabangChoice);
  const page = pages[pageIndex];
  const hasPage = page !== undefined;
  const isLastPage = pageIndex === pages.length - 1;
  const nothingTicked = pages.every((each) => each.rows.every((row) => unticked[row.key]));
  const showsCheckRows = !hasPage || pageIndex === 0;
  const showsClosingLines = !hasPage || isLastPage;

  useEffect(() => {
    if (!hasPage) return;
    setMainActionLabel(isLastPage ? SAVE_BUTTON_LABEL : NEXT_PAGE_LABEL);
    setMainActionDisabled(isLastPage && nothingTicked);
  }, [hasPage, isLastPage, nothingTicked, setMainActionLabel, setMainActionDisabled]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isLastPage) {
      setPageIndex((index) => index + 1);
      return;
    }
    void runTask(() => onSave(unticked, cabangChoice));
  };

  const headingId = `hosted-reading-page-${page?.key ?? ""}`;

  return (
    <form id={RESULT_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      {hasPage ? (
        <p className="muted-copy">{`Halaman ${pageIndex + 1} dari ${pages.length}`}</p>
      ) : null}
      {showsCheckRows
        ? checkRows.map((row) => <ReadingCheckRowView key={row.key} row={row} />)
        : null}
      {page === undefined ? null : (
        <section className="stack-sm" aria-labelledby={headingId}>
          <h3 id={headingId} className="section-title">
            {page.heading}
          </h3>
          {page.rows.map((row) => (
            <ReadingRowView
              key={row.key}
              row={row.display}
              checked={!unticked[row.key]}
              onChange={(isChecked) =>
                setUnticked((previous) => ({ ...previous, [row.key]: !isChecked }))
              }
            />
          ))}
          {page.offersExistingCabang ? (
            <CabangChoice headingId={headingId} choice={cabangChoice} onChoose={setCabangChoice} />
          ) : null}
        </section>
      )}
      {showsClosingLines ? (
        <ReadingClosingLines
          leftOutImagePositions={reading.result.leftOutImagePositions}
          websiteSkipLine={websiteSkipLine}
          imageCutOff={imageCutOff}
        />
      ) : null}
      {pageIndex > 0 ? (
        <div>
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => setPageIndex((index) => index - 1)}
          >
            {PREVIOUS_PAGE_LABEL}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
