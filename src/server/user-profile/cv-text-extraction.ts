import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/user-profile/cv-text-extraction");

import { unzipSync } from "fflate";
import { getDocumentProxy } from "unpdf";
import { detectFileFamily } from "@/server/storage/file-signature";
import { logger } from "@/lib/logger";

const MAX_PDF_PAGES = 10;
const MAX_DOCUMENT_XML_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_CHARACTERS = 100_000;
const MIN_NON_SPACE_CHARACTERS = 40;
const DOCX_DOCUMENT_ENTRY = "word/document.xml";
const NO_TEXT = "";

type PdfTextItem = { str?: string; hasEOL?: boolean };

const extractPdfText = async (bytes: Uint8Array): Promise<string> => {
  // pdf.js takes ownership of the buffer it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const pageCount = Math.min(pdf.numPages, MAX_PDF_PAGES);
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const items = content.items as PdfTextItem[];
      const pageText = items
        .filter((item) => typeof item.str === "string")
        .map((item) => `${item.str}${item.hasEOL ? "\n" : ""}`)
        .join("");
      pageTexts.push(pageText);
    }
    return pageTexts.join("\n");
  } finally {
    await pdf.loadingTask.destroy();
  }
};

const XML_ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

const decodeXmlEntities = (text: string): string =>
  text.replace(XML_ENTITY, (whole, entity: string) => {
    if (!entity.startsWith("#")) return NAMED_ENTITIES[entity] ?? whole;
    const isHex = entity.startsWith("#x");
    const codePoint = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    if (!Number.isInteger(codePoint) || codePoint > 0x10ffff) return whole;
    return String.fromCodePoint(codePoint);
  });

// One match per element that shapes the text: a run of text, a tab, a line break, an empty
// paragraph, or the end of a paragraph.
const DOCX_TOKEN =
  /<w:t(?:\s[^>/]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\b[^>]*\/>|<w:p\b[^>]*\/>|<\/w:p>/g;

const documentXmlToLines = (xml: string): string => {
  const lines: string[] = [];
  let currentLine = "";
  for (const match of xml.matchAll(DOCX_TOKEN)) {
    const token = match[0];
    if (token.startsWith("<w:t>") || token.startsWith("<w:t ")) {
      currentLine += decodeXmlEntities(match[1] ?? "");
    } else if (token.startsWith("<w:tab")) {
      currentLine += " ";
    } else if (token.startsWith("<w:br")) {
      currentLine += "\n";
    } else if (token.startsWith("<w:p")) {
      lines.push("");
    } else {
      lines.push(currentLine);
      currentLine = "";
    }
  }
  return lines.join("\n");
};

// The size of word/document.xml is read from the zip directory by the filter, which runs before
// any entry is inflated, so an oversize or absent document is refused without inflating anything.
const readDocxDocumentXml = (bytes: Uint8Array): string | null => {
  const files = unzipSync(bytes, {
    filter: (file) =>
      file.name === DOCX_DOCUMENT_ENTRY && file.originalSize <= MAX_DOCUMENT_XML_BYTES,
  });
  const documentXml = files[DOCX_DOCUMENT_ENTRY];
  if (!documentXml) return null;
  return new TextDecoder("utf-8").decode(documentXml);
};

const extractDocxText = (bytes: Uint8Array): string => {
  const xml = readDocxDocumentXml(bytes);
  if (xml === null) return NO_TEXT;
  return documentXmlToLines(xml);
};

const hasEnoughText = (text: string): boolean =>
  text.replace(/\s+/g, "").length >= MIN_NON_SPACE_CHARACTERS;

const extractRawText = async (bytes: Uint8Array): Promise<string> => {
  const family = detectFileFamily(bytes);
  if (family === "application/pdf") return extractPdfText(bytes);
  if (family === "application/zip") return extractDocxText(bytes);
  return NO_TEXT;
};

// Reads the text of a PDF or .docx held in memory. Never throws: a file that cannot be read, has
// no text or holds under 40 characters of it gives the empty string.
export const extractCvText = async (bytes: Uint8Array): Promise<string> => {
  try {
    const rawText = await extractRawText(bytes);
    const text = rawText.slice(0, MAX_TEXT_CHARACTERS);
    return hasEnoughText(text) ? text : NO_TEXT;
  } catch (error) {
    logger.warn("profile.cv.text-extraction.failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NO_TEXT;
  }
};
