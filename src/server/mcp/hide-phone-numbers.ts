import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/hide-phone-numbers");

import { withoutInvisibleCharacters } from "@/lib/reposts/repost-prize-text";
import { isWhatsAppChatLink } from "@/server/reposts/repost-person-link";

export const NUMBER_ON_LISTING_PAGE = "[number on the page at url]";
export const NUMBER_ON_ORGANIZER_PAGE = "[number on the page of the organizer]";

// Up to three marks between two digits, as in "0812 - 3456", and never a line break.
const GAP = String.raw`(?:[^\S\r\n]|[().\/_\-\u2010-\u2015\u2212\u00B7\u2022]){0,3}`;
const NOT_BEFORE_A_TIME = String.raw`(?![.:]\d\d(?!\d))`;
// August in 2027-08-12 and 12-08-2026, and the eighth day in 08-12-2026.
const NOT_A_DATE = String.raw`(?!(?<=\d[.\/\-])08[.\/\-]|08[ .\/\-](?:\d{1,2}[ .\/\-])?(?:19|20)\d\d(?!\d))`;
// 08.30-12.00, also behind a short date such as 08/12/26.
const NOT_A_TIME = String.raw`(?!08[.:\/\-]\d\d(?:[.\/\-]\d\d)?(?!\d)\D{1,3}\d{1,2}[.:]\d\d(?!\d))`;
const TRUNK_ZERO = String.raw`${NOT_A_DATE}${NOT_A_TIME}0${GAP}`;
const COUNTRY_CODE = String.raw`(?<!rp\.?\s?)(?:00)?62${GAP}(?:0${GAP})?`;
const UNBROKEN_REST = String.raw`\d{7,11}(?!\d)`;
const GROUPED_REST = String.raw`(?:${GAP}\d){7,11}(?!\d)${NOT_BEFORE_A_TIME}`;
const MOBILE_NUMBER = String.raw`(?<!\d)(?:${TRUNK_ZERO}|${COUNTRY_CODE})8${GAP}[1-9](?:${UNBROKEN_REST}|${GROUPED_REST})`;
const NOT_AN_AMOUNT = String.raw`(?!\d{1,3}(?:\.\d{3})+(?![.\d]))`;
const FIRST_DIGITS_AFTER_PLUS = String.raw`(?:[ (]?62${GAP}|${NOT_AN_AMOUNT}\(?[1-9])`;
const NUMBER_AFTER_PLUS = String.raw`(?<!\d)\+${FIRST_DIGITS_AFTER_PLUS}(?:${GAP}\d){6,14}(?!\d)${NOT_BEFORE_A_TIME}`;
const EVERY_PHONE_NUMBER = new RegExp(`${NUMBER_AFTER_PLUS}|${MOBILE_NUMBER}`, "gi");

const EVERY_ADDRESS =
  /(?:https?:\/\/|www\.|(?<![\w./-])(?:wa\.me|wa\.link|(?:api\.|web\.)?whatsapp\.com)\/|(?<![\w-])(?:whatsapp:\/\/|(?:tel|sms):(?=[+(]?\d)))[^\s<>"']+/gi;
const NUMBER_SCHEME = /^(?:whatsapp|tel|sms):/i;
const MARKS_AFTER_AN_ADDRESS = /[.,;:!?)\]}*_]+$/;
// What turns a digit into its emoji.
const EVERY_KEYCAP_MARK = /(?<=\d)\uFE0F?\u20E3/g;

// Bold, full-width and emoji digits as plain ones.
const toReadableForm = (text: string): string =>
  withoutInvisibleCharacters(text.normalize("NFKC")).replace(EVERY_KEYCAP_MARK, "");

const opensChatWithNumber = (address: string): boolean =>
  NUMBER_SCHEME.test(address) || isWhatsAppChatLink(address);

/**
 * The text with `phrase` in place of each phone number and of each address that opens a chat with
 * one. A text that holds none is given back unchanged.
 */
export const hidePhoneNumbers = (text: string, phrase: string): string => {
  const readableText = toReadableForm(text);
  const withoutChats = readableText.replace(EVERY_ADDRESS, (found) => {
    const address = found.replace(MARKS_AFTER_AN_ADDRESS, "");
    return opensChatWithNumber(address) ? `${phrase}${found.slice(address.length)}` : found;
  });
  const hiddenText = withoutChats.replace(EVERY_PHONE_NUMBER, phrase);
  return hiddenText === readableText ? text : hiddenText;
};
