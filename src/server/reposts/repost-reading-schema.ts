import { COMPETITION_AUDIENCE_VALUES } from "@/lib/competitions/audiences";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import { COMPETITION_TOPIC_VALUES } from "@/lib/competitions/topics";

export const READING_MODEL = "claude-haiku-5-5";
export const READING_MAX_OUTPUT_TOKENS = 16_000;

const TEXT = { type: "string" };
// 0 means the post does not print the number. A nullable integer would be a union, and unions
// grow the compiled grammar of the answer format past the size the service accepts.
export const INTEGER_OR_ZERO = { type: "integer" };

// The parts of a date exactly as the post prints them. The year is 0 when none is printed:
// code completes it, the model never does.
const DATE_PARTS = {
  type: "object",
  additionalProperties: false,
  properties: { day: { type: "integer" }, month: { type: "integer" }, year: { type: "integer" } },
  required: ["day", "month", "year"],
};

// The service refuses a format whose compiled grammar is too large, and a date written out at each
// field takes most of it, so the format defines a date once and its fields refer to it.
const DATE_REFERENCE = { $ref: "#/$defs/date" };

const CONTACT = {
  type: "object",
  additionalProperties: false,
  properties: { name: TEXT, phone: TEXT, role: TEXT },
  required: ["name", "phone", "role"],
};

const FEE_WAVE = {
  type: "object",
  additionalProperties: false,
  properties: { amount_idr: { type: "integer" }, until: DATE_REFERENCE },
  required: ["amount_idr", "until"],
};

const PRIZE_ROW = {
  type: "object",
  additionalProperties: false,
  properties: { title: TEXT, text: TEXT },
  required: ["title", "text"],
};

/**
 * The answer schema of a reading. The given properties stand in each cabang between fee_basis and
 * topics, and every property of the answer and of a cabang is required.
 */
export const readingSchemaWith = <GivenProperties extends Record<string, object>>(
  givenProperties: GivenProperties,
  checksDescription: string,
) => {
  const cabangProperties = {
    competition_title: TEXT,
    registration_link: TEXT,
    guidebook_link: TEXT,
    contacts: { type: "array", items: CONTACT },
    location_type: { type: "string", enum: [...COMPETITION_LOCATION_VALUES, ""] },
    city: TEXT,
    registration_open: DATE_REFERENCE,
    registration_close: DATE_REFERENCE,
    registration_close_time: TEXT,
    event_start: DATE_REFERENCE,
    event_end: DATE_REFERENCE,
    submission_deadline: DATE_REFERENCE,
    result_date: DATE_REFERENCE,
    audience: { type: "array", items: { type: "string", enum: [...COMPETITION_AUDIENCE_VALUES] } },
    mode: { type: "string", enum: [...COMPETITION_MODE_VALUES, ""] },
    team_min: INTEGER_OR_ZERO,
    team_max: INTEGER_OR_ZERO,
    fee_state: { type: "string", enum: ["free", "stated", "not_stated"] },
    fee_waves: { type: "array", items: FEE_WAVE },
    fee_basis: { type: "string", enum: ["per_person", "per_team", ""] },
    ...givenProperties,
    topics: { type: "array", items: { type: "string", enum: [...COMPETITION_TOPIC_VALUES] } },
    description: TEXT,
  };
  const cabang = {
    type: "object",
    additionalProperties: false,
    properties: cabangProperties,
    required: Object.keys(cabangProperties),
  };
  const properties = {
    competition_name: TEXT,
    organizer_name: TEXT,
    source_account: TEXT,
    organizer_instagram_handle: TEXT,
    organizer_website: TEXT,
    cabang: { type: "array", items: cabang },
    awarding_date: DATE_REFERENCE,
    reading_checks: { type: "array", description: checksDescription, items: TEXT },
  };
  return {
    type: "object",
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
    $defs: { date: DATE_PARTS },
  };
};

