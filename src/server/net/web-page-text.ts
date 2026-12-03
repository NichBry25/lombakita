export const WEB_PAGE_TEXT_MAX_CHARACTERS = 50_000;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
};

const MAX_CODE_POINT = 0x110000;

const ELEMENTS_WITHOUT_VISIBLE_TEXT = ["head", "script", "style", "noscript", "template", "svg"];

const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X";
      const codePoint = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      const isValid = Number.isFinite(codePoint) && codePoint > 0 && codePoint < MAX_CODE_POINT;
      return isValid ? String.fromCodePoint(codePoint) : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });

const collapseWhitespace = (text: string): string => text.replace(/\s+/g, " ").trim();

// A lazy "<tag>[\s\S]*?</tag>" regex rescans to the end of the page from every unclosed opening tag,
// which a hostile page of 2 MB turns into minutes of work. This scan moves forward only, and an
// opening tag with no closing tag runs to the end of the page, as a browser reads it.
const removeSpans = (html: string, openingSource: string, closingSource: string): string => {
  const opening = new RegExp(openingSource, "gi");
  const closing = new RegExp(closingSource, "gi");
  const kept: string[] = [];
  let position = 0;
  for (let open = opening.exec(html); open !== null; open = opening.exec(html)) {
    kept.push(html.slice(position, open.index));
    closing.lastIndex = open.index + open[0].length;
    const close = closing.exec(html);
    if (close === null) return kept.join(" ");
    position = close.index + close[0].length;
    opening.lastIndex = position;
    kept.push(" ");
  }
  kept.push(html.slice(position));
  return kept.join("");
};

const removeElement = (html: string, name: string): string =>
  removeSpans(html, `<${name}\\b[^<>]*>`, `</${name}\\s*>`);

const titleOf = (html: string): string => {
  const titleSpan = html.match(/<title\b[^<>]*>/i);
  if (titleSpan?.index === undefined) return "";
  const from = titleSpan.index + titleSpan[0].length;
  const closing = /<\/title\s*>/gi;
  closing.lastIndex = from;
  const close = closing.exec(html);
  if (close === null) return "";
  return collapseWhitespace(decodeEntities(html.slice(from, close.index)));
};

// "[^<>]*" keeps every tag match from running past the next "<", so no match rescans the page.
const BLOCK_TAG = new RegExp(
  "</?(?:p|div|br|li|ul|ol|h[1-6]|tr|td|th|table|section|article|header|footer|nav|main|aside" +
    "|form|button|label|option|dd|dt|blockquote|pre|hr)\\b[^<>]*>",
  "gi",
);

const bodyWithoutMarkup = (html: string): string => {
  const withoutElements = ELEMENTS_WITHOUT_VISIBLE_TEXT.reduce(removeElement, html);
  return removeSpans(withoutElements, "<!--", "-->")
    .replace(BLOCK_TAG, "\n")
    .replace(/<[^<>]*>/g, " ");
};

/**
 * The text a visitor reads on a page: the title first, then the body one block per line.
 * Scripts, styles and other non-text elements are dropped, and entities are decoded.
 */
export const visibleTextOfHtml = (html: string): string => {
  const title = titleOf(html);
  const bodyLines = decodeEntities(bodyWithoutMarkup(html))
    .split("\n")
    .map(collapseWhitespace)
    .filter((line) => line !== "");
  const lines = title === "" ? bodyLines : [title, ...bodyLines];
  return lines.join("\n");
};
