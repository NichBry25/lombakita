import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/user-profile/document-text-extraction");

import { Unzip, UnzipInflate, type UnzipFile } from "fflate";
import { getDocumentProxy } from "unpdf";
import { detectFileFamily } from "@/server/storage/file-signature";
import { logger } from "@/lib/logger";

const MAX_PDF_PAGES = 10;
const PDF_READ_TIMEOUT_MS = 30_000;
// Unpacking holds the server, and a crafted .docx within the size limits can take a minute of it.
const DOCX_READ_TIMEOUT_MS = 1_000;
const MAX_DOCUMENT_XML_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_CHARACTERS = 100_000;
const MIN_NON_SPACE_CHARACTERS = 40;
const DOCX_DOCUMENT_ENTRY = "word/document.xml";
// The zip reader's time grows with the square of the entries it passes, so tiny ones hold the server.
const MAX_ENTRIES_UP_TO_DOCUMENT = 10_000;
const ZIP_PIECE_BYTES = 16 * 1024;
const NO_TEXT = "";

type PdfTextItem = { str?: string; hasEOL?: boolean };

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

// A read that outlives its limit and the abandoned read that later finishes both end by destroying
// the document, so the destroy is made once per document.
const destroyedPdfDocuments = new WeakSet<PdfDocument>();

const destroyPdfDocumentOnce = async (pdf: PdfDocument): Promise<void> => {
  if (destroyedPdfDocuments.has(pdf)) return;
  destroyedPdfDocuments.add(pdf);
  await pdf.loadingTask.destroy();
};

const readPdfPages = async (pdf: PdfDocument, deadline: number): Promise<string | null> => {
  const pageCount = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const pageTexts: string[] = [];
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
    if (Date.now() >= deadline) return null;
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
};

const readOpenedPdfText = async (
  opening: Promise<PdfDocument>,
  deadline: number,
): Promise<string | null> => {
  const pdf = await opening;
  try {
    return await readPdfPages(pdf, deadline);
  } finally {
    await destroyPdfDocumentOnce(pdf);
  }
};

// Gives up after PDF_READ_TIMEOUT_MS with no text, so a slow server or a file pdf.js cannot finish
// leaves the caller with no text, which each caller answers with its manual-fill message, instead
// of a request that never answers.
const extractPdfText = async (bytes: Uint8Array): Promise<string> => {
  const deadline = Date.now() + PDF_READ_TIMEOUT_MS;
  // pdf.js takes ownership of the buffer it is given, so it gets a copy.
  const opening = getDocumentProxy(new Uint8Array(bytes));
  const reading = readOpenedPdfText(opening, deadline);
  // A read that lost the race keeps running. Consume its eventual rejection without awaiting it.
  void reading.catch(() => {});

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), PDF_READ_TIMEOUT_MS);
  });
  try {
    const text = await Promise.race([reading, timeout]);
    if (text !== null) return text;

    logger.warn("document.text-extraction.timed_out", {});
    void opening.then(destroyPdfDocumentOnce, () => {});
    return NO_TEXT;
  } finally {
    clearTimeout(timer);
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
// paragraph, or the end of a paragraph. So that a crafted file costs no more than its length, a tag
// is not read past the next "<", and a run of text not past the next run or its close.
const DOCX_TOKEN =
  /<w:t(?:\s[^<>/]*)?>([^<]*(?:<(?!\/?w:t[\s>])[^<]*)*)<\/w:t>|<w:tab\s*\/>|<w:br\b[^<>]*\/>|<w:p\b[^<>]*\/>|<\/w:p>/g;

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

type UnpackedEntry = {
  pieces: Uint8Array[];
  unpackedBytes: number;
  isTooLarge: boolean;
  isEnded: boolean;
};

// A declared size over the limit is refused unread. A declared size can be false or absent, so the
// bytes are also counted as they come out, and none are kept once the count passes the limit.
const unpackWithinLimit = (file: UnzipFile): UnpackedEntry => {
  const declaredBytes = file.originalSize ?? 0;
  const isTooLarge = declaredBytes > MAX_DOCUMENT_XML_BYTES;
  const entry: UnpackedEntry = { pieces: [], unpackedBytes: 0, isTooLarge, isEnded: false };
  if (entry.isTooLarge) return entry;

  file.ondata = (error, piece, isLast) => {
    if (error) throw error;
    entry.unpackedBytes += piece.length;
    entry.isTooLarge = entry.unpackedBytes > MAX_DOCUMENT_XML_BYTES;
    if (entry.isTooLarge) return;
    entry.pieces.push(piece);
    entry.isEnded = isLast;
  };
  file.start();
  return entry;
};

// Reads the zip from its start and unpacks only the first entry named word/document.xml, so
// records in the zip directory that repeat the name cost no further unpacking. The file is fed in
// small pieces, which bounds what is unpacked before the size limit is checked again. Only a whole
// document within the limit is returned, and anything else gives null or throws.
const readDocxDocumentXml = (bytes: Uint8Array): string | null => {
  const deadline = Date.now() + DOCX_READ_TIMEOUT_MS;
  let documentEntry: UnpackedEntry | undefined;
  let entriesMet = 0;
  const unzip = new Unzip((file) => {
    if (documentEntry) return;
    entriesMet += 1;
    if (entriesMet > MAX_ENTRIES_UP_TO_DOCUMENT) throw new Error("too many zip entries");
    if (file.name !== DOCX_DOCUMENT_ENTRY) return;
    documentEntry = unpackWithinLimit(file);
  });
  unzip.register(UnzipInflate);

  const isSettled = () => documentEntry?.isEnded || documentEntry?.isTooLarge;
  for (let start = 0; start < bytes.length && !isSettled(); start += ZIP_PIECE_BYTES) {
    if (Date.now() >= deadline) {
      logger.warn("document.text-extraction.timed_out", {});
      return null;
    }
    const end = start + ZIP_PIECE_BYTES;
    unzip.push(bytes.subarray(start, end), end >= bytes.length);
  }

  if (!documentEntry?.isEnded) return null;
  const documentXml = Buffer.concat(documentEntry.pieces);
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
export const extractDocumentText = async (bytes: Uint8Array): Promise<string> => {
  try {
    const rawText = await extractRawText(bytes);
    const text = rawText.slice(0, MAX_TEXT_CHARACTERS);
    return hasEnoughText(text) ? text : NO_TEXT;
  } catch (error) {
    logger.warn("document.text-extraction.failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NO_TEXT;
  }
};