export const READING_CHECKS_DESCRIPTION =
  "One line per check, in one of three forms. " +
  "differ | field | cabang | source: value ; source: value, for a field where two or more " +
  "sources state different values. " +
  "qr_only | field | cabang |, for a registration_link or guidebook_link the post shows only as " +
  "a QR code. " +
  "cut_off | | |, when a poster image is visibly cut off, with partial words or a missing frame. " +
  "field is one of competition_title, registration_open, registration_close, " +
  "submission_deadline, event_start, event_end, result_date, location_type, city, fee, " +
  "prize_total, prize_first, registration_link, guidebook_link. " +
  "cabang is the competition_title you gave the cabang the field belongs to, or empty when the " +
  "line holds for every cabang of the post. " +
  "source is one of poster, caption, document, website: poster is the poster images, caption is " +
  "the caption of the post, document is the attached document, website is the organiser website " +
  "page. " +
  "In a differ line, write a date as YYYY-MM-DD with 0000 for a year that is not printed, and a " +
  "fee or a prize as whole rupiah in digits, several prices separated by a comma and a space, " +
  "followed by per orang or per tim when printed. " +
  "A source that does not state the field is not listed. " +
  "Leave the array empty when there is nothing to list.";

const PRIZE_ROWS = { type: "array", items: PRIZE_ROW };

export const READING_SCHEMA = readingSchemaWith({ prizes: PRIZE_ROWS }, READING_CHECKS_DESCRIPTION);

// The schema of a request that holds the guidebook of at least one cabang. guidebook_number is 0 for
// a cabang that no guidebook of the request belongs to.
export const GUIDEBOOK_READING_SCHEMA = readingSchemaWith(
  { prizes: PRIZE_ROWS, guidebook_number: INTEGER_OR_ZERO },
  READING_CHECKS_DESCRIPTION,
);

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
  "Write every fee as whole rupiah in digits. " +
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
  "Give each cabang its own registration_link, guidebook_link, location_type, city and dates, " +
  "also when the post states one of them once for the whole competition: then write the same " +
  "value in every cabang it holds for. " +
  "Give awarding_date only when the post states the date of an awards ceremony or of an " +
  "exhibition of the winners, apart from the result announcement, and give the first day of a " +
  "range; when the post gives one date for both, give it as result_date and leave awarding_date " +
  "empty. " +
  "Give prizes as one row for each rank or group the post names, in the order of the post: " +
  "title is the rank or group as the post names it, for example Juara 1, Juara Harapan or Juara " +
  "Favorit, and text is what it receives, as the post states it, with an amount of money written " +
  "as the post prints it, for example Rp 1.000.000. Write what every participant receives as a " +
  "row of its own with the title Semua peserta. Use the title Total hadiah for a total the post " +
  "prints, and the title Hadiah when the post states a prize and names no rank or group for it. " +
  "Give each cabang the prizes that hold for it, also when the post states them once for the " +
  "whole competition. Never write a link or a phone number in a row, keep every title and every " +
  "text under 300 characters, and give at most 10 rows. Leave prizes empty when the post states " +
  "none. " +
  "Write description in your own plain sentences, in the language of the post: first what the " +
  "lomba is, then the useful information of the post that no other field of this answer holds, " +
  "such as the conditions for an entry, how an entry is sent, and what winners or every " +
  "participant receive when no field holds it. Never repeat in description a value that another " +
  "field of this answer holds, never copy a sentence of the caption, use no emoji and no list " +
  "marks, and keep description under 2000 characters, the most useful first. Quote a theme only " +
  "when the post labels it as the theme. Leave description empty when the post states neither. " +
  "Choose topics only from the allowed list. " +
  "Also list every field where the sources state different values, naming each source and its " +
  "value. " +
  "In reading_checks also list every link the post shows only as a QR code and a poster image " +
  "that is visibly cut off.";

// Follows the instruction of a request that holds the guidebook of at least one cabang.
export const GUIDEBOOK_SECTIONS_INSTRUCTION =
  "Each guidebook section names the cabang whose form field holds it. Give the values of a " +
  "section to that cabang. When a section states a value for another cabang by its name, or for " +
  "the whole competition, give it there too. When two sources disagree on a cabang, its own " +
  "guidebook wins over the guidebook of another cabang, the caption and the images. Never copy a " +
  "date, a prize, a fee or a link of one cabang to another one that the section does not name. " +
  "Keep one cabang for each guidebook section, and use the name in the form as its title when " +
  "the source prints no other label for it. Give guidebook_number as the number of the guidebook " +
  "section whose cabang this is, each number in one cabang only, and 0 for a cabang without a " +
  "guidebook section. A section that says the file could not be read still names its cabang: give " +
  "that cabang what the other sources state for it. A guidebook section is an attached document, " +
  "so in reading_checks its source is document.";
