// A prize row is shown to every visitor, so it may not carry a way to reach the organiser.
// Client-safe.

// The hyphen and the dashes a phone number is typed or printed with.
const DASHES = String.raw`\-\u2010-\u2015\u2212`;
const LINK_ENDINGS =
  "com|id|net|org|me|ly|gg|io|co|link|site|xyz|info|app|gle|ee|page|store|online|shop|tech|web|biz|club|ai|be|to|cc|tv|my|dev";
const LINK_TAIL = String.raw`[^\s()[\]]`;

const WEB_ADDRESS = String.raw`(?:https?:\/\/|www\.)\S${LINK_TAIL}*`;
const EMAIL_ADDRESS = String.raw`[\w.+-]{0,64}@(?:[a-z0-9-]+\.)+[a-z]{2,}`;
const DOMAIN_NAME = String.raw`(?<![\w.-])(?:[a-z0-9-]+\.)+(?:${LINK_ENDINGS})(?![\w-])(?:[/?#]${LINK_TAIL}*)?`;
// Any ending of two to four letters counts once a path follows it.
const DOTTED_NAME_WITH_PATH = String.raw`(?<![\w.-])(?:[a-z0-9-]+\.)*[a-z0-9-]{2,}\.[a-z]{2,4}\/(?!\/)(?=\S)${LINK_TAIL}*`;
// An @ before an amount means "each", as in a number of winners at so many rupiah.
const ACCOUNT_NAME = String.raw`(?<![a-z0-9.])@(?!(?:rp|idr)\.?\s?\d)[a-z_][a-z0-9_.]{2,}`;

const MOBILE_NUMBER = String.raw`(?<!\d)(?<!\d[.,])(?:\+?62|0)[\s()${DASHES}]*8(?:[\s.()${DASHES}]*\d){7,11}(?!\d)`;
const SLASHED_MOBILE_NUMBER = String.raw`(?<![\d.,])08\d\d\/\d{3,4}\/\d{3,5}(?!\d)`;
// A number that starts at 8 also reads as an amount, so one that follows "Rp" is left alone.
const NOT_AFTER_A_NUMBER_OR_RUPIAH = String.raw`(?<![\d.,])(?<!rp\.?\s?)`;
const UNSPACED_NUMBER_FROM_8 = String.raw`${NOT_AFTER_A_NUMBER_OR_RUPIAH}8[1-9]\d{8,10}(?!\d)`;
const GROUPED_NUMBER_FROM_8 = String.raw`${NOT_AFTER_A_NUMBER_OR_RUPIAH}8[1-9]\d[\s${DASHES}]\d{3,4}[\s${DASHES}]\d{3,5}(?!\d)`;
const AREA_CODE = String.raw`0[2-79]\d{1,2}`;
const LANDLINE_NUMBER = String.raw`(?<![\d.,])(?:\(${AREA_CODE}\)|${AREA_CODE})[\s.${DASHES}]*\d{3,4}[\s.${DASHES}]*\d{2,4}(?!\d)`;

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
].join("|");

const CONTACT_PATTERN = new RegExp(CONTACT_SOURCE, "i");
const EVERY_CONTACT_PATTERN = new RegExp(CONTACT_SOURCE, "gi");
// Characters nobody sees, which would otherwise split a number or a link apart.
const INVISIBLE_PATTERN = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;
const EMPTY_BRACKETS_PATTERN = /\(\s*\)|\[\s*\]/g;
const LOOSE_END_PATTERN = /[\s:;,-]+$/;

const withoutInvisibleCharacters = (text: string): string => text.replace(INVISIBLE_PATTERN, "");

export const holdsLinkOrPhoneNumber = (text: string): boolean => {
  const visibleText = withoutInvisibleCharacters(text);
  return CONTACT_PATTERN.test(visibleText);
};

/** The text with every link, account name and phone number taken out, and the marks they leave behind tidied. */
export const withoutLinksAndPhoneNumbers = (text: string): string => {
  const visibleText = withoutInvisibleCharacters(text);
  const withoutContacts = visibleText.replace(EVERY_CONTACT_PATTERN, " ");
  const tidied = withoutContacts.replace(EMPTY_BRACKETS_PATTERN, " ").replace(/\s+/g, " ").trim();
  // An end such as ",-" belongs to an amount unless a removal left it there.
  if (withoutContacts === visibleText) return tidied;
  return tidied.replace(LOOSE_END_PATTERN, "");
};
