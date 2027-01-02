import { COMPETITION_AUDIENCE_VALUES } from "@/lib/competitions/audiences";
import { COMPETITION_LOCATION_VALUES } from "@/lib/competitions/locations";
import { COMPETITION_MODE_VALUES } from "@/lib/competitions/modes";
import { COMPETITION_TOPIC_VALUES } from "@/lib/competitions/topics";

export const READING_MODEL = "claude-haiku-5-5";
export const READING_MAX_OUTPUT_TOKENS = 16_000;
// No page waits for the worker, so its answer may be longer than a form's.
export const WORKER_READING_MAX_OUTPUT_TOKENS = 32_000;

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

const HOSTED_FEE_WAVE = {
  type: "object",
  additionalProperties: false,
  properties: { amount_idr: { type: "integer" }, until: DATE_REFERENCE },
  required: ["amount_idr", "until"],
};

const REPOST_FEE_WAVE = {
  type: "object",
  additionalProperties: false,
  properties: { name: TEXT, amount_idr: { type: "integer" }, until: DATE_REFERENCE },
  required: ["name", "amount_idr", "until"],
};

const PRIZE_ROW = {
  type: "object",
  additionalProperties: false,
  properties: { title: TEXT, text: TEXT },
  required: ["title", "text"],
};

/** The format of a hosted lomba: a guidebook link and the event dates in each cabang. */
export const HOSTED_LOMBA_FORMAT = {
  inCabang: { guidebook_link: TEXT },
  eventDatesInCabang: { event_start: DATE_REFERENCE, event_end: DATE_REFERENCE },
  feeWave: HOSTED_FEE_WAVE,
  inAnswer: {},
};

const GUIDEBOOK_LINES = {
  type: "array",
  description:
    "One line per guidebook of the post, in the form name | link, or name | file N for a " +
    "guidebook section of the request, with N its number. name is what the post calls it, or empty.",
  items: TEXT,
};

// The other dates of a post are text lines, because the service refuses a format whose grammar is
// too large.
const STAGE_LINES = {
  type: "array",
  description:
    "One line per other date of the post, in the form name | first day | last day | cabang. A " +
    "day is YYYY-MM-DD with 0000 for a year that is not printed. The last day is empty for a " +
    "single day. cabang is the competition_title of the one cabang the date belongs to, or empty.",
  items: TEXT,
};

// The format of a repost: how each cabang registers, named prices, and one list of other dates and
// one guidebook list for the whole post.
const REPOST_FORMAT = {
  inCabang: { registration_ways: TEXT, registration_instructions: TEXT },
  eventDatesInCabang: {},
  feeWave: REPOST_FEE_WAVE,
  inAnswer: { stages: STAGE_LINES, guidebooks: GUIDEBOOK_LINES },
};

/**
 * The answer schema of a reading. The inCabang properties of the format stand in each cabang after
 * registration_link, its eventDatesInCabang after registration_close_time, the given properties
 * between fee_basis and topics, and its inAnswer properties before reading_checks. feeWave is the
 * format of one price row. Every property of the answer and of a cabang is required.
 */
export const readingSchemaWith = <
  GivenProperties extends Record<string, object>,
  CabangLinkProperties extends Record<string, object>,
  EventDateProperties extends Record<string, object>,
  AnswerProperties extends Record<string, object>,
