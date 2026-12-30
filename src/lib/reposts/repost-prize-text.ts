// A prize row is shown to every visitor, so it may not carry a way to reach the organiser, and a
// guidebook name may not be a link itself. Client-safe.

import { hasLineBreakOrControlCharacter } from "@/server/reposts/repost-link-key";

// The hyphen and the dashes a phone number is typed or printed with.
const DASHES = String.raw`\-\u2010-\u2015\u2212`;
const LINK_ENDINGS =
  "com|id|net|org|me|ly|gg|io|co|link|site|xyz|info|app|gle|ee|page|store|online|shop|tech|web|biz|club|ai|be|to|cc|tv|my|dev|live|events|academy|website|bio";
const LINK_TAIL = String.raw`[^\s()[\]]`;

const WEB_ADDRESS = String.raw`(?:https?:\/\/|www\.)\S${LINK_TAIL}*`;
const EMAIL_ADDRESS = String.raw`[\w.+-]{0,64}@(?:[a-z0-9-]+\.)+[a-z]{2,}`;
const HOST_WITH_A_KNOWN_ENDING = String.raw`(?:[a-z0-9-]+\.)+(?:${LINK_ENDINGS})`;
const DOMAIN_NAME = String.raw`(?<![a-z0-9.-])${HOST_WITH_A_KNOWN_ENDING}(?![a-z0-9])(?:[/?#]${LINK_TAIL}*)?`;
// Any ending of two to four letters counts once a path follows it, but not the .js of a library name.
const DOTTED_NAME_WITH_PATH = String.raw`(?<![\w.-])(?:[a-z0-9-]+\.)*[a-z0-9-]{2,}\.(?!js\/)[a-z]{2,4}\/(?!\/)(?=\S)${LINK_TAIL}*`;
// An @ before an amount or before one of these words means "each", as in a number of winners.
const EACH_AMOUNT = String.raw`(?:rp|idr)\.?\s?\d`;
const EACH_WORD = String.raw`(?:masing|sertifikat|piala|medali|trofi|uang|voucher)(?![a-z0-9_]|\.[a-z0-9])`;
const ACCOUNT_NAME = String.raw`(?<![a-z0-9.])@(?!${EACH_AMOUNT}|${EACH_WORD})[a-z_][a-z0-9_.]{2,}`;
const NOT_AFTER_A_NUMBER = String.raw`(?<!\d)(?<!\d[.,])`;
// It begins with a letter and does not follow a number, so an amount joined to a word stays whole.
const UNDERSCORED_ACCOUNT_NAME = String.raw`(?:@ ?)?(?<![a-z0-9])${NOT_AFTER_A_NUMBER}[a-z][a-z0-9]*(?:_+[a-z0-9]+)+`;

