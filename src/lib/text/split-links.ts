export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string };

const URL_CANDIDATE = /https?:\/\/[^\s<>"']+/gi;
// Punctuation that ends a sentence more often than an address.
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/;

const toSafeHref = (candidate: string): string | null => {
  try {
    const url = new URL(candidate);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
};

/**
 * Splits text written by a user into plain parts and http or https links. Nothing else becomes a
 * link, and the parts are text: a caller renders them as text nodes, never as HTML.
 */
export const splitLinks = (text: string): TextPart[] => {
  const parts: TextPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_CANDIDATE)) {
    const start = match.index;
    const linkText = match[0].replace(TRAILING_PUNCTUATION, "");
    const href = toSafeHref(linkText);
    if (href === null) continue;
    if (start > cursor) parts.push({ kind: "text", text: text.slice(cursor, start) });
    parts.push({ kind: "link", text: linkText, href });
    cursor = start + linkText.length;
  }
  if (cursor < text.length) parts.push({ kind: "text", text: text.slice(cursor) });
  return parts;
};
