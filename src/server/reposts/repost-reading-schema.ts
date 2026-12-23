import { COMPETITION_AUDIENCE_VALUES } from "@/lib/competitions/audiences";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import { COMPETITION_TOPIC_VALUES } from "@/lib/competitions/topics";

export const READING_MODEL = "claude-haiku-5-5";
export const READING_MAX_OUTPUT_TOKENS = 16_000;

const TEXT = { type: "string" };
// 0 means the post does not print the number. A nullable integer would be a union, and unions
// grow the compiled grammar of the answer format past the size the service accepts.
const INTEGER_OR_ZERO = { type: "integer" };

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
    team_min: INTEGER_OR_ZERO,
    team_max: INTEGER_OR_ZERO,
    fee_state: { type: "string", enum: ["free", "stated", "not_stated"] },
    fee_waves: { type: "array", items: FEE_WAVE },
    fee_basis: { type: "string", enum: ["per_person", "per_team", ""] },
    prize_total_idr: INTEGER_OR_ZERO,
    prize_first_idr: INTEGER_OR_ZERO,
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

export const READING_CHECKS_DESCRIPTION =
  "One line per check, in one of four forms. " +
  "differ | field | cabang | source: value ; source: value, for a field where two or more " +
  "sources state different values. " +
  "qr_only | field | cabang |, for a registration_link or guidebook_link the post shows only as " +
  "a QR code. " +
  "words_only | field | cabang | source: value, for a prize the post prints only in words, with " +
  "those words as the value. " +
  "cut_off | | |, when a poster image is visibly cut off, with partial words or a missing frame. " +
  "field is one of competition_title, registration_open, registration_close, " +
  "submission_deadline, event_start, event_end, result_date, location_type, city, fee, " +
  "prize_total, prize_first, registration_link, guidebook_link. " +
  "cabang is the competition_title you gave the cabang the field belongs to, or empty for a " +
  "field of the whole competition. " +
  "source is one of poster, caption, document, website: poster is the poster images, caption is " +
  "the caption of the post, document is the attached document, website is the organiser website " +
  "page. " +
  "In a differ line, write a date as YYYY-MM-DD with 0000 for a year that is not printed, and a " +
  "fee or a prize as whole rupiah in digits, several prices separated by a comma and a space, " +
  "followed by per orang or per tim when printed. " +
  "A source that does not state the field is not listed. " +
  "Leave the array empty when there is nothing to list.";

export const READING_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    competition_name: TEXT,
    organizer_name: TEXT,
    source_account: TEXT,
    organizer_instagram_handle: TEXT,
    organizer_website: TEXT,
    cabang: { type: "array", items: CABANG },
    awarding_date: DATE_PARTS,
    reading_checks: { type: "array", description: READING_CHECKS_DESCRIPTION, items: TEXT },
  },
  required: [
    "competition_name",
    "organizer_name",
    "source_account",
    "organizer_instagram_handle",
    "organizer_website",
    "cabang",
    "awarding_date",
    "reading_checks",
  ],
};

export const READING_INSTRUCTION =
  "The post is its caption, its images, an attached document when one is given, and a page of " +
  "the organiser's website when one is given. " +
  "Read only what the post states. Leave a field empty when the post does not state it, and " +
  "never guess. Give each date as the day, the month and the year exactly as printed, and write " +
  "0 for a day, a month or a year that is not printed: never complete or infer a year. " +
  "Give competition_name as the post prints the competition's name, in full, with its short " +
  "name, its year and a quoted subtitle when they are printed, and never a slogan printed apart " +
  "from the name. " +
  "Give organizer_instagram_handle as the username of the organiser's own Instagram account " +
  "when the post prints it, without the @, and leave it empty when the post prints none. " +
  "Give each cabang the label the post prints for that lomba, for example Lomba Esai or Lomba " +
  "Poster, and use competition_name as a cabang title only when the post prints no label of its " +
  "own. " +
  "Give one cabang for each separately named competition or level, and one cabang for each " +
  "category that has its own price. " +
  "Write every amount as whole rupiah in digits. " +
  "Write a time as HH:MM on a 24 hour clock. " +
  "Copy every phone number digit by digit, with the name or label printed next to it, and give a " +
  "role only when one is printed apart from the name. " +
  "A phone number printed for registration, for example next to Daftar disini, is a contact " +
  "whose role is that printed label. " +
  "Copy every link the post prints into registration_link or guidebook_link by the words printed " +
  "next to it, exactly as printed, also a short link or a link without http. " +
  "Give each cabang the audience the post states in its own words, for example SMA/SMK, " +
  "mahasiswa or umum, also when the post states it once for the whole competition. " +
  "Give team_min and team_max when the post prints a team size, and 0 for each one it does not " +
  "print. " +
  "Give event_start only when the post states the date the event itself starts, never the date " +
  "registration opens. " +
  "Give each cabang's submission deadline and result date when the source states them. " +
  "Give awarding_date only when the post states the date of an awards ceremony or of an " +
  "exhibition of the winners, apart from the result announcement, and give the first day of a " +
  "range; when the post gives one date for both, give it as result_date and leave awarding_date " +
  "empty. " +
  "Give prize_total_idr and prize_first_idr only when the post prints the amount as a number, " +
  "and 0 for each one it does not print that way. " +
  "Write in description only what the lomba is, never a fee, a prize or a date, and quote a " +
  "theme only when the post labels it as the theme. " +
  "Choose topics only from the allowed list. " +
  "Also list every field where the sources state different values, naming each source and its " +
  "value. " +
  "In reading_checks also list every link the post shows only as a QR code, every prize it " +
  "prints only in words, and a poster image that is visibly cut off.";
