import type { CompetitionContactInput } from "@/lib/competitions/competition-contacts";
import { isBody } from "@/server/reposts/repost-body-readers";
import {
  CompetitionError,
  parseCompetitionPatchInput,
  type CompetitionPatchInput,
} from "@/server/competitions/competition-core";
import { parseContactRow } from "@/server/competitions/competition-contacts-service";
import {
  readHostedCategories,
  type HostedCategoryInput,
} from "@/server/competitions/hosted-cabang-fields";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";
import { readingFailedError } from "@/server/reposts/repost-reading-error";
import {
  cabangBody,
  collectContacts,
  completeDate,
  datesOf,
  firstText,
  keepCabangFieldsThatPass,
  objectsOf,
  putIfPresent,
  type CalendarMonth,
  type ContactBody,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { END_OF_DAY_WIB, START_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";

/** The competition fields of a hosted proposal, as the PATCH of the competition takes them. */
export type HostedCompetitionProposal = {
  title?: string;
  description?: string;
  location?: string;
  locationCity?: string;
  guidebookUrl?: string;
  registrationStartAt?: string;
  eventStartAt?: string;
  eventEndAt?: string;
};

export type HostedProposal = {
  competition: HostedCompetitionProposal;
  contacts: CompetitionContactInput[];
  cabang: HostedCategoryInput[];
};

const startOfDayIso = (date: string | undefined): string | undefined =>
  date === undefined ? undefined : wibInstant(date, START_OF_DAY_WIB).toISOString();

const endOfDayIso = (date: string | undefined): string | undefined =>
  date === undefined ? undefined : wibInstant(date, END_OF_DAY_WIB).toISOString();

const competitionBody = (
  answer: JsonObject,
  cabangs: JsonObject[],
  today: CalendarMonth,
  currentDescription: string,
): JsonObject => {
  const body: JsonObject = {};
  putIfPresent(
    body,
    "title",
    typeof answer.competition_name === "string" ? answer.competition_name.trim() : "",
  );
  if (currentDescription.trim() === "") {
    putIfPresent(body, "description", firstText(cabangs, "description"));
  }
  putIfPresent(body, "location", firstText(cabangs, "location_type"));
  putIfPresent(body, "locationCity", firstText(cabangs, "city"));
  putIfPresent(body, "guidebookUrl", firstText(cabangs, "guidebook_link"));
  putIfPresent(
    body,
    "registrationStartAt",
    startOfDayIso(datesOf(cabangs, "registration_open", today).at(0)),
  );
  putIfPresent(body, "eventStartAt", startOfDayIso(datesOf(cabangs, "event_start", today).at(0)));
  putIfPresent(body, "eventEndAt", endOfDayIso(datesOf(cabangs, "event_end", today).at(-1)));
  return body;
};

const jsonValueOf = (value: unknown): unknown =>
  value instanceof Date ? value.toISOString() : value;

const parsedFieldOf = (field: string, value: unknown): CompetitionPatchInput | null => {
  try {
    return parseCompetitionPatchInput(
      { [field]: value },
      { deferRegistrationEndFutureValidation: true },
    );
  } catch (error) {
    if (error instanceof CompetitionError) return null;
    throw error;
  }
};

// Each field is parsed alone, so a refused value costs only itself.
const keepAcceptedCompetitionFields = (body: JsonObject): HostedCompetitionProposal => {
  const accepted: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(body)) {
    const parsed = parsedFieldOf(field, value);
    if (parsed === null) continue;
    for (const [parsedField, parsedValue] of Object.entries(parsed)) {
      accepted[parsedField] = jsonValueOf(parsedValue);
    }
  }
  return accepted as HostedCompetitionProposal;
};

const keepAcceptedHostedContacts = (contacts: ContactBody[]): CompetitionContactInput[] =>
  contacts.flatMap((contact) => {
    const row = {
      name: contact.name,
      phone: contact.phone ?? "",
      roleLabel: contact.roleLabel ?? "",
    };
    try {
      return [parseContactRow(row, 0)];
    } catch (error) {
      if (error instanceof CompetitionError) return [];
      throw error;
    }
  });

const dateAndTimeBodyOf = (parts: unknown, today: CalendarMonth): JsonObject | null => {
  const date = completeDate(parts, today);
  return date === null ? null : { date, time: null };
};

// Prizes and the fee basis are not proposed for a hosted cabang, and the two dates are the ones the
// hosted editor holds per cabang.
const hostedCabangBody = (cabang: JsonObject, today: CalendarMonth): JsonObject => {
  const body = cabangBody(cabang, today);
  delete body.prizeTotalAmount;
  delete body.prizeFirstAmount;
  delete body.feeBasis;
  putIfPresent(body, "submissionDeadline", dateAndTimeBodyOf(cabang.submission_deadline, today));
  putIfPresent(body, "resultAnnouncement", dateAndTimeBodyOf(cabang.result_date, today));
  return body;
};

const readOneHostedCabang = (candidate: JsonObject): HostedCategoryInput | null =>
  readHostedCategories([candidate])[0] ?? null;

/**
 * The proposal for a hosted competition from the model's answer. Every value passes the same parse
 * the hosted save uses, one field at a time, and a value that parse refuses is left out. A date
 * without a year is completed against `today`. The description is proposed only while the
 * competition's own is empty. Nothing is written.
 */
export const buildHostedProposal = (
  answer: unknown,
  today: CalendarMonth,
  currentDescription: string,
): HostedProposal => {
  if (!isBody(answer) || !Array.isArray(answer.cabang)) throw readingFailedError();
  const cabangs = objectsOf(answer.cabang);

  const competition = keepAcceptedCompetitionFields(
    competitionBody(answer, cabangs, today, currentDescription),
  );
  const contacts = keepAcceptedHostedContacts(collectContacts(cabangs));
  const cabang = cabangs
    .slice(0, MAX_REPOST_CATEGORIES)
    .map((one) => keepCabangFieldsThatPass(hostedCabangBody(one, today), readOneHostedCabang))
    .filter((accepted) => accepted !== null);
  return { competition, contacts, cabang };
};
