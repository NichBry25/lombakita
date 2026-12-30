// The duplicate key of a repost link. Two links with the same key are the same post.
// It ignores http versus https, a leading www, letter case of the site name, a trailing slash and
// tracking parameters. Everything else, including the path case, the other parameters and the
// fragment, has to match.

const TRACKING_PARAMETERS = new Set(["igsh", "igshid", "fbclid", "gclid", "si", "ref"]);
const TRACKING_PARAMETER_PREFIX = "utm_";

const isTrackingParameter = (name: string): boolean => {
  const lowerName = name.toLowerCase();
  return TRACKING_PARAMETERS.has(lowerName) || lowerName.startsWith(TRACKING_PARAMETER_PREFIX);
};

const parseWebUrl = (value: string): URL | null => {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  return url;
};

const withoutTrackingParameters = (url: URL): string => {
  const kept = new URLSearchParams();
  for (const [name, value] of url.searchParams) {
    if (!isTrackingParameter(name)) kept.append(name, value);
  }
  const query = kept.toString();
  return query === "" ? "" : `?${query}`;
};

/** The key of a link, or null when the text is not an http or https address. */
export const repostLinkKey = (value: string): string | null => {
  const url = parseWebUrl(value);
  if (url === null) return null;

  const host = url.host.toLowerCase().replace(/^www\./, "");
  // The lookbehind starts a match at the first slash of a run only, so a long run is read once.
  const path = url.pathname.replace(/(?<!\/)\/+$/, "");
  const query = withoutTrackingParameters(url);
  return `${host}${path}${query}${url.hash}`;
};

const isControlCodePoint = (codePoint: number): boolean =>
  codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f);

const hasWhitespaceOrControlCharacter = (value: string): boolean => {
  if (/\s/.test(value)) return true;
  for (const character of value) {
    if (isControlCodePoint(character.codePointAt(0)!)) return true;
  }
  return false;
};

const LINE_SEPARATORS = new Set(["\u2028", "\u2029"]);

/** True when the text holds a control character, a line break or a tab among them, or a Unicode line or paragraph separator. */
export const hasLineBreakOrControlCharacter = (value: string): boolean => {
  for (const character of value) {
    if (isControlCodePoint(character.codePointAt(0)!) || LINE_SEPARATORS.has(character)) {
      return true;
    }
  }
  return false;
};

/**
 * The link as stored: trimmed, and null when it is not an http or https address or still holds
 * whitespace or a control character after the trim.
 */
export const cleanRepostLink = (value: string): string | null => {
  const url = parseWebUrl(value);
  if (url === null) return null;

  const trimmed = value.trim();
  return hasWhitespaceOrControlCharacter(trimmed) ? null : trimmed;
};
