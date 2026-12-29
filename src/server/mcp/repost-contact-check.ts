import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/repost-contact-check");

import {
  holdsLinkOrPhoneNumber,
  withoutLinksAndPhoneNumbers,
} from "@/lib/reposts/repost-prize-text";

// What the tool for a connected account counts as a way to write to or call a person. It is more
// than the shared filter of the pages counts, because nothing here has to keep a prize readable.

// Characters nobody sees and the keycap sign, any of which splits a number or a host apart.
const INVISIBLE_PATTERN = /\p{Default_Ignorable_Code_Point}/gu;
const KEYCAP_PATTERN = /\u20E3/g;
// A keycap digit, such as a list marker, is not one number with the plain digits or the plus sign
// behind it. The plus may still be the full width one here.
const KEYCAP_BEFORE_NUMBER_PATTERN = /\u20E3(?=[+\uFF0B]|\p{Nd}(?!\u20E3))/gu;

// The hyphen and the dashes a phone number is typed or printed with.
const DASHES = String.raw`\-\u2010-\u2015\u2212`;

// An amount such as +10.000.000 also starts with a plus sign. With a space and four more digits
// behind it, as in +1.555.123 4567, it is a number.
const GROUPED_AMOUNT = String.raw`\d{1,3}([.,])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d{1,2})?(?![.,]?\d)(?! \d{4})`;

// GMT+7 and UTC+7 name a time zone. A plus sign behind a digit adds to it or means "and more", so
// there it opens no number across a space or a bracket, and directly before a digit only when a
// letter stands before that digit, as in CP1+65.
const PLUS_SIGN = String.raw`(?<!(?:gmt|utc) ?\(?)(?:(?<!\d)\+(?:(?<!\d \+)[ (]{1,2})?|(?<=\p{L}\d)\+)`;
// 00 before a country code is dialled where a plus sign is written.
const DIALLED_PLUS_SIGN = String.raw`(?<![\d.,])00(?=[1-9])`;
// At most one mark stands between the last digits of a number, so that what follows it stays.
const LAST_DIGIT = String.raw`[ .${DASHES}]?\d`;
// The first eight digits can stand further apart.
const DIGITS_AFTER_PLUS_SIGN = String.raw`\d(?:[^\p{L}\p{N}]{0,3}\d){7}(?:${LAST_DIGIT}){0,7}`;
const MARKS_BETWEEN_GROUPS = String.raw`[^\p{L}\p{N}]{1,3}`;
const OPTIONAL_MARKS = `(?:${MARKS_BETWEEN_GROUPS})?`;
// An area code and six to nine digits more. The 0 that the country code stands in for is at times
// written all the same.
const LANDLINE_BEHIND_62 = String.raw`62${OPTIONAL_MARKS}(?:0${OPTIONAL_MARKS})?[2-79]\d{1,2}(?:${OPTIONAL_MARKS}\d){6}(?:${LAST_DIGIT}){0,3}(?!\d)`;
// Any other number behind 62 is left to the shared filter and the grouped mobile form. The amount
// pattern counts its own groups for its back reference, so it may stand only once in the whole source.
const NUMBER_WITH_PLUS_SIGN = `(?:${PLUS_SIGN}|${DIALLED_PLUS_SIGN})(?!${GROUPED_AMOUNT})(?:${LANDLINE_BEHIND_62}|(?!62)${DIGITS_AFTER_PLUS_SIGN})`;

// A mobile number in groups. The groups after the first may also be written as one.
const mobileNumberSource = (beginning: string, middleGroup: string): string =>
  String.raw`(?<!\d)${beginning}8\d\d${MARKS_BETWEEN_GROUPS}(?:${middleGroup}${MARKS_BETWEEN_GROUPS}\d{2,5}|\d{6,9}(?!\d))`;

const GROUPED_MOBILE_NUMBER = mobileNumberSource(
  String.raw`(?:(?:\+62|0062)(?:${MARKS_BETWEEN_GROUPS})?|62|0)`,
  String.raw`\d{3,4}`,
);
// 62.812.345.678 is an amount, so behind a bare 62 and a mark the middle group has four digits.
const MARKED_62_MOBILE_NUMBER = mobileNumberSource(`62${MARKS_BETWEEN_GROUPS}`, String.raw`\d{4}`);

// The forms of a phone number that the shared filter lets through.
const OTHER_NUMBER_SOURCE = [
  NUMBER_WITH_PLUS_SIGN,
  GROUPED_MOBILE_NUMBER,
  MARKED_62_MOBILE_NUMBER,
].join("|");
const OTHER_NUMBER_PATTERN = new RegExp(OTHER_NUMBER_SOURCE, "iu");
const EVERY_OTHER_NUMBER_PATTERN = new RegExp(OTHER_NUMBER_SOURCE, "giu");