// The middle dot and the bullet, which never stand inside an amount.
const DOTS_AT_MID_HEIGHT = String.raw`\u00B7\u2022`;
const MOBILE_GAP = String.raw`\s()_${DOTS_AT_MID_HEIGHT}${DASHES}`;
// A dot may follow +62 only, because 62.800.000.000 is an amount.
const MOBILE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}(?:\+62[.${MOBILE_GAP}]*|(?:62|0)[${MOBILE_GAP}]*)8(?:[.${MOBILE_GAP}]*\d){7,11}(?!\d)`;
const SLASHED_MOBILE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}08\d\d ?\/ ?\d{3,4}(?: ?\/ ?)?\d{3,5}(?!\d)`;
// A number that starts at 8 also reads as an amount, so one beside a currency is left alone, and
// so is one in three groups of thousands. With dots between its groups it is a phone number only
// when its middle group has four digits.
const NOT_AFTER_A_NUMBER_OR_CURRENCY = String.raw`${NOT_AFTER_A_NUMBER}(?<!(?:(?:rp|idr|usd)\.?|rp ?:|\$)\s?)`;
const NOT_BEFORE_RUPIAH = String.raw`(?!(?:[\s.]\d{3}){0,3}\s?rupiah)`;
const THOUSANDS = String.raw`8\d\d\s\d{3}\s000(?!\d)`;
const UNSPACED_NUMBER_FROM_8 = String.raw`${NOT_AFTER_A_NUMBER_OR_CURRENCY}8[1-9]\d{8,10}(?!\d)${NOT_BEFORE_RUPIAH}`;
const GROUPS_WITHOUT_DOTS = String.raw`[\s${DASHES}]\d{3,4}[\s${DASHES}]`;
const GROUPS_WITH_A_FOUR_DIGIT_MIDDLE = String.raw`[\s.${DASHES}]\d{4}[\s.${DASHES}]`;
const GROUPED_NUMBER_FROM_8 = String.raw`${NOT_AFTER_A_NUMBER_OR_CURRENCY}(?!${THOUSANDS})8[1-9]\d(?:${GROUPS_WITHOUT_DOTS}|${GROUPS_WITH_A_FOUR_DIGIT_MIDDLE})\d{3,5}(?!\d)${NOT_BEFORE_RUPIAH}`;
const AREA_CODE = String.raw`0[2-79]\d{1,2}`;
const LANDLINE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}(?:\(${AREA_CODE}\)|${AREA_CODE})[\s.\/${DASHES}]*\d{3,4}[\s.\/${DASHES}]*\d{2,4}(?!\d)`;
// The same number behind the country code, which stands in place of the area code's 0.
const AREA_CODE_WITHOUT_0 = String.raw`[2-79]\d{1,2}`;
// A bare 62 also begins an amount, so it counts only before a space and away from a currency.
const BARE_COUNTRY_CODE = String.raw`${NOT_AFTER_A_NUMBER_OR_CURRENCY}62(?= )`;
const COUNTRY_CODE = String.raw`(?:\(\+?62\)|\+62|${BARE_COUNTRY_CODE})`;
const INTERNATIONAL_LANDLINE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}${COUNTRY_CODE}[\s.\/${DASHES}]*(?:\(${AREA_CODE_WITHOUT_0}\)|${AREA_CODE_WITHOUT_0})[\s.\/${DASHES}]*\d{3,4}[\s.\/${DASHES}]*\d{2,4}(?!\d)`;
// A plus and a country code other than 62, then 9 to 15 digits in all. No dot joins its groups, so
// an amount is never read as one.
const FOREIGN_NUMBER = String.raw`(?<!\d)\+(?!62)(?:\d[\s()${DASHES}]*){8,14}\d(?!\d)`;

const contactSourceOf = (dottedNamePatterns: readonly string[]): string =>
  [
    WEB_ADDRESS,
    EMAIL_ADDRESS,
    DOMAIN_NAME,
    ...dottedNamePatterns,
    ACCOUNT_NAME,
    MOBILE_NUMBER,
    SLASHED_MOBILE_NUMBER,
    UNSPACED_NUMBER_FROM_8,
    GROUPED_NUMBER_FROM_8,
    LANDLINE_NUMBER,
    INTERNATIONAL_LANDLINE_NUMBER,
    FOREIGN_NUMBER,
    UNDERSCORED_ACCOUNT_NAME,
  ].join("|");

const CONTACT_SOURCE = contactSourceOf([DOTTED_NAME_WITH_PATH]);

// A dot with a slash alone is no address, so that "Kat.SD/MI" stays a name. A host that nothing
// follows is one only when it is the whole name, so that "Kat.AI" stays a name too.
const HOST_BEFORE_A_PATH = String.raw`(?<![a-z0-9.-])${HOST_WITH_A_KNOWN_ENDING}[/?#]`;
const HOST_AS_THE_WHOLE_NAME = String.raw`^${HOST_WITH_A_KNOWN_ENDING}$`;
const ADDRESS_IN_A_NAME_PATTERN = new RegExp(
  [WEB_ADDRESS, HOST_BEFORE_A_PATH, HOST_AS_THE_WHOLE_NAME].join("|"),
  "i",
);

