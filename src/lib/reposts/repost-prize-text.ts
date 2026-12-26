// A prize row is shown to every visitor, so it may not carry a way to reach the organiser.
// Client-safe.
const LINK_PATTERN =
  /(?:https?:\/\/|www\.)\S|(?<![\w.-])(?:[a-z0-9-]+\.)+(?:com|id|net|org|me|ly|gg|io|co|link|site|xyz|info|app)(?![\w-])|@(?:[a-z0-9-]+\.)+[a-z]{2,}/i;
const PHONE_PATTERN = /(?<!\d)(?<!\d[.,])(?:\+?62|0)[\s()-]*8(?:[\s.()-]*\d){7,11}(?!\d)/;

export const holdsLinkOrPhoneNumber = (text: string): boolean =>
  LINK_PATTERN.test(text) || PHONE_PATTERN.test(text);

const WHOLE_LINK_PATTERN =
  /(?:https?:\/\/|www\.)[^\s()[\]]+|[\w.+-]{0,64}@(?:[a-z0-9-]+\.)+[a-z]{2,}|(?<![\w.-])(?:[a-z0-9-]+\.)+(?:com|id|net|org|me|ly|gg|io|co|link|site|xyz|info|app)(?![\w-])(?:[/?#][^\s()[\]]*)?/gi;
const WHOLE_PHONE_PATTERN = new RegExp(PHONE_PATTERN.source, "g");
const EMPTY_BRACKETS_PATTERN = /\(\s*\)|\[\s*\]/g;
const LOOSE_END_PATTERN = /[\s:;,-]+$/;

/** The text with every link and phone number taken out, and the marks they leave behind tidied. */
export const withoutLinksAndPhoneNumbers = (text: string): string =>
  text
    .replace(WHOLE_LINK_PATTERN, " ")
    .replace(WHOLE_PHONE_PATTERN, " ")
    .replace(EMPTY_BRACKETS_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LOOSE_END_PATTERN, "");