const EMAIL_PATTERN = /[\w.+-]@(?:[a-z0-9-]+\.)+[a-z]{2,}/i;
// One of these hosts, or a host under one. A name that only ends in the same letters is another.
const CONTACT_HOSTS = String.raw`(?<![a-z0-9-])(?:wa\.me|whatsapp\.com|wa\.link|t\.me|telegram\.me|line\.me|lin\.ee|m\.me)`;
const CONTACT_HOST_PATTERN = new RegExp(String.raw`${CONTACT_HOSTS}(?!\.?[a-z0-9-])`, "i");
// Inside a link a host name alone, as in utm_source=line.me, reaches nobody.
const CONTACT_ADDRESS_PATTERN = new RegExp(String.raw`${CONTACT_HOSTS}\.?\/.`, "i");
// A + in a link stands for a space, except where it opens a number right after one of these marks.
const LITERAL_PLUS_NUMBER_PATTERN = /[=/:#]\+\d(?:(?:%20|-)*\d){7,14}(?!\d)/;
// What a removal can leave at the end. The shared filter strips it only after a removal of its own.
// It starts only where a run of these marks starts, so that a long run is read once.
const LOOSE_END_PATTERN = /(?<![\s:;,-])[\s:;,-]+$/;

const MAX_DECODING_ROUNDS = 5;

// The invisible characters go first, so that none stands between a keycap sign and what follows.
const withoutUnseenCharacters = (text: string): string =>
  text
    .replace(INVISIBLE_PATTERN, "")
    .replace(KEYCAP_BEFORE_NUMBER_PATTERN, " ")
    .replace(KEYCAP_PATTERN, "");

// Look-alike characters as their plain ones, and one space for each run of spaces.
const judgedFormOf = (text: string): string =>
  withoutUnseenCharacters(text).normalize("NFKC").replace(/\s+/g, " ");

export const holdsOtherNumberForm = (text: string): boolean =>
  OTHER_NUMBER_PATTERN.test(judgedFormOf(text));

const holdsContact = (text: string): boolean =>
  holdsLinkOrPhoneNumber(text) || holdsOtherNumberForm(text);

// The other forms go first, because the shared filter can take a part of one and leave the rest.
const withoutNumberFormsThenContacts = (text: string): string => {
  const textForSharedFilter = judgedFormOf(text).replace(EVERY_OTHER_NUMBER_PATTERN, " ");
  return withoutLinksAndPhoneNumbers(textForSharedFilter).replace(LOOSE_END_PATTERN, "");
};

// A removal can join what is left around it into another, so it repeats until none is left.
const withoutContactsIn = (text: string): string => {
  const cleanedText = holdsOtherNumberForm(text)
    ? withoutNumberFormsThenContacts(text)
    : withoutLinksAndPhoneNumbers(text);
  return holdsOtherNumberForm(cleanedText) ? withoutContactsIn(cleanedText) : cleanedText;
};

const lettersAndDigitsOf = (text: string): string =>
  judgedFormOf(text).replace(/[^\p{L}\p{N}]/gu, "");

// Every contact holds a letter or a digit, so a line that lost none held no contact and keeps its
// own characters.
const withoutContactsInLine = (line: string): string => {
  const cleanedLine = withoutContactsIn(withoutUnseenCharacters(line));
  const hasLostNothing = lettersAndDigitsOf(cleanedLine) === lettersAndDigitsOf(line);
  return hasLostNothing ? line : cleanedLine;
};

// Line by line, so that line breaks stay. A contact written over two lines is found only in the
// whole text, which then loses its line breaks.
export const withoutContactsKeepingLines = (text: string): string => {
  const joinedText = text.split(/\r?\n/).map(withoutContactsInLine).join("\n");
  const visibleText = withoutUnseenCharacters(joinedText);
  if (!holdsContact(visibleText)) return joinedText;
  return withoutContactsIn(visibleText);
};

// Every run of percent escapes is read as the text it stands for. It never throws.
const decodedOnce = (text: string): string =>
  text.replace(/(?:%[0-9a-f]{2})+/gi, (escapes) =>
    Buffer.from(escapes.replaceAll("%", ""), "hex").toString("utf8"),
  );

// The text and what each round of decoding makes of it, until it stops changing. Null when it still
// changes after the last round.
const decodingStagesOf = (text: string, roundsLeft: number): string[] | null => {
  const decodedText = decodedOnce(text);
  if (decodedText === text) return [text];
  if (roundsLeft === 0) return null;
  const laterStages = decodingStagesOf(decodedText, roundsLeft - 1);
  return laterStages && [text, ...laterStages];
};

// With its letters taken out, the only thing the shared filter can still find in a link is a phone
// number.
const holdsPhoneNumberInLink = (text: string): boolean =>
  holdsLinkOrPhoneNumber(text.replace(/\p{L}+/gu, "|")) || holdsOtherNumberForm(text);

const holdsContactInLink = (stage: string): boolean => {
  const judgedStage = judgedFormOf(stage);
  if (CONTACT_ADDRESS_PATTERN.test(judgedStage)) return true;
  if (EMAIL_PATTERN.test(judgedStage)) return true;
  return holdsPhoneNumberInLink(judgedStage);
};

/** True also for what is no web address, so that only a link that was read is ever given. */
export const isContactLink = (link: string): boolean => {
  if (!URL.canParse(link)) return true;
  const { protocol, hostname } = new URL(link);
  if (protocol !== "http:" && protocol !== "https:") return true;
  // The parsed host is in plain characters however the link spelt it.
  if (CONTACT_HOST_PATTERN.test(hostname)) return true;
  if (LITERAL_PLUS_NUMBER_PATTERN.test(link)) return true;
  // Any other literal + stands for a space. One that decoding brings out is a plus sign.
  const stages = decodingStagesOf(link.replaceAll("+", " "), MAX_DECODING_ROUNDS);
  return stages === null || stages.some(holdsContactInLink);
};
