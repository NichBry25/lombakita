// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deflateSync, strToU8, Zip, ZipDeflate, zipSync, type FlateStreamHandler } from "fflate";

const { inflates, unpacked, zipReader } = vi.hoisted(() => ({
  inflates: { started: 0 },
  unpacked: { bytes: 0 },
  zipReader: { afterPiece: () => {} },
}));

// Wraps the unpacker so each test can see how often one was started and how many bytes came out, and
// can act after a piece is handed to it.
vi.mock("fflate", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fflate")>();

  class RecordingInflate extends actual.Inflate {
    constructor(onData?: FlateStreamHandler) {
      super((data, final) => {
        unpacked.bytes += data.length;
        onData?.(data, final);
      });
      inflates.started += 1;
    }

    push(chunk: Uint8Array, final?: boolean) {
      super.push(chunk, final);
      zipReader.afterPiece();
    }
  }

  return { ...actual, Inflate: RecordingInflate };
});

import { readCvSections } from "@/server/user-profile/cv-reader-core";
import {
  DOCX_READ_LIMITS,
  extractDocumentText,
} from "@/server/user-profile/document-text-extraction";
import { MAX_GROWTH_FOR_DOUBLE_TEXT, measureShortestReadsMs } from "@/test/growth-timing";

beforeEach(() => {
  inflates.started = 0;
  unpacked.bytes = 0;
  zipReader.afterPiece = () => {};
});

afterEach(() => {
  vi.useRealTimers();
});

const LONG_LINE = "Universitas Indonesia, Teknik Informatika, 2018 sampai 2022";
const USER_ID = "usr_1";

