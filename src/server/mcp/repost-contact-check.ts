import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/repost-contact-check");

import {
  holdsLinkOrPhoneNumber,
  withoutLinksAndPhoneNumbers,
} from "@/lib/reposts/repost-prize-text";

// What the tool for a connected account counts as a way to write to or call a person. It is more
// than the shared filter of the pages counts, because nothing here has to keep a prize readable.

// Characters nobody sees and the keycap sign, any of which splits a number or a host apart.
const UNSEEN_PATTERN = /[\p{Default_Ignorable_Code_Point}\u20E3]/gu;

// An amount such as +10.000.000 also starts with a plus sign.
const GROUPED_AMOUNT = String.raw`\d{1,3}([.,])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d{1,2})?(?![.,]?\d)`;
const NUMBER_WITH_PLUS_SIGN = String.raw`\+(?!${GROUPED_AMOUNT})\d(?:[^\p{L}\p{N}]{0,3}\d){7,14}`;

const MARKS_BETWEEN_GROUPS = String.raw`[^\p{L}\p{N}]{1,3}`;
const GROUPED_MOBILE_NUMBER = String.raw`(?<!\d)(?:\+62|62|0)8\d\d${MARKS_BETWEEN_GROUPS}\d{3,4}${MARKS_BETWEEN_GROUPS}\d{2,5}`;

// The forms of a phone number that the shared filter lets through.
const OTHER_NUMBER_SOURCE = `${NUMBER_WITH_PLUS_SIGN}|${GROUPED_MOBILE_NUMBER}`;
const OTHER_NUMBER_PATTERN = new RegExp(OTHER_NUMBER_SOURCE, "u");
const EVERY_OTHER_NUMBER_PATTERN = new RegExp(OTHER_NUMBER_SOURCE, "gu");

const EMAIL_PATTERN = /[\w.+-]@(?:[a-z0-9-]+\.)+[a-z]{2,}/i;
// One of these hosts, or a host under one. A name that only ends in the same letters is another.
const CONTACT_HOST_PATTERN =
  /(?<![a-z0-9-])(?:wa\.me|whatsapp\.com|wa\.link|t\.me|telegram\.me|line\.me|lin\.ee|m\.me)(?!\.?[a-z0-9-])/i;

const MAX_DECODING_ROUNDS = 5;

const withoutUnseenCharacters = (text: string): string => text.replace(UNSEEN_PATTERN, "");

// Look-alike characters as their plain ones, and one space for each run of spaces.
const judgedFormOf = (text: string): string =>
  withoutUnseenCharacters(text).normalize("NFKC").replace(/\s+/g, " ");

export const holdsOtherNumberForm = (text: string): boolean =>
  OTHER_NUMBER_PATTERN.test(judgedFormOf(text));

const holdsContact = (text: string): boolean =>
  holdsLinkOrPhoneNumber(text) || holdsOtherNumberForm(text);

// The other forms go first, because the shared filter can take a part of one and leave the rest. A
// removal can join what is left around it into another, so it repeats until none is left.
const withoutContactsIn = (text: string): string => {
  const textForSharedFilter = holdsOtherNumberForm(text)
    ? judgedFormOf(text).replace(EVERY_OTHER_NUMBER_PATTERN, " ")
    : text;
  const cleanedText = withoutLinksAndPhoneNumbers(textForSharedFilter);
  return holdsOtherNumberForm(cleanedText) ? withoutContactsIn(cleanedText) : cleanedText;
};

// Line by line, so that line breaks stay. A contact written over two lines is found only in the
// whole text, which then loses its line breaks.
export const withoutContactsKeepingLines = (text: string): string => {
  const visibleText = withoutUnseenCharacters(text);
  const cleanedLines = visibleText.split(/\r?\n/).map(withoutContactsIn);
  const joinedText = cleanedLines.join("\n");
  if (!holdsContact(joinedText)) return joinedText;
  return withoutContactsIn(joinedText);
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
  if (CONTACT_HOST_PATTERN.test(judgedStage)) return true;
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
  // A literal + stands for a space. One that decoding brings out is a plus sign.
  const stages = decodingStagesOf(link.replaceAll("+", " "), MAX_DECODING_ROUNDS);
  return stages === null || stages.some(holdsContactInLink);
};
