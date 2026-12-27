// A prize row is shown to every visitor, so it may not carry a way to reach the organiser.
// Client-safe.

// The hyphen and the dashes a phone number is typed or printed with.
const DASHES = String.raw`\-\u2010-\u2015\u2212`;
const LINK_ENDINGS =
  "com|id|net|org|me|ly|gg|io|co|link|site|xyz|info|app|gle|ee|page|store|online|shop|tech|web|biz|club|ai|be|to|cc|tv|my|dev|live|events|academy|website|bio";
const LINK_TAIL = String.raw`[^\s()[\]]`;

const WEB_ADDRESS = String.raw`(?:https?:\/\/|www\.)\S${LINK_TAIL}*`;
const EMAIL_ADDRESS = String.raw`[\w.+-]{0,64}@(?:[a-z0-9-]+\.)+[a-z]{2,}`;
const DOMAIN_NAME = String.raw`(?<![a-z0-9.-])(?:[a-z0-9-]+\.)+(?:${LINK_ENDINGS})(?![a-z0-9])(?:[/?#]${LINK_TAIL}*)?`;
// Any ending of two to four letters counts once a path follows it, but not the .js of a library name.
const DOTTED_NAME_WITH_PATH = String.raw`(?<![\w.-])(?:[a-z0-9-]+\.)*[a-z0-9-]{2,}\.(?!js\/)[a-z]{2,4}\/(?!\/)(?=\S)${LINK_TAIL}*`;
// An @ before an amount or before one of these words means "each", as in a number of winners.
const EACH_AMOUNT = String.raw`(?:rp|idr)\.?\s?\d`;
const EACH_WORD = String.raw`(?:masing|sertifikat|piala|medali|trofi|uang|voucher)(?![a-z0-9_]|\.[a-z0-9])`;
const ACCOUNT_NAME = String.raw`(?<![a-z0-9.])@(?!${EACH_AMOUNT}|${EACH_WORD})[a-z_][a-z0-9_.]{2,}`;
const UNDERSCORED_ACCOUNT_NAME = String.raw`(?:@ ?)?(?<![a-z0-9])[a-z0-9]+(?:_+[a-z0-9]+)+`;

const NOT_AFTER_A_NUMBER = String.raw`(?<!\d)(?<!\d[.,])`;
const MOBILE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}(?:\+?62|0)[\s()_${DASHES}]*8(?:[\s.()_${DASHES}]*\d){7,11}(?!\d)`;
const SLASHED_MOBILE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}08\d\d ?\/ ?\d{3,4}(?: ?\/ ?)?\d{3,5}(?!\d)`;
// A number that starts at 8 also reads as an amount, so one that follows a currency is left alone,
// and so is one in three groups of thousands.
const NOT_AFTER_A_NUMBER_OR_CURRENCY = String.raw`${NOT_AFTER_A_NUMBER}(?<!(?:rp|idr|usd)\.?\s?)`;
const THOUSANDS = String.raw`8\d\d[\s.]\d{3}[\s.]000(?!\d)`;
const UNSPACED_NUMBER_FROM_8 = String.raw`${NOT_AFTER_A_NUMBER_OR_CURRENCY}8[1-9]\d{8,10}(?!\d)`;
const GROUPED_NUMBER_FROM_8 = String.raw`${NOT_AFTER_A_NUMBER_OR_CURRENCY}(?!${THOUSANDS})8[1-9]\d[\s.${DASHES}]\d{3,4}[\s.${DASHES}]\d{3,5}(?!\d)`;
const AREA_CODE = String.raw`0[2-79]\d{1,2}`;
const LANDLINE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}(?:\(${AREA_CODE}\)|${AREA_CODE})[\s.\/${DASHES}]*\d{3,4}[\s.\/${DASHES}]*\d{2,4}(?!\d)`;
// The same number behind the country code, which stands in place of the area code's 0.
const AREA_CODE_WITHOUT_0 = String.raw`[2-79]\d{1,2}`;
const INTERNATIONAL_LANDLINE_NUMBER = String.raw`${NOT_AFTER_A_NUMBER}(?:\(\+62\)|\+62)[\s.\/${DASHES}]*(?:\(${AREA_CODE_WITHOUT_0}\)|${AREA_CODE_WITHOUT_0})[\s.\/${DASHES}]*\d{3,4}[\s.\/${DASHES}]*\d{2,4}(?!\d)`;

const CONTACT_SOURCE = [
  WEB_ADDRESS,
  EMAIL_ADDRESS,
  DOMAIN_NAME,
  DOTTED_NAME_WITH_PATH,
  ACCOUNT_NAME,
  MOBILE_NUMBER,
  SLASHED_MOBILE_NUMBER,
  UNSPACED_NUMBER_FROM_8,
  GROUPED_NUMBER_FROM_8,
  LANDLINE_NUMBER,
  INTERNATIONAL_LANDLINE_NUMBER,
  UNDERSCORED_ACCOUNT_NAME,
].join("|");

const CONTACT_PATTERN = new RegExp(CONTACT_SOURCE, "i");
const EVERY_CONTACT_PATTERN = new RegExp(CONTACT_SOURCE, "gi");
// Characters nobody sees, which would otherwise split a number or a link apart.
const INVISIBLE_PATTERN = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
const EMPTY_BRACKETS_PATTERN = /\(\s*\)|\[\s*\]/g;
const LOOSE_END_PATTERN = /[\s:;,-]+$/;

const withoutInvisibleCharacters = (text: string): string => text.replace(INVISIBLE_PATTERN, "");

// The form the patterns read: full-width and other look-alike characters as their plain ones, and one
// space for each run of spaces.
const judgedFormOf = (visibleText: string): string =>
  visibleText.normalize("NFKC").replace(/\s+/g, " ");

const tidiedText = (text: string): string =>
  text.replace(EMPTY_BRACKETS_PATTERN, " ").replace(/\s+/g, " ").trim();

export const holdsLinkOrPhoneNumber = (text: string): boolean => {
  const visibleText = withoutInvisibleCharacters(text);
  return CONTACT_PATTERN.test(judgedFormOf(visibleText));
};

/**
 * The text with every link, account name and phone number taken out, and the marks they leave behind
 * tidied. A text that holds none keeps its own characters.
 */
export const withoutLinksAndPhoneNumbers = (text: string): string => {
  const visibleText = withoutInvisibleCharacters(text);
  const judgedText = judgedFormOf(visibleText);
  const withoutContacts = judgedText.replace(EVERY_CONTACT_PATTERN, " ");
  // An end such as ",-" belongs to an amount unless a removal left it there.
  if (withoutContacts === judgedText) return tidiedText(visibleText);
  return tidiedText(withoutContacts).replace(LOOSE_END_PATTERN, "");
};
