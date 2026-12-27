"use client";

import {
  useEffect,
  useLayoutEffect,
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
  ReadingSourceFields,
  ReadingStartRow,
  requestReading,
  uploadReadingDocument,
  WEBSITE_FIELD_KEY,
  type ReadingRoute,
} from "@/components/reposts/repost-reading-control";
import { checkRowsOf, type CheckRow } from "@/components/reposts/repost-reading-check-rows";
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
import {
  changedPartNameOf,
  colleagueChangeTextOf,
  readColleagueChange,
  type ColleagueChange,
} from "@/components/institution/competition-colleague-change";
import { describePartLoadFailure } from "@/components/institution/competition-editor-parts";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import {
  formatContactPhone,
  MAX_COMPETITION_CONTACTS,
  type CompetitionContactView,
} from "@/lib/competitions/competition-contacts";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWib } from "@/lib/dates/date-format";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS } from "@/lib/language/words/ai-fill-words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { PUBLISH_WORDS } from "@/lib/language/words/publish-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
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

const HEADING_ID = "hosted-reading-heading";
const RESULT_FORM_ID = "hosted-reading-result";

const READING_API_BASE_PATH = "/api/v1/competitions";
const DOCUMENT_INPUT_ID = "hosted-reading-document";

const saveRefusalCopyOf = (language: AppLanguage): Partial<Record<string, string>> => ({
  competition_frozen: wordsIn(PUBLISH_WORDS, language).frozenMessage,
  competition_host_check_pending: wordsIn(COMPETITION_EDITOR_WORDS, language).hostCheckLocked.body,
});

type CompetitionField = keyof HostedCompetitionProposal;

type CompetitionRow = {
  field: CompetitionField;
  labelKey: keyof (typeof COMPETITION_FIELD_WORDS)["id"]["repost"];
};