const CONTACT_PATTERN = new RegExp(CONTACT_SOURCE, "i");
const EVERY_CONTACT_PATTERN = new RegExp(CONTACT_SOURCE, "gi");
// A venue writes "Gd.FT/UGM" for a building and a faculty, so a dot with a slash is no address there.
const PLACE_CONTACT_PATTERN = new RegExp(contactSourceOf([]), "i");
// Characters nobody sees, which would otherwise split a number or a link apart or stand as a name.
// U+200D is judged apart, because it joins emoji.
const UNSEEN_NAME_PATTERN =
  /[\u00AD\u034F\u061C\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u2800\u3164\uFEFF\uFFA0]/g;
const JOINER_OUTSIDE_EMOJI_PATTERN = new RegExp(
  String.raw`(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D|\u200D(?!\p{Extended_Pictographic})`,
  "gu",
);
const EMPTY_BRACKETS_PATTERN = /\(\s*\)|\[\s*\]/g;
const LOOSE_END_PATTERN = /[\s:;,-]+$/;

// A joiner between two emoji stays.
const visibleTextOf = (text: string): string =>
  text.replace(UNSEEN_NAME_PATTERN, "").replace(JOINER_OUTSIDE_EMOJI_PATTERN, "");

// The form the patterns read: full-width and other look-alike characters as their plain ones, and one
// space for each run of spaces.
const judgedFormOf = (visibleText: string): string =>
  visibleText.normalize("NFKC").replace(/\s+/g, " ");

const tidiedText = (text: string): string =>
  text.replace(EMPTY_BRACKETS_PATTERN, " ").replace(/\s+/g, " ").trim();

export const holdsLinkOrPhoneNumber = (text: string): boolean =>
  CONTACT_PATTERN.test(judgedFormOf(visibleTextOf(text)));

/** The same judgement for the venue of a competition, where a dotted name with a path passes. */
export const holdsLinkOrPhoneNumberInPlace = (place: string): boolean =>
  PLACE_CONTACT_PATTERN.test(judgedFormOf(visibleTextOf(place)));

/** A name without the characters nobody sees, trimmed. A joiner between two emoji stays. */
export const withoutUnseenNameCharacters = (name: string): string => visibleTextOf(name).trim();

/**
 * True when a guidebook name holds a control character or a web address: one that starts with
 * http://, https:// or www., a host with a known ending that a slash, a question mark or a hash
 * follows, or such a host as the whole name. A blank name is not refused, because it is no name.
 */
export const isRefusedGuidebookName = (name: string): boolean => {
  if (hasLineBreakOrControlCharacter(name)) return true;
  const visibleName = withoutUnseenNameCharacters(name);
  return ADDRESS_IN_A_NAME_PATTERN.test(judgedFormOf(visibleName));
};

// A removal can join the parts left around it into another contact, so it repeats until none is left.
const withEveryContactTakenOut = (judgedText: string): string => {
  const remainingText = tidiedText(judgedText.replace(EVERY_CONTACT_PATTERN, " "));
  if (!holdsLinkOrPhoneNumber(remainingText)) return remainingText;
  return withEveryContactTakenOut(judgedFormOf(visibleTextOf(remainingText)));
};

/**
 * The text with every link, account name and phone number taken out, and the marks they leave behind
 * tidied. A text that holds none, also once tidied, keeps its own characters.
 */
export const withoutLinksAndPhoneNumbers = (text: string): string => {
  const visibleText = visibleTextOf(text);
  const tidiedOwnText = tidiedText(visibleText);
  const holdsNone = !holdsLinkOrPhoneNumber(visibleText) && !holdsLinkOrPhoneNumber(tidiedOwnText);
  // An end such as ",-" belongs to an amount unless a removal left it there.
  if (holdsNone) return tidiedOwnText;
  const judgedText = judgedFormOf(visibleText);
  return withEveryContactTakenOut(judgedText).replace(LOOSE_END_PATTERN, "");
};
