import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/user-profile/document-text-extraction");

import { Inflate } from "fflate";
import { detectFileFamily } from "@/server/storage/file-signature";
import { MAX_TEXT_CHARACTERS, readPdfText } from "@/server/user-profile/pdf-text-reader";
import { logger } from "@/lib/logger";

export type DocxReadLimits = {
  maxEntriesUpToDocument: number;
  maxDocumentXmlBytes: number;
  readTimeoutMs: number;
};

export const DOCX_READ_LIMITS: DocxReadLimits = {
  // A bound on the walk of the directory, which a file of tiny entries makes long.
  maxEntriesUpToDocument: 10_000,
  maxDocumentXmlBytes: 5 * 1024 * 1024,
  // Unpacking holds the server, and a crafted .docx within the size limits can take a minute of it.
  readTimeoutMs: 1_000,
};

const MIN_NON_SPACE_CHARACTERS = 40;
const DOCX_DOCUMENT_ENTRY = Buffer.from("word/document.xml");
const ZIP_PIECE_BYTES = 16 * 1024;
const NO_TEXT = "";

// The zip records read here.
const LOCAL_HEADER_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const DIRECTORY_RECORD_SIGNATURE = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
const END_RECORD_SIGNATURE = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const ZIP64_END_RECORD_SIGNATURE = Buffer.from([0x50, 0x4b, 0x06, 0x06]);
const ZIP64_LOCATOR_SIGNATURE = Buffer.from([0x50, 0x4b, 0x06, 0x07]);
const LOCAL_HEADER_BYTES = 30;
const DIRECTORY_RECORD_BYTES = 46;
const ZIP64_LOCATOR_BYTES = 20;
// The end record and the longest comment that can follow it.
const END_SEARCH_BYTES = 22 + 0xffff;
const ZIP64_EXTRA_ID = 0x0001;
// A 32-bit field holding this has its value in a zip64 record.
const IN_ZIP64 = 0xffffffff;
const ZIP_STORED = 0;
const ZIP_DEFLATED = 8;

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

const hasSignatureAt = (zip: Buffer, at: number, signature: Buffer): boolean =>
  zip.subarray(at, at + signature.length).equals(signature);

const readUint64 = (bytes: Buffer, at: number): number => Number(bytes.readBigUInt64LE(at));

// The locator stands right before the end record and points at the zip64 end record.
const readZip64DirectoryAt = (zip: Buffer, endRecordAt: number): number | null => {
  const locatorAt = endRecordAt - ZIP64_LOCATOR_BYTES;
  if (!hasSignatureAt(zip, locatorAt, ZIP64_LOCATOR_SIGNATURE)) return null;
  const zip64EndRecordAt = readUint64(zip, locatorAt + 8);
  if (!hasSignatureAt(zip, zip64EndRecordAt, ZIP64_END_RECORD_SIGNATURE)) return null;
  return readUint64(zip, zip64EndRecordAt + 48);
};

// Where the directory starts, or null for a file with no end record.
const findDirectoryAt = (zip: Buffer): number | null => {
  const searchFrom = Math.max(0, zip.length - END_SEARCH_BYTES);
  const foundAt = zip.subarray(searchFrom).lastIndexOf(END_RECORD_SIGNATURE);
  if (foundAt === -1) return null;
  const endRecordAt = searchFrom + foundAt;
  const directoryAt = zip.readUInt32LE(endRecordAt + 16);
  return directoryAt === IN_ZIP64 ? readZip64DirectoryAt(zip, endRecordAt) : directoryAt;
};

// The first record in the directory that names the document.
const findDocumentRecordAt = (
  zip: Buffer,
  directoryAt: number,
  maxEntries: number,
): number | null => {
  let recordAt = directoryAt;
  let entriesMet = 0;
  while (hasSignatureAt(zip, recordAt, DIRECTORY_RECORD_SIGNATURE)) {
    entriesMet += 1;
    if (entriesMet > maxEntries) throw new Error("too many zip entries");
    const nameBytes = zip.readUInt16LE(recordAt + 28);
    const extraBytes = zip.readUInt16LE(recordAt + 30);
    const commentBytes = zip.readUInt16LE(recordAt + 32);
    const nameAt = recordAt + DIRECTORY_RECORD_BYTES;
    if (zip.subarray(nameAt, nameAt + nameBytes).equals(DOCX_DOCUMENT_ENTRY)) return recordAt;
    recordAt = nameAt + nameBytes + extraBytes + commentBytes;
  }
  return null;
};

const findZip64Values = (extra: Buffer): Buffer => {
  let fieldAt = 0;
  while (fieldAt + 4 <= extra.length) {
    const valuesAt = fieldAt + 4;
    const valuesEnd = valuesAt + extra.readUInt16LE(fieldAt + 2);
    if (extra.readUInt16LE(fieldAt) === ZIP64_EXTRA_ID) return extra.subarray(valuesAt, valuesEnd);
    fieldAt = valuesEnd;
  }
  return extra.subarray(0, 0);
};

type DocumentEntry = {
  method: number;
  compressedBytes: number;
  declaredBytes: number;
  localHeaderAt: number;
};