const COMPETITION_ROWS: ReadonlyArray<CompetitionRow> = [
  { field: "title", labelKey: "title" },
  { field: "description", labelKey: "description" },
  { field: "location", labelKey: "location" },
  { field: "locationCity", labelKey: "locationCity" },
  { field: "guidebookUrl", labelKey: "guidebookUrl" },
  { field: "registrationStartAt", labelKey: "registrationStartDate" },
  { field: "eventStartAt", labelKey: "eventStartDate" },
  { field: "eventEndAt", labelKey: "eventEndDate" },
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

// The shown dates are strings, so no-break spaces keep a date and the word before its time on one
// line. A break may still fall between a date and that word.
const withNoBreakSpaces = (text: string): string => text.replaceAll(" ", "\u00a0");

const dateAndTimeLineOf = (value: NonNullable<DateAndTimeValue>, language: AppLanguage): string => {
  const date = withNoBreakSpaces(longDateOf(value.date, language));
  if (value.time === null) return date;
  return wordsIn(AI_FILL_WORDS, language).dateAndUnbrokenTime(date, value.time);
};

type ProposedRow = { key: string; display: ReadingRowDisplay };

const competitionLinesOf = (
  field: CompetitionField,
  value: string,
  language: AppLanguage,
): string[] => {
  if (COMPETITION_DATE_FIELDS.includes(field))
    return [withNoBreakSpaces(formatWib(value, "longDate", language))];
  if (field === "location") return [getCompetitionLocationLabel(value, language) || value];
  return [value];
};

const competitionRowsOf = (
  proposal: HostedCompetitionProposal,
  current: HostedCurrentValues,
  language: AppLanguage,
): ProposedRow[] =>
  COMPETITION_ROWS.flatMap(({ field, labelKey }) => {
    const value = proposal[field];
    if (value === undefined) return [];
    const display = {
      label: wordsIn(COMPETITION_FIELD_WORDS, language).repost[labelKey],
      lines: competitionLinesOf(field, value, language),
      needsCheck: field === "guidebookUrl",
      replacesCurrent: current[field] !== "",
    };
    return [{ key: `competition:${field}`, display }];
  });

// A row that would replace a saved value starts unticked, and a row that fills an empty one ticked.
const initiallyUntickedRowsOf = (
  proposal: HostedCompetitionProposal,
  current: HostedCurrentValues,
  language: AppLanguage,
): Record<string, boolean> => {
  const replacingRows = competitionRowsOf(proposal, current, language).filter(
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

const cabangRowsOf = (
  cabang: HostedCategoryInput,
  position: number,
  language: AppLanguage,
): ProposedRow[] => {
  const labels = wordsIn(COMPETITION_FIELD_WORDS, language).branch;
  const values = toCategoryValues(cabang);
  const rows: ProposedRow[] = [];
  if (cabang.title !== "") rows.push(cabangRowOf(position, "title", labels.title, [cabang.title]));
  if (cabang.registrationEnd !== null) {
    const line = dateAndTimeLineOf(cabang.registrationEnd, language);
    rows.push(cabangRowOf(position, "registrationEnd", labels.registrationEnd, [line]));
  }
  if (cabang.submissionDeadline !== null) {
    const line = dateAndTimeLineOf(cabang.submissionDeadline, language);
    rows.push(cabangRowOf(position, "submissionDeadline", labels.submissionDeadline, [line]));
  }
  if (cabang.resultAnnouncement !== null) {
    const line = dateAndTimeLineOf(cabang.resultAnnouncement, language);
    rows.push(cabangRowOf(position, "resultAnnouncement", labels.resultAnnouncement, [line]));
  }
  if (cabang.audience.length > 0) {
    const audienceNames = formatAudienceLabels(cabang.audience, language);
    rows.push(cabangRowOf(position, "audience", labels.audience, [audienceNames]));
  }
  if (cabang.mode !== null) {
    const modeName = getCompetitionModeLabel(cabang.mode, language);
    rows.push(cabangRowOf(position, "mode", labels.mode, [modeName]));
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
  const fee = feeOf(values, language);
  if (fee !== null) rows.push(cabangRowOf(position, "fee", labels.feeState, [fee]));
  if (cabang.topics.length > 0) {
    const topicNames = cabang.topics
      .map((topic) => getCompetitionTopicLabel(topic, language))
      .join(", ");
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

const saveRefusalTextOf = async (
  response: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const code = await refusalCodeOf(response);
  return errorMessageFor(code, saveRefusalCopyOf(language), fallback, language);
};

// The note of a saved part is a line to show after its success, for what the save left out.
// `savedCabangIds` names the stored cabang of each proposed one that was saved.
// `refusedEditedAt` is the time of a colleague's change, which the next press sends.
type PartResult =
  | { ok: true; note?: string; savedCabangIds?: ReadonlyMap<number, string> }
  | { ok: false; message: string; refusedEditedAt?: string };

const refusedForColleague = (
  change: ColleagueChange,
  reportedLabel: string,
  language: AppLanguage,
): PartResult => {
  const partName = changedPartNameOf(change.part, reportedLabel, language);
  const { body } = colleagueChangeTextOf(change, partName, language);
  return { ok: false, message: body, refusedEditedAt: change.editedAt };
};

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

const tickedCabangFieldsOf = (
  choices: TickedChoices,
  position: number,
  language: AppLanguage,
): Set<CabangField> => {
  const prefix = `cabang:${position}:`;
  const fields = new Set<CabangField>();
  const cabang = choices.proposal.cabang[position] as HostedCategoryInput;
  for (const row of cabangRowsOf(cabang, position, language)) {
    if (choices.isTicked(row.key)) fields.add(row.key.slice(prefix.length) as CabangField);
  }
  return fields;
};

const tickedContactsOf = (choices: TickedChoices): HostedProposal["contacts"] =>
  choices.proposal.contacts.filter((_, position) => choices.isTicked(`contact:${position}`));

type SaveRoute = { expectedUserId: string; competitionId: string };

type SavedPart = "competition" | "cabang" | "contacts";

// What the presses of one reading's pop-up share: the time each part sends, what was saved of each
// part, and the stored cabang that each proposed cabang went into.
type SaveProgress = {
  seenEditedAt: Record<SavedPart, string | null>;
  savedValues: Partial<Record<SavedPart, string>>;
  savedCabangIds: Map<number, string>;
};

// What the page shows where the panel stands. A time is absent for a part the page has not read.
type PageBehindPanel = {
  mainEditedAt: string | null;
  cabangEditedAt?: string | null;
  contactsEditedAt?: string | null;
  // Set while a question about a colleague's change awaits an answer. It asks that question again.
  askRestingQuestion?: () => void;
  onSaved: () => void;
};

// The time the page shows for a part, or else the time read when the panel opened. Null is a time.
const seenTimeOf = (
  shownByPage: string | null | undefined,
  readAtOpening: string | null | undefined,
): string | null => (shownByPage === undefined ? (readAtOpening ?? null) : shownByPage);

const saveCompetitionFields = async (
  route: SaveRoute,
  body: Record<string, string>,
  seenEditedAt: string | null,
  language: AppLanguage,
): Promise<PartResult> => {
  const response = await sessionFetch(
    route.expectedUserId,
    `${READING_API_BASE_PATH}/${encodeURIComponent(route.competitionId)}`,
    jsonRequest("PATCH", { ...body, seenEditedAt }),
  );
  if (response.ok) return { ok: true };
  const colleagueChange = await readColleagueChange(response);
  if (colleagueChange !== null) return refusedForColleague(colleagueChange, "", language);
  const fallback = wordsIn(COMPETITION_EDITOR_WORDS, language).saveFailed;
  return { ok: false, message: await saveRefusalTextOf(response, fallback, language) };
};

type CategoriesAnswer = {
  editedAt: string | null;
  categories: HostedCategoryResponse[];
  locked: boolean;
};

const loadCategories = async (competitionId: string): Promise<CategoriesAnswer | null> => {
  const response = await fetch(
    `${READING_API_BASE_PATH}/${encodeURIComponent(competitionId)}/categories`,
    {
      cache: "no-store",
      credentials: "include",
    },
  );
  if (!response.ok) return null;
  return (await response.json()) as CategoriesAnswer;
};

type CabangListToSave = {
  list: HostedCabangValues[];
  // Where in the list each proposed cabang went.
  listedAt: Map<number, number>;
};

// The editor's cabang list after the ticked fields. A group saved before changes the cabang it
// went into, the first group fills the one existing cabang when it was told to, and every other
// group is appended as a new cabang.
const cabangListAfter = (
  existing: HostedCabangValues[],
  choices: TickedChoices,
  savedCabangIds: ReadonlyMap<number, string>,
  language: AppLanguage,
): CabangListToSave => {
  const list = [...existing];
  const listedAt = new Map<number, number>();
  choices.proposal.cabang.forEach((cabang, position) => {
    const fields = tickedCabangFieldsOf(choices, position, language);
    if (fields.size === 0) return;
    const patch = cabangPatchOf(cabang, fields);
    const savedId = savedCabangIds.get(position);
    const savedAt = savedId === undefined ? -1 : list.findIndex((entry) => entry.id === savedId);
    const fillsExisting = position === 0 && choices.isFilledInto(0) && list.length > 0;
    const target = savedAt >= 0 ? savedAt : fillsExisting ? 0 : list.length;
    const current = list[target] ?? emptyHostedCabang();
    list[target] = { ...current, ...patch };
    listedAt.set(position, target);
  });
  return { list, listedAt };
};

// The id the answer gives the cabang of each proposed one.
const savedCabangIdsOf = async (
  response: Response,
  listedAt: ReadonlyMap<number, number>,
): Promise<Map<number, string>> => {
  const answer = (await response.json().catch(() => null)) as {
    categories?: HostedCategoryResponse[];
  } | null;
  const ids = new Map<number, string>();
  for (const [position, at] of listedAt) {
    const id = answer?.categories?.[at]?.id;
    if (id !== undefined) ids.set(position, id);
  }
  return ids;
};

const saveCabangFields = async (
  route: SaveRoute,
  choices: TickedChoices,
  seenEditedAt: string | null,
  savedCabangIds: ReadonlyMap<number, string>,
  language: AppLanguage,
): Promise<PartResult> => {
  const words = wordsIn(BRANCH_EDITOR_WORDS, language);
  const fallback = words.several.saveFallback;
  const stored = await loadCategories(route.competitionId);
  if (stored === null) return { ok: false, message: fallback };
  const existing = stored.categories.map(fromHostedCategoryResponse);
  const { list, listedAt } = cabangListAfter(existing, choices, savedCabangIds, language);
  const response = await sessionFetch(
    route.expectedUserId,
    `${READING_API_BASE_PATH}/${encodeURIComponent(route.competitionId)}/categories`,
    jsonRequest("PUT", { ...toHostedCategoriesRequestBody(list), seenEditedAt }),
  );
  if (response.ok) {
    return { ok: true, savedCabangIds: await savedCabangIdsOf(response, listedAt) };
  }
  const colleagueChange = await readColleagueChange(response);
  if (colleagueChange !== null) {
    const { partLabel } = existing.length === 1 ? words.only : words.several;
    return refusedForColleague(colleagueChange, partLabel, language);
  }
  const { saveRefusals } = words;
  const refusal = await toRefusal(response, fallback, language, { surfaceWords: saveRefusals });
  return { ok: false, message: refusal.message };
};

type ContactsAnswer = { editedAt: string | null; contacts: CompetitionContactView[] };

const loadContacts = async (competitionId: string): Promise<ContactsAnswer | null> => {
  const response = await fetch(
    `${READING_API_BASE_PATH}/${encodeURIComponent(competitionId)}/contacts`,
    {
      cache: "no-store",
      credentials: "include",
    },
  );
  if (!response.ok) return null;
  return (await response.json()) as ContactsAnswer;
};

const contactsNotAddedNoteOf = (count: number, language: AppLanguage): string =>
  wordsIn(AI_FILL_WORDS, language).contactsNotAdded(count, MAX_COMPETITION_CONTACTS);

const saveContacts = async (
  route: SaveRoute,
  choices: TickedChoices,
  seenEditedAt: string | null,
  language: AppLanguage,
): Promise<PartResult> => {
  const fallback = wordsIn(COMPETITION_SECTION_WORDS, language).contacts.saveFallback;
  const answer = await loadContacts(route.competitionId);
  if (answer === null) return { ok: false, message: fallback };
  const saved = answer.contacts;
  const savedNumbers = new Set(saved.map((contact) => contact.phone));
  const ticked = tickedContactsOf(choices);
  const newContacts = ticked.filter((contact) => !savedNumbers.has(contact.phone));
  const added = newContacts.slice(0, MAX_COMPETITION_CONTACTS - saved.length);
  const notAddedCount = ticked.length - added.length;
  const note = notAddedCount > 0 ? contactsNotAddedNoteOf(notAddedCount, language) : undefined;
  if (added.length === 0) return { ok: true, note };

  const rows = [...saved, ...added].map((contact) => ({
    name: contact.name,
    phone: formatContactPhone(contact.phone),
    roleLabel: contact.roleLabel,
  }));
  const response = await sessionFetch(
    route.expectedUserId,
    `${READING_API_BASE_PATH}/${encodeURIComponent(route.competitionId)}/contacts`,
    jsonRequest("PUT", { contacts: rows, seenEditedAt }),
  );
  if (response.ok) return { ok: true, note };
  const colleagueChange = await readColleagueChange(response);
  if (colleagueChange !== null) return refusedForColleague(colleagueChange, "", language);
  return { ok: false, message: await saveRefusalTextOf(response, fallback, language) };
};

type ReadingOpen = {
  result: HostedReadingResult;
  // The cabang the draft held when the reading arrived, to offer filling the only one.
  storedCabangCount: number;
  progress: SaveProgress;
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
  // When the main fields behind `currentValues` were last edited.
  mainEditedAt: string | null;
  // When the cabang and contacts the page shows were last edited, absent while it has read none.
  cabangEditedAt?: string | null;
  contactsEditedAt?: string | null;
  askRestingQuestion?: () => void;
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
  mainEditedAt,
  cabangEditedAt,
  contactsEditedAt,
  askRestingQuestion,
  onSaved,
  posterPart,
}: HostedReadingPanelProps) {
  const language = useLanguage();
  const words = useWords(AI_FILL_WORDS);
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
  // A reading answers long after its press, so what the page shows then is read from here.
  const page: PageBehindPanel = {
    mainEditedAt,
    cabangEditedAt,
    contactsEditedAt,
    askRestingQuestion,
    onSaved,
  };
  const pageRef = useRef(page);
  useLayoutEffect(() => {
    pageRef.current = page;
  });

  const route: ReadingRoute = {
    expectedUserId,
    apiBasePath: READING_API_BASE_PATH,
    competitionId,
  };

  const chooseDocument = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (file === null) return;
    const documentRefusal = documentRefusalOf(file, language);
    setRefusal(documentRefusal);
    setDocumentFile(documentRefusal === null ? file : null);
  };

  const changeWebsiteUrl = (value: string) => {
    setWebsiteUrl(value);
    setFieldErrors({});
  };

  // Competition, then cabang, then contacts, stopping at the first refusal, which the pop-up shows.
  // A part with nothing ticked is skipped, and so is a part saved with the same ticked values.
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
    const cabangFields = choices.proposal.cabang.map((_, at) => [
      ...tickedCabangFieldsOf(choices, at, language),
    ]);
    const cabangIsTicked = !isPublished && cabangFields.some((fields) => fields.length > 0);
    const contacts = tickedContactsOf(choices);
    const { progress } = reading;
    const parts: Array<{
      key: SavedPart;
      isTicked: boolean;
      values: string;
      saved: string;
      save: (seenEditedAt: string | null) => Promise<PartResult>;
    }> = [
      {
        key: "competition",
        isTicked: Object.keys(competitionBody).length > 0,
        values: JSON.stringify(competitionBody),
        saved: words.competitionSaved,
        save: (seenEditedAt) =>
          saveCompetitionFields(saveRoute, competitionBody, seenEditedAt, language),
      },
      {
        key: "cabang",
        isTicked: cabangIsTicked,
        values: JSON.stringify({ cabangChoice, cabangFields }),
        saved: words.branchSaved,
        save: (seenEditedAt) =>
          saveCabangFields(saveRoute, choices, seenEditedAt, progress.savedCabangIds, language),
      },
      {
        key: "contacts",
        isTicked: contacts.length > 0,
        values: JSON.stringify(contacts),
        saved: words.contactsSaved,
        save: (seenEditedAt) => saveContacts(saveRoute, choices, seenEditedAt, language),
      },
    ];
    let savedAnything = false;
    try {
      for (const part of parts) {
        if (!part.isTicked || progress.savedValues[part.key] === part.values) continue;
        const result = await part.save(progress.seenEditedAt[part.key]);
        if (!result.ok) {
          if (result.refusedEditedAt !== undefined) {
            progress.seenEditedAt[part.key] = result.refusedEditedAt;
          }
          return { ok: false, message: result.message };
        }
        progress.savedValues[part.key] = part.values;
        for (const [position, id] of result.savedCabangIds ?? []) {
          progress.savedCabangIds.set(position, id);
        }
        addToast({ type: "success", message: part.saved });
        if (result.note !== undefined) addToast({ type: "info", message: result.note });
        savedAnything = true;
      }
    } catch {
      return { ok: false, message: wordsIn(COMPETITION_REFUSAL_WORDS, language).requestNotSent };
    } finally {
      // A question can arrive while the pop-up is open, so the page's latest handler is called.
      if (savedAnything) pageRef.current.onSaved();
    }
    return { ok: true };
  };

  const showResult = async (result: HostedReadingResult) => {
    const { proposal, imageCutOff } = result;
    const checkRows = checkRowsOf(visibleChecksOf(result.checks, isPublished), language);
    const offersCabang = !isPublished && proposal.cabang.length > 0;
    const isEmpty =
      Object.keys(proposal.competition).length === 0 &&
      proposal.contacts.length === 0 &&
      !offersCabang &&
      checkRows.length === 0 &&
      !imageCutOff;
    if (isEmpty) {
      addToast({ type: "info", message: words.nothingFound });
      return;
    }
    // The cabang are read for their count, and each read also gives the time of a part the page has
    // not read. Without such a time the pop-up does not open, because a save could then replace a
    // colleague's change unasked.
    const storedCabang = offersCabang ? await loadCategories(competitionId) : null;
    if (offersCabang && storedCabang === null) {
      setRefusal(describePartLoadFailure("cabang", language));
      return;
    }
    const readsContacts =
      proposal.contacts.length > 0 && pageRef.current.contactsEditedAt === undefined;
    const storedContacts = readsContacts ? await loadContacts(competitionId) : null;
    if (readsContacts && storedContacts === null) {
      setRefusal(describePartLoadFailure("contact", language));
      return;
    }
    const shown = pageRef.current;
    // The pop-up's save reloads the page, which would drop what is kept beside an open question.
    if (shown.askRestingQuestion) {
      shown.askRestingQuestion();
      return;
    }
    const storedCabangCount = storedCabang?.categories.length ?? 0;
    const progress: SaveProgress = {
      seenEditedAt: {
        competition: shown.mainEditedAt,
        cabang: seenTimeOf(shown.cabangEditedAt, storedCabang?.editedAt),
        contacts: seenTimeOf(shown.contactsEditedAt, storedContacts?.editedAt),
      },
      savedValues: {},
      savedCabangIds: new Map(),
    };
    const reading: ReadingOpen = { result, storedCabangCount, progress };
    const pages = resultPagesOf(reading, isPublished, currentValues, language);
    readingNumber.current += 1;
    openModal({
      title: words.resultTitle,
      wide: true,
      formId: RESULT_FORM_ID,
      body: (
        <HostedReadingDialog
          key={readingNumber.current}
          reading={reading}
          pages={pages}
          checkRows={checkRows}
          imageCutOff={imageCutOff}
          initiallyUnticked={initiallyUntickedRowsOf(proposal.competition, currentValues, language)}
          initialCabangChoice={storedCabangCount === 1 && startsOpen ? "existing" : "new"}
          websiteSkipLine={websiteSkipLineOf(result.websiteSkipReason ?? null, language)}
          onSave={(unticked, cabangChoice) => saveTicked(reading, unticked, cabangChoice)}
        />
      ),
      actions:
        pages.length === 0
          ? [{ label: words.dismissButton }]
          : [
              { label: words.cancelButton },
              {
                label: pages.length > 1 ? words.nextButton : words.saveSelectedButton,
                variant: "primary",
              },
            ],
    });
  };

  const readFiles = async () => {
    const { askRestingQuestion: askAgain } = pageRef.current;
    if (askAgain) {
      askAgain();
      return;
    }
    setRefusal(null);
    setFieldErrors({});
    setIsReading(true);
    if (documentFile !== null) documentProgress.begin([documentFile]);
    try {
      let documentKey: string | undefined;
      if (documentFile !== null) {
        const upload = await uploadReadingDocument(route, documentFile, documentProgress, language);
        documentProgress.end();
        if ("refusal" in upload) {
          setRefusal(upload.refusal);
          return;
        }
        documentKey = upload.value;
      }
      const trimmedWebsiteUrl = websiteUrl.trim();
      const body = {
        documentKey,
        websiteUrl: trimmedWebsiteUrl === "" ? undefined : trimmedWebsiteUrl,
      };
      const reading = await requestReading<HostedReadingResult>(route, body, language);
      if ("refusal" in reading) {
        const refusedFields = reading.fieldErrors ?? {};
        setFieldErrors(refusedFields);
        setRefusal(refusedFields[WEBSITE_FIELD_KEY] ? null : reading.refusal);
        return;
      }
      await showResult(reading.value);
    } catch {
      setRefusal(wordsIn(COMPETITION_REFUSAL_WORDS, language).requestNotSent);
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
          {words.readButton}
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
  language: AppLanguage,
): ResultPage[] => {
  const { proposal } = reading.result;
  const words = wordsIn(AI_FILL_WORDS, language);
  const { branchName } = wordsIn(BRANCH_EDITOR_WORDS, language);
  const contactsHeading = wordsIn(COMPETITION_EDITOR_WORDS, language).sections.contacts;
  const cabangPages: ResultPage[] = isPublished
    ? []
    : proposal.cabang.map((cabang, position) => ({
        key: `cabang-${position}`,
        heading: cabang.title === "" ? branchName(position + 1) : cabang.title,
        rows: cabangRowsOf(cabang, position, language),
        offersExistingCabang: position === 0 && reading.storedCabangCount === 1,
      }));
  const pages: ResultPage[] = [
    {
      key: "competition",
      heading: words.competitionGroup,
      rows: competitionRowsOf(proposal.competition, currentValues, language),
      offersExistingCabang: false,
    },
    {
      key: "contacts",
      heading: contactsHeading,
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
  const words = useWords(AI_FILL_WORDS);
  return (
    <div role="radiogroup" aria-labelledby={headingId} className="stack-sm">
      <ChoiceCard
        title={words.newBranchChoice}
        selected={choice === "new"}
        onSelect={() => onChoose("new")}
      />
      <ChoiceCard
        title={words.existingBranchChoice}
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
  const language = useLanguage();
  const words = useWords(AI_FILL_WORDS);
  return (
    <>
      {leftOutImagePositions.map((position) => (
        <p className="form-help" key={position}>
          {leftOutImageLineOf(position, language)}
        </p>
      ))}
      {websiteSkipLine === null ? null : <p className="form-help">{websiteSkipLine}</p>}
      {imageCutOff ? <p className="form-help">{words.imageCutOff}</p> : null}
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
  const words = useWords(AI_FILL_WORDS);
  const { position: pagePositionLine } = useWords(UI_WORDS).pagination;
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
    setMainActionLabel(isLastPage ? words.saveSelectedButton : words.nextButton);
    setMainActionDisabled(isLastPage && nothingTicked);
  }, [hasPage, isLastPage, nothingTicked, words, setMainActionLabel, setMainActionDisabled]);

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
        <p className="muted-copy">{pagePositionLine(pageIndex + 1, pages.length)}</p>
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
            {words.previousButton}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
