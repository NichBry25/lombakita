import { COMPETITION_AUDIENCE_VALUES } from "@/lib/competitions/audiences";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import { COMPETITION_TOPIC_VALUES } from "@/lib/competitions/topics";

export const READING_MODEL = "claude-haiku-5-5";
export const READING_MAX_OUTPUT_TOKENS = 16_000;

const TEXT = { type: "string" };
const NULLABLE_INTEGER = { anyOf: [{ type: "integer" }, { type: "null" }] };

// The parts of a date exactly as the post prints them. The year is 0 when none is printed:
// code completes it, the model never does.
const DATE_PARTS = {
  type: "object",
  additionalProperties: false,
  properties: { day: { type: "integer" }, month: { type: "integer" }, year: { type: "integer" } },
  required: ["day", "month", "year"],
};

const CONTACT = {
  type: "object",
  additionalProperties: false,
  properties: { name: TEXT, phone: TEXT, role: TEXT },
  required: ["name", "phone", "role"],
};

const FEE_WAVE = {
  type: "object",
  additionalProperties: false,
  properties: { amount_idr: { type: "integer" }, until: DATE_PARTS },
  required: ["amount_idr", "until"],
};

const CABANG = {
  type: "object",
  additionalProperties: false,
  properties: {
    competition_title: TEXT,
    registration_link: TEXT,
    guidebook_link: TEXT,
    contacts: { type: "array", items: CONTACT },
    location_type: { type: "string", enum: [...COMPETITION_LOCATION_VALUES, ""] },
    city: TEXT,
    registration_open: DATE_PARTS,
    registration_close: DATE_PARTS,
    registration_close_time: TEXT,
    event_start: DATE_PARTS,
    event_end: DATE_PARTS,
    submission_deadline: DATE_PARTS,
    result_date: DATE_PARTS,
    audience: { type: "array", items: { type: "string", enum: [...COMPETITION_AUDIENCE_VALUES] } },
    mode: { type: "string", enum: [...COMPETITION_MODE_VALUES, ""] },
    team_min: NULLABLE_INTEGER,
    team_max: NULLABLE_INTEGER,
    fee_state: { type: "string", enum: ["free", "stated", "not_stated"] },
    fee_waves: { type: "array", items: FEE_WAVE },
    fee_basis: { type: "string", enum: ["per_person", "per_team", ""] },
    prize_total_idr: NULLABLE_INTEGER,
    prize_first_idr: NULLABLE_INTEGER,
    topics: { type: "array", items: { type: "string", enum: [...COMPETITION_TOPIC_VALUES] } },
    description: TEXT,
  },
  required: [
    "competition_title",
    "registration_link",
    "guidebook_link",
    "contacts",
    "location_type",
    "city",
    "registration_open",
    "registration_close",
    "registration_close_time",
    "event_start",
    "event_end",
    "submission_deadline",
    "result_date",
    "audience",
    "mode",
    "team_min",
    "team_max",
    "fee_state",
    "fee_waves",
    "fee_basis",
    "prize_total_idr",
    "prize_first_idr",
    "topics",
    "description",
  ],
};

export const READING_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    competition_name: TEXT,
    organizer_name: TEXT,
    source_account: TEXT,
    organizer_website: TEXT,
    cabang: { type: "array", items: CABANG },
  },
  required: ["competition_name", "organizer_name", "source_account", "organizer_website", "cabang"],
};

export const READING_INSTRUCTION =
  "The post is its caption, its images, an attached document when one is given, and a page of " +
  "the organiser's website when one is given. " +
  "Read only what the post states. Leave a field empty when the post does not state it, and " +
  "never guess. Give each date as the day, the month and the year exactly as printed, and write " +
  "0 for a day, a month or a year that is not printed: never complete or infer a year. " +
  "Give the competition's " +
  "own name as competition_name and as each cabang title, and never the headline or slogan of " +
  "the post. Write every amount as whole rupiah in digits. Write a time as HH:MM on a 24 hour " +
  "clock. Copy every phone number digit by digit, with the name or label printed next to it. " +
  "Give one cabang for each separately named competition or level. Choose topics only from the " +
  "allowed list. Give each cabang's submission deadline and result date when the source states them.";
