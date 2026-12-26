// A prize row is shown to every visitor, so it may not carry a way to reach the organiser.
// Client-safe.
const LINK_PATTERN =
  /(?:https?:\/\/|www\.)\S|(?<![\w.-])(?:[a-z0-9-]+\.)+(?:com|id|net|org|me|ly|gg|io|co|link|site|xyz|info|app)(?![\w-])|@(?:[a-z0-9-]+\.)+[a-z]{2,}/i;
const PHONE_PATTERN = /(?<!\d)(?<!\d[.,])(?:\+?62|0)[\s()-]*8(?:[\s.()-]*\d){7,11}(?!\d)/;

export const holdsLinkOrPhoneNumber = (text: string): boolean =>
  LINK_PATTERN.test(text) || PHONE_PATTERN.test(text);