>(
  givenProperties: GivenProperties,
  checksDescription: string,
  format: {
    inCabang: CabangLinkProperties;
    eventDatesInCabang: EventDateProperties;
    feeWave: object;
    inAnswer: AnswerProperties;
  },
) => {
  const cabangProperties = {
    competition_title: TEXT,
    registration_link: TEXT,
    ...format.inCabang,
    contacts: { type: "array", items: CONTACT },
    location_type: { type: "string", enum: [...COMPETITION_LOCATION_VALUES, ""] },
    city: TEXT,
    registration_open: DATE_REFERENCE,
    registration_close: DATE_REFERENCE,
    registration_close_time: TEXT,
    ...format.eventDatesInCabang,
    submission_deadline: DATE_REFERENCE,
    result_date: DATE_REFERENCE,
    audience: { type: "array", items: { type: "string", enum: [...COMPETITION_AUDIENCE_VALUES] } },
    mode: { type: "string", enum: [...COMPETITION_MODE_VALUES, ""] },
    team_min: INTEGER_OR_ZERO,
    team_max: INTEGER_OR_ZERO,
    fee_state: { type: "string", enum: ["free", "stated", "not_stated"] },
    fee_waves: { type: "array", items: format.feeWave },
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
    ...format.inAnswer,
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
  "submission_deadline, result_date, location_type, city, fee, " +
  "prize_total, prize_first, registration_link, guidebook_link, stage. " +
  "cabang is the competition_title you gave the cabang the field belongs to, or empty when the " +
  "line holds for every cabang of the post. " +
  "For a stage the third part of the line is the name of the stage in place of the cabang: " +
  "differ | stage | name of the stage | source: day ; source: day. " +
  "source is one of poster, caption, document, website: poster is the poster images, caption is " +
  "the caption of the post, document is the attached document, website is the organiser website " +
  "page. " +
  "In a differ line, write a date as YYYY-MM-DD with 0000 for a year that is not printed, and a " +
  "fee or a prize as whole rupiah in digits, several prices separated by a comma and a space, " +
  "followed by per orang or per tim when printed. " +
  "A source that does not state the field is not listed. " +
  "Leave the array empty when there is nothing to list.";

const PRIZE_ROWS = { type: "array", items: PRIZE_ROW };

export const READING_SCHEMA = readingSchemaWith(
  { prizes: PRIZE_ROWS },
  READING_CHECKS_DESCRIPTION,
  REPOST_FORMAT,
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
  "Give one cabang for each separately named competition, for example an essay competition and " +
  "a poster competition. School levels, age groups or groups of people of one competition, such " +
  "as SD, SMP and SMA or Mahasiswa and Umum, are one cabang when they share the registration " +
  "link, the dates and the prizes: give that cabang all their audiences and name the levels in " +
  "description. Give each of them a cabang of its own only when one of those facts differs " +
  "between them. Several prices of one " +
  "competition, such as Early Bird and Normal or Pelajar and Umum, are rows of fee_waves of one " +
  "cabang and never a reason for a second cabang. " +
  "When the post offers a free way and a paid way to join one competition, such as Gratis and " +
  "VIP, fee_state is stated and fee_waves holds both: the free way with the amount 0 and the " +
  "paid way with its amount, each with its name and its own last day. registration_close is " +
  "then the later of the two last days. When each way has a registration link of its own, give " +
  "the link of the free way in registration_link and write the name and the link of the paid " +
  "way in registration_instructions. " +
  "Write every fee as whole rupiah in digits. " +
  "In each row of fee_waves give name as the post prints it for that price, for example Early " +
  "Bird, Gelombang 1 or Pelajar, and leave it empty when the post prints none. Give until only " +
  "when the post prints a last day for that price. " +
  "Write a time as HH:MM on a 24 hour clock. " +
  "Copy every phone number digit by digit, with the name or label printed next to it, and give a " +
  "role only when one is printed apart from the name. " +
  "A phone number printed for registration, for example next to Daftar disini, is a contact " +
  "whose role is that printed label. It is also the way whatsapp. " +
  "Copy every link the post prints into registration_link or guidebooks by the words printed " +
  "next to it, exactly as printed, also a short link or a link without http. " +
  "Write in registration_link only what a source prints for registering. Never write there an " +
  "address you build yourself. " +
  "In registration_ways give every way the sources give to register for this cabang, separated " +
  "by a semicolon, the first of this order first: printed_link (a source prints the link of the " +
  "registration), qr_code (only a QR code leads to it), this_post (people register by a comment, " +
  "a repost, a share or another action on this very post), organiser_post (the same on another " +
  "post), organiser_profile (through the link in the bio of the organiser, or by a direct " +
  "message to it), whatsapp <number as printed>, guidebook (the post says that the guidebook " +
  "explains it), email, other (a way the text explains to the end that has nothing to open, such " +
  "as at a school or by phone), not_stated. " +
  "A follow, a like, a tag, a mention, a share to a story and a Twibbon are conditions and no " +
  'way, when a way of the list stands beside them. For example, "Follow, tag 3 teman, lalu isi ' +
  'form" has the way printed_link, and the follow and the tag stand in ' +
  "registration_instructions. They are this_post only when the post says that doing them is the " +
  "registration. " +
  "A number or an account is a way only when the post says to register there. A number for " +
  'questions, such as "CP: 0812...", is a contact and never a way. ' +
  "In registration_instructions write what a person must do before and while registering, in " +
  "your own plain sentences, in the language of the post, in the order to do it: the conditions " +
  "first, then every other way than the first one with all it needs, such as the address of the " +
  "email and its subject. It may hold an email address, a phone number, an account name and a " +
  "link that the post states as part of registering. Leave it empty when the first way is a link, " +
  "the post states no condition and no paid way has a registration link of its own. Never write " +
  "there the price, a date or what the lomba is. " +
  "Keep it under 1000 characters, with no emoji and no list marks. " +
  "In guidebooks give every guidebook link the post prints, once for the whole post, with the " +
  "name the post gives it, and one line for every guidebook section. " +
  "Give each cabang every audience the post states, also when the post states it once for the " +
  "whole competition, and never one it does not state. Umum alone is umum alone. Pelajar or " +
  "siswa without a level is sd, smp and sma_smk. A level printed in another place of the post " +
  "for the same people wins over that: when a table says Siswa and a line above it says Siswa " +
  "SMA/SMK, it is sma_smk alone. An age limit takes out every level outside it, where sd is up " +
  "to 12 years, smp 12 to 15 and sma_smk 15 to 18. The English word students without a level is " +
  "sma_smk and mahasiswa. Teachers, lecturers, researchers and professionals are umum. Leave " +
  "audience empty when the post does not state who can join. Write in description every class, " +
  "age, semester or faculty the post asks of participants, as the post prints it. " +
  "Give team_min and team_max when the post prints a team size, and 0 for each one it does not " +
  "print. " +
  "In stages give one line for every other date the post prints for the competition, such as a " +
  "technical meeting, a preliminary round, a final or the day of the event, with the name the " +
  "post prints. Do not repeat in stages the opening or the close of registration, the " +
  "submission deadline, the announcement of the results, awarding_date or the last day of a " +
  "price. Another event on the same day, such as a final on the day of the announcement, is a " +
  "stage. Name the day of the event Pelaksanaan when the post prints no name for it. Give at " +
  "most 15 lines, and never write a link or a phone number in a name. " +
  "submission_deadline is the last day on which every participant must hand in the first work " +
  "the post asks for. A later work that only finalists or a next round hand in is a stage and " +
  "never submission_deadline. result_date is the day on which the winners are announced. The " +
  "day on which finalists, semifinalists, a best five or ten or those who pass a round are " +
  "announced is a stage and never result_date, also when scores are announced with them, such " +
  "as Pengumuman Nilai dan 5 Besar. An announcement that does not say whom it is for, such as " +
  "Pengumuman, is result_date. " +
  "Give city as the post prints the place, the city or the full address with the name of the " +
  "building, under 300 characters, without a link or a phone number. A platform such as Zoom is " +
  "no place. " +
  "Give each cabang its own registration_link, registration_ways, registration_instructions, " +
  "location_type, city and dates, also when the post states one of them once for the whole " +
  "competition: then write the same value in every cabang it holds for. " +
  "Give awarding_date only when the post states the date of an awards ceremony or of an " +
  "exhibition of the winners, apart from the result announcement, and give the first day of a " +
  "range; when the post gives one date for both, give it as result_date and leave awarding_date " +
  "empty. " +
  "Give prizes as one row for each rank or group the post names, in the order of the post: " +
  "title is the rank or group as the post names it, for example Juara 1, Juara Harapan or Juara " +
  "Favorit, and text is what it receives, as the post states it, with an amount of money written " +
  "as the post prints it, for example Rp 1.000.000. Gather the ranks from every source: a rank " +
  "that stands only in the caption is a row too. Write a list such as Juara 1, 2, 3, Harapan 1 " +
  "dan 2 as one row for each rank. Write what every participant receives as a " +
  "row of its own with the title Semua peserta. Use the title Total hadiah for a total the post " +
  "prints, and the title Hadiah when the post states a prize and names no rank or group for it. " +
  "Give each cabang the prizes that hold for it, also when the post states them once for the " +
  "whole competition. Never write a link or a phone number in a row, keep every title and every " +
  "text under 300 characters, and give at most 20 rows. Leave prizes empty when the post states " +
  "none. " +
  "Write description in your own plain sentences, in the language of the post: first what the " +
  "lomba is, then the useful information of the post that no other field of this answer holds, " +
  "such as what the work must be, how the work is submitted, and what winners or every " +
  "participant receive when no field holds it. How to register stands in " +
  "registration_instructions and not in description. Never repeat in description a value that " +
  "another field of this answer holds, except the levels, classes and ages of participants, never " +
  "copy a sentence of the caption, use no emoji and no list marks, and keep description under " +
  "2000 characters, the most useful first. Quote a theme only " +
  "when the post labels it as the theme. Leave description empty when the post states neither. " +
  "Choose topics only from the allowed list. " +
  "Also list every field where the sources state different values, naming each source and its " +
  "value. " +
  "In reading_checks also list every link the post shows only as a QR code and a poster image " +
  "that is visibly cut off.";

// Follows the instruction of a request that holds at least one guidebook.
export const GUIDEBOOK_SECTIONS_INSTRUCTION =
  "Each guidebook section carries the name of that guidebook in the form, which may be the name " +
  "of a cabang. Give each value of a section to the cabang the text names, and to every cabang " +
  "when it speaks for the whole competition. When two sources disagree on a cabang, its own " +
  "guidebook wins over the guidebook of another cabang, the caption and the images. Never copy a " +
  "value of one cabang to another one. A section that says the file could not be read is no " +
  "source and no reason for a cabang. A guidebook section is an attached document, so in " +
  "reading_checks its source is document.";