// A field too small for its value holds 0xFFFFFFFF, and the value stands in the zip64 extra field,
// in the order of the three reads below.
const readDocumentEntry = (zip: Buffer, recordAt: number): DocumentEntry => {
  const extraAt = recordAt + DIRECTORY_RECORD_BYTES + zip.readUInt16LE(recordAt + 28);
  const extraEnd = extraAt + zip.readUInt16LE(recordAt + 30);
  const zip64Values = findZip64Values(zip.subarray(extraAt, extraEnd));
  let zip64ValueAt = 0;
  const readValue = (fieldOffset: number): number => {
    const value = zip.readUInt32LE(recordAt + fieldOffset);
    if (value !== IN_ZIP64) return value;
    const wideValue = readUint64(zip64Values, zip64ValueAt);
    zip64ValueAt += 8;
    return wideValue;
  };
  const declaredBytes = readValue(24);
  const compressedBytes = readValue(20);
  const localHeaderAt = readValue(42);
  const method = zip.readUInt16LE(recordAt + 10);
  return { method, compressedBytes, declaredBytes, localHeaderAt };
};

// The local header says only where the data begins. Its sizes can be empty, so the directory's are
// the ones used.
const readCompressedData = (zip: Buffer, entry: DocumentEntry): Buffer => {
  const headerAt = entry.localHeaderAt;
  if (!hasSignatureAt(zip, headerAt, LOCAL_HEADER_SIGNATURE)) {
    throw new Error("zip entry has no local header");
  }
  const nameBytes = zip.readUInt16LE(headerAt + 26);
  const extraBytes = zip.readUInt16LE(headerAt + 28);
  const dataAt = headerAt + LOCAL_HEADER_BYTES + nameBytes + extraBytes;
  const data = zip.subarray(dataAt, dataAt + entry.compressedBytes);
  if (data.length !== entry.compressedBytes) throw new Error("zip entry is cut short");
  return data;
};

// The bytes are counted as they come out, and none are kept once the count passes the limit. The data
// is fed in small pieces, which bounds what is unpacked before the limit and the clock are checked
// again. Null when the size or the time is passed.
const inflateWithinLimits = (
  compressed: Buffer,
  maxBytes: number,
  deadline: number,
): Buffer | null => {
  const pieces: Uint8Array[] = [];
  let unpackedBytes = 0;
  const inflate = new Inflate((piece) => {
    unpackedBytes += piece.length;
    if (unpackedBytes <= maxBytes) pieces.push(piece);
  });
  for (let start = 0; start < compressed.length; start += ZIP_PIECE_BYTES) {
    if (unpackedBytes > maxBytes) break;
    if (Date.now() >= deadline) {
      logger.warn("document.text-extraction.timed_out", {});
      return null;
    }
    const end = start + ZIP_PIECE_BYTES;
    inflate.push(compressed.subarray(start, end), end >= compressed.length);
  }
  return unpackedBytes > maxBytes ? null : Buffer.concat(pieces);
};

const unpackDocument = (
  zip: Buffer,
  entry: DocumentEntry,
  maxBytes: number,
  deadline: number,
): Buffer | null => {
  // Refused unread. A declared size can be false, so the bytes that come out are counted too.
  if (entry.declaredBytes > maxBytes) return null;
  const data = readCompressedData(zip, entry);
  if (entry.method === ZIP_DEFLATED) return inflateWithinLimits(data, maxBytes, deadline);
  if (entry.method !== ZIP_STORED) throw new Error("unknown compression type");
  return data.length > maxBytes ? null : data;
};

// Looks word/document.xml up in the directory at the end of the zip and unpacks that one entry. Only
// a whole document within the limits is returned, and anything else gives null or throws.
const readDocxDocumentXml = (bytes: Uint8Array, limits: DocxReadLimits): string | null => {
  const deadline = Date.now() + limits.readTimeoutMs;
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const directoryAt = findDirectoryAt(zip);
  if (directoryAt === null) return null;
  const recordAt = findDocumentRecordAt(zip, directoryAt, limits.maxEntriesUpToDocument);
  if (recordAt === null) return null;
  const entry = readDocumentEntry(zip, recordAt);
  const documentXml = unpackDocument(zip, entry, limits.maxDocumentXmlBytes, deadline);
  if (documentXml === null) return null;
  return new TextDecoder("utf-8").decode(documentXml);
};

const extractDocxText = (bytes: Uint8Array, limits: DocxReadLimits): string => {
  const xml = readDocxDocumentXml(bytes, limits);
  if (xml === null) return NO_TEXT;
  return documentXmlToLines(xml);
};

const hasEnoughText = (text: string): boolean =>
  text.replace(/\s+/g, "").length >= MIN_NON_SPACE_CHARACTERS;

const extractRawText = async (
  bytes: Uint8Array,
  userId: string,
  docxLimits: DocxReadLimits,
): Promise<string> => {
  const family = detectFileFamily(bytes);
  if (family === "application/pdf") return readPdfText(bytes, userId);
  if (family === "application/zip") return extractDocxText(bytes, docxLimits);
  return NO_TEXT;
};

// Reads the text of a PDF or .docx held in memory. Never throws: a file that cannot be read, has
// no text or holds under 40 characters of it gives the empty string.
export const extractDocumentText = async (
  bytes: Uint8Array,
  userId: string,
  docxLimits: DocxReadLimits = DOCX_READ_LIMITS,
): Promise<string> => {
  try {
    const rawText = await extractRawText(bytes, userId, docxLimits);
    const text = rawText.slice(0, MAX_TEXT_CHARACTERS);
    return hasEnoughText(text) ? text : NO_TEXT;
  } catch (error) {
    logger.warn("document.text-extraction.failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NO_TEXT;
  }
};