// A one-page PDF with one text line per entry, written with a real cross-reference table.
const buildPdf = (lines: string[]): Uint8Array => {
  const textOperators = lines.map((line, index) => `${index === 0 ? "" : "0 -16 Td "}(${line}) Tj`);
  const stream = `BT /F1 12 Tf 72 720 Td ${textOperators.join(" ")} ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = body.length;
  const entries = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries.join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return strToU8(body);
};

const documentXml = (paragraphs: string[]): string =>
  `<?xml version="1.0"?><w:document><w:body>${paragraphs
    .map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`)
    .join("")}</w:body></w:document>`;

const buildDocx = (xml: string): Uint8Array => zipSync({ "word/document.xml": strToU8(xml) });

const UNLIMITED_DOCUMENT_BYTES = {
  ...DOCX_READ_LIMITS,
  maxDocumentXmlBytes: Number.POSITIVE_INFINITY,
};

describe("extractDocumentText", () => {
  it("extracts the text of a PDF", async () => {
    const text = await extractDocumentText(buildPdf(["PENDIDIKAN", LONG_LINE]), USER_ID);

    expect(text).toContain("PENDIDIKAN");
    expect(text).toContain("Universitas Indonesia");
  });

  it("extracts the text of a .docx", async () => {
    const xml = documentXml([
      "PENDIDIKAN",
      "Dewi &amp; Rekan, Teknik Informatika, 2018 sampai 2022",
    ]);

    const text = await extractDocumentText(buildDocx(xml), USER_ID);

    expect(text.split("\n")).toEqual([
      "PENDIDIKAN",
      "Dewi & Rekan, Teknik Informatika, 2018 sampai 2022",
    ]);
    expect(inflates.started).toBe(1);
  });

  it("refuses a .docx whose document is over 5 MB uncompressed", async () => {
    const sixMegabytes = "kata ".repeat((6 * 1024 * 1024) / 5);
    const docx = buildDocx(documentXml([sixMegabytes]));

    const text = await extractDocumentText(docx, USER_ID);

    expect(text).toBe("");
    expect(inflates.started).toBe(0);
  });

  it("gives the text of that document when the size limit is lifted", async () => {
    const sixMegabytes = "kata ".repeat((6 * 1024 * 1024) / 5);
    const docx = buildDocx(documentXml([sixMegabytes]));

    const text = await extractDocumentText(docx, USER_ID, UNLIMITED_DOCUMENT_BYTES);

    expect(text).toBe(sixMegabytes.slice(0, 100_000));
  });

  it("returns empty on garbage", async () => {
    const randomBytes = Uint8Array.from({ length: 512 }, (_, index) => (index * 73 + 41) % 256);
    const zipWithoutDocument = zipSync({ "notes.txt": strToU8(LONG_LINE) });

    expect(await extractDocumentText(randomBytes, USER_ID)).toBe("");
    expect(await extractDocumentText(new Uint8Array(0), USER_ID)).toBe("");
    expect(await extractDocumentText(zipWithoutDocument, USER_ID)).toBe("");
    expect(inflates.started).toBe(0);
  });

  it("returns empty for a document with under 40 characters of text", async () => {
    expect(await extractDocumentText(buildDocx(documentXml(["Halo"])), USER_ID)).toBe("");
  });
});

const TIMING_TEST_TIMEOUT_MS = 120_000;

describe("the text of a .docx run that holds markup", () => {
  it.each([
    ["CDATA", `<![CDATA[${LONG_LINE} <tetap> & utuh]]>`, `<![CDATA[${LONG_LINE} <tetap> & utuh]]>`],
    [
      "an XML comment",
      `${LONG_LINE}<!-- <w:tab/> </w:p> --> selesai`,
      `${LONG_LINE}<!-- <w:tab/> </w:p> --> selesai`,
    ],
  ])("is read unchanged when it holds %s", async (_label, content, expected) => {
    expect(await extractDocumentText(buildDocx(documentXml([content])), USER_ID)).toBe(expected);
  });

  it("ends a run with no close at the next run", async () => {
    const xml = `<w:document><w:body><w:p><w:t>hilang<w:r><w:t>${LONG_LINE}</w:t></w:r></w:p></w:body></w:document>`;

    expect(await extractDocumentText(buildDocx(xml), USER_ID)).toBe(LONG_LINE);
  });
});

describe("the .docx text pattern on a crafted document", () => {
  // The largest word/document.xml the reader accepts.
  const LARGEST_XML_CHARACTERS = 5 * 1024 * 1024;

  // A tag that never ends every 5,000 characters, so that a pattern which reads on to the end of
  // the file from each of them shows it.
  const craftedDocx = (opening: string, filler: string, length: number): Uint8Array => {
    const unit = opening + filler.repeat(Math.floor(5000 / filler.length));
    return buildDocx(unit.repeat(Math.ceil(length / unit.length)).slice(0, length));
  };

  it.each([
    ["text runs with no close", "<w:t>", "<a/>"],
    ["opening tags with no end", "<w:t ", "<a "],
    ["break tags with no end", "<w:br ", "<a "],
    ["paragraph tags with no end", "<w:p ", "<a "],
  ])(
    "takes time in proportion to the size for %s",
    async (_label, opening, filler) => {
      const half = craftedDocx(opening, filler, LARGEST_XML_CHARACTERS / 2);
      const whole = craftedDocx(opening, filler, LARGEST_XML_CHARACTERS);

      const { halfMs, wholeMs } = await measureShortestReadsMs(
        () => extractDocumentText(half, USER_ID),
        () => extractDocumentText(whole, USER_ID),
      );

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
      expect(inflates.started).toBeGreaterThan(0);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
});

// A .docx whose zip directory holds the record of the document `records` times. The document
// itself is in the file once.
const buildDocxNamedManyTimes = (xml: string, records: number): Uint8Array => {
  const docx = buildDocx(xml);
  const endLength = 22;
  const end = docx.slice(docx.length - endLength);
  const endView = new DataView(end.buffer);
  const directoryStart = endView.getUint32(16, true);
  const record = docx.subarray(directoryStart, docx.length - endLength);
  endView.setUint16(8, records, true);
  endView.setUint16(10, records, true);
  endView.setUint32(12, record.length * records, true);
  const parts = [docx.subarray(0, directoryStart), ...Array(records).fill(record), end];
  return new Uint8Array(Buffer.concat(parts));
};

// A .docx whose local header and zip directory both declare `declaredBytes` for the document.
const buildDocxDeclaring = (xml: string, declaredBytes: number): Uint8Array => {
  const docx = buildDocx(xml);
  const view = new DataView(docx.buffer, docx.byteOffset, docx.byteLength);
  const directoryStart = view.getUint32(docx.length - 6, true);
  view.setUint32(22, declaredBytes, true);
  view.setUint32(directoryStart + 24, declaredBytes, true);
  return docx;
};

// A .docx written as a stream, so each entry's sizes follow its data.
const buildDocxWithDataDescriptors = (
  entries: ReadonlyArray<readonly [string, Uint8Array]>,
): Uint8Array => {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((_error, chunk) => chunks.push(chunk));
  for (const [name, content] of entries) {
    const entry = new ZipDeflate(name);
    zip.add(entry);
    entry.push(content, true);
  }
  zip.end();
  return new Uint8Array(Buffer.concat(chunks));
};

// Paragraphs that compress poorly, so that the document spans several of the pieces it is read in.
const variedParagraphs = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => {
    const words = [1, 2, 3, 4].map((word) => ((index + 1) * word * 2654435761) % 4294967296);
    return `Baris ${index} ${words.map((word) => word.toString(36)).join(" ")}`;
  });

const normalDocxEntries = (xml: string): Record<string, Uint8Array> => ({
  "[Content_Types].xml": strToU8("<Types/>"),
  "_rels/.rels": strToU8("<Relationships/>"),
  "word/document.xml": strToU8(xml),
  "word/styles.xml": strToU8("<w:styles/>"),
});

describe("the .docx zip reader", () => {
  const PARAGRAPHS = ["PENDIDIKAN", LONG_LINE];
  const DOCUMENT_TEXT = PARAGRAPHS.join("\n");

  it("gives the text of one document and unpacks it once when the directory names it 2,000 times", async () => {
    const docx = buildDocxNamedManyTimes(documentXml(PARAGRAPHS), 2000);

    const text = await extractDocumentText(docx, USER_ID);

    expect(text).toBe(DOCUMENT_TEXT);
    expect(inflates.started).toBe(1);
  });

  it("gives the first of two entries that hold the document and unpacks only that one", async () => {
    const second = documentXml(["PENGALAMAN", LONG_LINE]);
    const docx = buildDocxWithDataDescriptors([
      ["word/document.xml", strToU8(documentXml(PARAGRAPHS))],
      ["word/document.xml", strToU8(second)],
    ]);

    const text = await extractDocumentText(docx, USER_ID);

    expect(text).toBe(DOCUMENT_TEXT);
    expect(inflates.started).toBe(1);
  });

  it("gives no text for a document that declares 4 KB and holds more than 5 MB", async () => {
    const limitBytes = 5 * 1024 * 1024;
    // DEFLATE gives at most 1,032 bytes for one byte, so this is the most one 16 KB piece holds.
    const mostFromOnePieceBytes = 16 * 1024 * 1032;
    const xml = documentXml(PARAGRAPHS) + " ".repeat(32 * 1024 * 1024);
    const docx = buildDocxDeclaring(xml, 4 * 1024);

    const text = await extractDocumentText(docx, USER_ID);

    expect(text).toBe("");
    expect(unpacked.bytes).toBeGreaterThan(limitBytes);
    expect(unpacked.bytes).toBeLessThan(limitBytes + mostFromOnePieceBytes);
  });

  it("gives the text of the document that declares 4 KB when the size limit is lifted", async () => {
    const xml = documentXml(PARAGRAPHS) + " ".repeat(32 * 1024 * 1024);
    const docx = buildDocxDeclaring(xml, 4 * 1024);
    // A clock that stands still, so that a slow machine does not reach the time limit.
    vi.useFakeTimers();

    expect(await extractDocumentText(docx, USER_ID, UNLIMITED_DOCUMENT_BYTES)).toBe(DOCUMENT_TEXT);
  });

  const paragraphs = variedParagraphs(2000);
  const xml = documentXml(paragraphs);

  it.each([
    ["sizes in the local header", () => zipSync(normalDocxEntries(xml))],
    [
      "a data descriptor after the data",
      () => buildDocxWithDataDescriptors(Object.entries(normalDocxEntries(xml))),
    ],
  ])("reads a normal .docx written with %s", async (_label, build) => {
    const docx = build();
    expect(docx.length).toBeGreaterThan(2 * 16 * 1024);

    const text = await extractDocumentText(docx, USER_ID);

    expect(text).toBe(paragraphs.join("\n"));
  });

  it("reads a document stored without compression", async () => {
    const docx = zipSync({ "word/document.xml": [strToU8(documentXml(PARAGRAPHS)), { level: 0 }] });

    expect(await extractDocumentText(docx, USER_ID)).toBe(DOCUMENT_TEXT);
  });

  it("reads a document that comes after 50 other entries", async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let index = 0; index < 50; index++) {
      entries[`word/media/${index}.bin`] = strToU8(variedParagraphs(100).join(""));
    }
    entries["word/document.xml"] = strToU8(documentXml(PARAGRAPHS));

    expect(await extractDocumentText(zipSync(entries), USER_ID)).toBe(DOCUMENT_TEXT);
  });

  it.each([
    ["sizes in the local header", (docx: Uint8Array) => docx],
    [
      "a data descriptor after the data",
      () => buildDocxWithDataDescriptors([["word/document.xml", strToU8(xml)]]),
    ],
  ])("gives no text for a document cut short, written with %s", async (_label, rewrite) => {
    const docx = rewrite(buildDocx(xml));

    expect(await extractDocumentText(docx.subarray(0, docx.length / 2), USER_ID)).toBe("");
  });

  // `tinyEntries` empty entries, then the document as the last entry.
  const buildDocxAfterTinyEntries = (tinyEntries: number): Uint8Array => {
    const entries: Record<string, Uint8Array> = {};
    for (let index = 0; index < tinyEntries; index++) {
      entries[`${index}.bin`] = new Uint8Array(0);
    }
    entries["word/document.xml"] = strToU8(documentXml(PARAGRAPHS));
    return zipSync(entries, { level: 0 });
  };

  it("gives the text of a document that is entry number 10,000", async () => {
    const docx = buildDocxAfterTinyEntries(9_999);
    // A clock that stands still, so that a slow machine does not reach the time limit.
    vi.useFakeTimers();

    expect(await extractDocumentText(docx, USER_ID)).toBe(DOCUMENT_TEXT);
  });

  it("gives no text when 10,001 entries come before the document", async () => {
    const docx = buildDocxAfterTinyEntries(10_001);

    expect(await extractDocumentText(docx, USER_ID)).toBe("");
  });

  it("gives the text of that document when the entry limit is lifted", async () => {
    const docx = buildDocxAfterTinyEntries(10_001);
    const limits = { ...DOCX_READ_LIMITS, maxEntriesUpToDocument: Number.POSITIVE_INFINITY };
    vi.useFakeTimers();

    expect(await extractDocumentText(docx, USER_ID, limits)).toBe(DOCUMENT_TEXT);
  });

  it(
    "takes less than 3 times as long for 2,000 records of the document as for 1,000",
    async () => {
      const xmlToRepeat = documentXml(variedParagraphs(1000));
      const half = buildDocxNamedManyTimes(xmlToRepeat, 1000);
      const whole = buildDocxNamedManyTimes(xmlToRepeat, 2000);
      expect(await extractDocumentText(whole, USER_ID)).not.toBe("");

      const { halfMs, wholeMs } = await measureShortestReadsMs(
        () => extractDocumentText(half, USER_ID),
        () => extractDocumentText(whole, USER_ID),
      );

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
});

// A zip written field by field, for the forms that no writer at hand gives. The checksums are left at
// zero, because the reader does not check them.
type ZipEntry = {
  name: string;
  data: Uint8Array;
  declaredBytes: number;
  method?: number;
};

type ZipForm = {
  // What the local header and what follows the data say of the sizes.
  sizes?: "in the local header" | "in the directory only" | "in a descriptor with no signature";
  zip64?: boolean;
  directoryOrder?: number[];
  afterDirectory?: Uint8Array;
  comment?: Uint8Array;
};

const littleEndian = (...fields: Array<readonly [bytes: 2 | 4 | 8, value: number]>): Buffer => {
  const parts = fields.map(([bytes, value]) => {
    const part = Buffer.alloc(bytes);
    if (bytes === 8) part.writeBigUInt64LE(BigInt(value));
    else part.writeUIntLE(value, 0, bytes);
    return part;
  });
  return Buffer.concat(parts);
};

const IN_ZIP64 = 0xffffffff;

const localRecord = (entry: ZipEntry, form: ZipForm): Buffer => {
  const sizes = form.sizes ?? "in the local header";
  const inHeader = sizes === "in the local header";
  const flags = sizes === "in a descriptor with no signature" ? 0x0008 : 0;
  const compressedBytes = inHeader ? entry.data.length : 0;
  const declaredBytes = inHeader ? entry.declaredBytes : 0;
  const header = littleEndian(
    [4, 0x04034b50],
    [2, 20],
    [2, flags],
    [2, entry.method ?? 8],
    [4, 0],
    [4, 0],
    [4, compressedBytes],
    [4, declaredBytes],
    [2, entry.name.length],
    [2, 0],
  );
  const descriptor = flags
    ? littleEndian([4, 0], [4, entry.data.length], [4, entry.declaredBytes])
    : Buffer.alloc(0);
  return Buffer.concat([header, strToU8(entry.name), entry.data, descriptor]);
};

const directoryRecord = (entry: ZipEntry, localHeaderAt: number, form: ZipForm): Buffer => {
  const wide = form.zip64 === true;
  // A field of another kind stands before the zip64 one.
  const extra = wide
    ? littleEndian(
        [2, 0x000a],
        [2, 4],
        [4, 0],
        [2, 0x0001],
        [2, 24],
        [8, entry.declaredBytes],
        [8, entry.data.length],
        [8, localHeaderAt],
      )
    : Buffer.alloc(0);
  const header = littleEndian(
    [4, 0x02014b50],
    [2, 45],
    [2, 20],
    [2, 0],
    [2, entry.method ?? 8],
    [4, 0],
    [4, 0],
    [4, wide ? IN_ZIP64 : entry.data.length],
    [4, wide ? IN_ZIP64 : entry.declaredBytes],
    [2, entry.name.length],
    [2, extra.length],
    [2, 0],
    [2, 0],
    [2, 0],
    [4, 0],
    [4, wide ? IN_ZIP64 : localHeaderAt],
  );
  return Buffer.concat([header, strToU8(entry.name), extra]);
};

const zip64EndRecords = (count: number, directoryBytes: number, directoryAt: number): Buffer => {
  const endRecord = littleEndian(
    [4, 0x06064b50],
    [8, 44],
    [2, 45],
    [2, 45],
    [4, 0],
    [4, 0],
    [8, count],
    [8, count],
    [8, directoryBytes],
    [8, directoryAt],
  );
  const locator = littleEndian([4, 0x07064b50], [4, 0], [8, directoryAt + directoryBytes], [4, 1]);
  return Buffer.concat([endRecord, locator]);
};

const buildZip = (entries: ZipEntry[], form: ZipForm = {}): Uint8Array => {
  const locals = entries.map((entry) => localRecord(entry, form));
  const localHeaderAt = locals.map((_, index) => Buffer.concat(locals.slice(0, index)).length);
  const directoryAt = Buffer.concat(locals).length;
  const order = form.directoryOrder ?? entries.map((_, index) => index);
  const records = order.map((index) =>
    directoryRecord(entries[index]!, localHeaderAt[index]!, form),
  );
  const directory = Buffer.concat(records);
  const wide = form.zip64 === true;
  const zip64Records = wide
    ? zip64EndRecords(entries.length, directory.length, directoryAt)
    : Buffer.alloc(0);
  const comment = form.comment ?? new Uint8Array(0);
  const endRecord = littleEndian(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, wide ? 0xffff : entries.length],
    [2, wide ? 0xffff : entries.length],
    [4, wide ? IN_ZIP64 : directory.length],
    [4, wide ? IN_ZIP64 : directoryAt],
    [2, comment.length],
  );
  const afterDirectory = form.afterDirectory ?? new Uint8Array(0);
  const parts = [...locals, directory, afterDirectory, zip64Records, endRecord, comment];
  return new Uint8Array(Buffer.concat(parts));
};

const deflatedEntry = (name: string, content: string): ZipEntry => {
  const bytes = strToU8(content);
  return { name, data: deflateSync(bytes), declaredBytes: bytes.length };
};

describe("the forms of a .docx zip", () => {
  const PARAGRAPHS = ["PENDIDIKAN", LONG_LINE];

  it("gives no text for a stored document that declares 4 KB and holds more than 5 MB", async () => {
    const data = strToU8(documentXml(PARAGRAPHS) + " ".repeat(6 * 1024 * 1024));
    const stored = { name: "word/document.xml", data, declaredBytes: 4 * 1024, method: 0 };

    expect(await extractDocumentText(buildZip([stored]), USER_ID)).toBe("");
  });
  const DOCUMENT_TEXT = PARAGRAPHS.join("\n");
  const contentTypes = deflatedEntry("[Content_Types].xml", "<Types/>");
  const document = deflatedEntry("word/document.xml", documentXml(PARAGRAPHS));

  it.each<[string, ZipForm]>([
    [
      "a data descriptor without its signature on the last entry",
      { sizes: "in a descriptor with no signature" },
    ],
    ["its sizes only in the directory", { sizes: "in the directory only" }],
    ["its sizes and its place in zip64 fields", { zip64: true }],
    ["extra bytes after the directory", { afterDirectory: new Uint8Array(40).fill(7) }],
    ["the longest comment after the directory", { comment: new Uint8Array(0xffff).fill(65) }],
  ])("gives the text of a document with %s", async (_label, form) => {
    const docx = buildZip([contentTypes, document], form);

    expect(await extractDocumentText(docx, USER_ID)).toBe(DOCUMENT_TEXT);
  });

  it("takes the first of two entries in the order of the directory, not of the file", async () => {
    const other = deflatedEntry("word/document.xml", documentXml(["PENGALAMAN", LONG_LINE]));
    const docx = buildZip([other, document], { directoryOrder: [1, 0] });

    expect(await extractDocumentText(docx, USER_ID)).toBe(DOCUMENT_TEXT);
    expect(inflates.started).toBe(1);
  });

  it("gives no text for a whole document whose directory is cut off", async () => {
    const docx = buildZip([document]);
    const endRecordBytes = 22;

    const cut = docx.subarray(0, docx.length - endRecordBytes);

    expect(await extractDocumentText(cut, USER_ID)).toBe("");
  });
});

// Eight empty DEFLATE blocks, each with its own Huffman tables as deep as DEFLATE allows, so that
// the zip reader builds two large tables for every block and gets no output from it.
const emptyDynamicBlocks = (): Uint8Array => {
  const bits: number[] = [];
  const writeNumber = (value: number, count: number) => {
    for (let index = 0; index < count; index++) bits.push((value >> index) & 1);
  };
  const writeCode = (code: string) => bits.push(...Array.from(code, Number));

  const codeLengthOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  const codeLengthBits: Record<number, number> = { 18: 1, 1: 2, 15: 2 };
  for (let block = 0; block < 8; block++) {
    writeNumber(0, 1);
    writeNumber(2, 2);
    writeNumber(0, 5);
    writeNumber(1, 5);
    writeNumber(15, 4);
    for (const symbol of codeLengthOrder) writeNumber(codeLengthBits[symbol] ?? 0, 3);
    // Literal lengths: byte 0 has 15 bits, 255 symbols have none, the block end has 1 bit.
    writeCode("11");
    writeCode("0");
    writeNumber(138 - 11, 7);
    writeCode("0");
    writeNumber(117 - 11, 7);
    writeCode("10");
    // Distance lengths: 1 bit and 15 bits.
    writeCode("10");
    writeCode("11");
    // The block end.
    writeCode("0");
  }

  return Uint8Array.from({ length: bits.length / 8 }, (_, byte) =>
    bits.slice(byte * 8, byte * 8 + 8).reduce((value, bit, place) => value | (bit << place), 0),
  );
};

// The last block of a DEFLATE stream, holding `content` as it is.
const lastStoredBlock = (content: Uint8Array): Uint8Array => {
  const block = new Uint8Array(5 + content.length);
  const view = new DataView(block.buffer);
  view.setUint8(0, 1);
  view.setUint16(1, content.length, true);
  view.setUint16(3, ~content.length & 0xffff, true);
  block.set(content, 5);
  return block;
};

// A .docx whose document entry is `compressedBytes` of empty blocks and then `xml`.
const buildDocxInEmptyBlocks = (xml: string, compressedBytes: number): Uint8Array => {
  const content = strToU8(xml);
  const lastBlock = lastStoredBlock(content);
  const unit = emptyDynamicBlocks();
  const units = Math.floor((compressedBytes - lastBlock.length) / unit.length);
  const data = Buffer.concat([...Array<Uint8Array>(units).fill(unit), lastBlock]);

  return buildZip([{ name: "word/document.xml", data, declaredBytes: content.length }]);
};

describe("extractDocumentText time limit on a .docx", () => {
  const paragraphs = variedParagraphs(2000);
  const docx = zipSync(normalDocxEntries(documentXml(paragraphs)));

  const jumpClockAfterFirstPiece = (jumpMs: number): void => {
    vi.useFakeTimers();
    const startedAt = Date.now();
    // A fixed time, so the clock jumps once however often the zip reader is handed bytes.
    zipReader.afterPiece = () => vi.setSystemTime(startedAt + jumpMs);
  };

  it(
    "gives no text for 2 MB of empty blocks before the text of the document",
    async () => {
      const crafted = buildDocxInEmptyBlocks(documentXml([LONG_LINE]), 2 * 1024 * 1024);

      expect(await extractDocumentText(crafted, USER_ID)).toBe("");
    },
    TIMING_TEST_TIMEOUT_MS,
  );

  it(
    "gives the text behind the empty blocks when the time limit is lifted",
    async () => {
      const crafted = buildDocxInEmptyBlocks(documentXml([LONG_LINE]), 2 * 1024 * 1024);
      const limits = { ...DOCX_READ_LIMITS, readTimeoutMs: Number.POSITIVE_INFINITY };

      expect(await extractDocumentText(crafted, USER_ID, limits)).toBe(LONG_LINE);
    },
    TIMING_TEST_TIMEOUT_MS,
  );

  it("gives no text when 1,000 milliseconds pass with pieces still to read", async () => {
    expect(docx.length).toBeGreaterThan(2 * 16 * 1024);
    jumpClockAfterFirstPiece(1_000);

    expect(await extractDocumentText(docx, USER_ID)).toBe("");
  });

  it("gives the text when 999 milliseconds pass with pieces still to read", async () => {
    expect(docx.length).toBeGreaterThan(2 * 16 * 1024);
    jumpClockAfterFirstPiece(999);

    expect(await extractDocumentText(docx, USER_ID)).toBe(paragraphs.join("\n"));
  });
});

describe("the CV reader on a crafted document", () => {
  // The most text one document gives.
  const LARGEST_TEXT_CHARACTERS = 100_000;
  const AFTER_A_DATE = "Pengalaman\n2020 - 2021 x";

  // `head`, then `unit` repeated, then `tail`, `length` characters in all.
  const craftedCv = (head: string, unit: string, tail: string, length: number): Uint8Array => {
    const room = length - head.length - tail.length;
    const filler = unit.repeat(Math.ceil(room / unit.length)).slice(0, room);
    return buildDocx(documentXml([`${head}${filler}${tail}`]));
  };

  const readCv = async (docx: Uint8Array) =>
    readCvSections(await extractDocumentText(docx, USER_ID));

  it.each([
    ["commas after a date range", AFTER_A_DATE, ",", "y"],
    ["bars after a date range", AFTER_A_DATE, "|", "y"],
    ["dashes after a date range", AFTER_A_DATE, "-", "y"],
    ["dots after a link", "Portofolio\nhttps://a", ".", "x"],
    ["a run of address characters", "Ringkasan\n", "a.b_c%d+e-", ""],
    ["an address with no dot in its domain", "Ringkasan\nx@", "a-", ""],
    ["digits and brackets", AFTER_A_DATE, "(1) ", "y"],
    ["a digit and then open brackets", "Ringkasan\n1", " (", ""],
    ["open brackets with spaces", AFTER_A_DATE, "(  ", "y"],
    [
      "a bracket and a run of other spaces",
      `${AFTER_A_DATE} Koordinator divisi acara kampus(`,
      "\u00a0",
      "y",
    ],
    ["repeated month names", `${AFTER_A_DATE} `, "september ", "y"],
    ["repeated years", `${AFTER_A_DATE} `, "2020 ", "y"],
    ["short lines", "Pengalaman\n", "ab\n", ""],
    ["short lines with a date range", "Pengalaman\n", "a 2020-2021\n", ""],
    ["short lines with blank lines", "Pengalaman\n", "ab\n\n", ""],
    ["a repeated section heading", "", "about\n", ""],
  ])(
    "takes time in proportion to the length of the text for %s",
    async (_label, head, unit, tail) => {
      const half = craftedCv(head, unit, tail, LARGEST_TEXT_CHARACTERS / 2);
      const whole = craftedCv(head, unit, tail, LARGEST_TEXT_CHARACTERS);
      expect(await extractDocumentText(whole, USER_ID)).toHaveLength(LARGEST_TEXT_CHARACTERS);

      const { halfMs, wholeMs } = await measureShortestReadsMs(
        () => readCv(half),
        () => readCv(whole),
      );

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
});
