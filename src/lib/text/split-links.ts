export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string };

const URL_CANDIDATE = /https?:\/\/[^\s<>"']+/gi;
// Punctuation that ends a sentence more often than an address, and characters nobody sees. The
// lookbehind lets a match start only where a run starts, so a long run is read once.
const TRAILING_MARKS = /(?<![.,;:!?)\]\p{Cf}])[.,;:!?)\]\p{Cf}]+$/u;

// The scheme, its slashes and a user part, then the host as it is written.
const WRITTEN_HOST = /^https?:[/\\]*(?:[^/\\?#]*@)?([^/\\?#]*)/i;
const PLAIN_HOST_AND_PORT = /^[a-z0-9._-]*(?::\d*)?$/i;

/** The address without the punctuation and the unseen characters at its end. */
export const withoutTrailingMarks = (address: string): string =>
  address.replace(TRAILING_MARKS, "");

/**
 * True when the written host of an http or https address holds no more than the letters a to z,
 * digits, dots, hyphens, underscores and a port. A host with other letters or marks can read as
 * another site than the one the address opens.
 */
export const holdsPlainWrittenHost = (address: string): boolean => {
  const writtenHost = WRITTEN_HOST.exec(address)?.[1] ?? "";
  return PLAIN_HOST_AND_PORT.test(writtenHost);
};

// A user name part can read as another site than the one the link opens.
const toSafeHref = (candidate: string): string | null => {
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username !== "" || url.password !== "") return null;
    return holdsPlainWrittenHost(candidate) ? url.href : null;
  } catch {
    return null;
  }
};

/**
 * Splits text written by a user into plain parts and http or https links. Nothing else becomes a
 * link, and neither does an address with a user name part or with a written host that holds more than
 * the letters a to z, digits, dots, hyphens, underscores and a port. The parts are text: a caller
 * renders them as text nodes, never as HTML.
 */
export const splitLinks = (text: string): TextPart[] => {
  const parts: TextPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_CANDIDATE)) {
    const start = match.index;
    const linkText = withoutTrailingMarks(match[0]);
    const href = toSafeHref(linkText);
    if (href === null) continue;
    if (start > cursor) parts.push({ kind: "text", text: text.slice(cursor, start) });
    parts.push({ kind: "link", text: linkText, href });
    cursor = start + linkText.length;
  }
  if (cursor < text.length) parts.push({ kind: "text", text: text.slice(cursor) });
  return parts;
};
