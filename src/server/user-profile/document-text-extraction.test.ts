// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, Zip, ZipDeflate, zipSync, type UnzipFile } from "fflate";

const { inflatedEntries, unpacked, zipReader } = vi.hoisted(() => ({
  inflatedEntries: [] as string[],
  unpacked: { bytes: 0 },
  zipReader: { afterPiece: () => {} },
}));

// Wraps the zip reader so each test can see which entries were started and how many bytes came out,
// and can act after a piece is handed to it.
vi.mock("fflate", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fflate")>();

  const recordStart = (file: UnzipFile) => {
    const start = file.start;
    file.start = () => {
      inflatedEntries.push(file.name);
      const readPiece = file.ondata;
      file.ondata = (error, data, final) => {
        unpacked.bytes += data?.length ?? 0;
        readPiece(error, data, final);
      };
      start();
    };
  };

  class RecordingUnzip extends actual.Unzip {
    constructor(onFile?: (file: UnzipFile) => void) {
      super((file) => {
        recordStart(file);
        onFile?.(file);
      });
    }

    push(chunk: Uint8Array, final?: boolean) {
      super.push(chunk, final);
      zipReader.afterPiece();
    }
  }

  return { ...actual, Unzip: RecordingUnzip };
});

// Delegates to the real reader unless a test queues a fake document for one call.
vi.mock("unpdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("unpdf")>();
  return { ...actual, getDocumentProxy: vi.fn(actual.getDocumentProxy) };
});

import { getDocumentProxy } from "unpdf";
import { readCvSections } from "@/server/user-profile/cv-reader-core";
import { extractDocumentText } from "@/server/user-profile/document-text-extraction";
import { MAX_GROWTH_FOR_DOUBLE_TEXT, measureShortestReadsMs } from "@/test/growth-timing";

beforeEach(() => {
  inflatedEntries.length = 0;
  unpacked.bytes = 0;
  zipReader.afterPiece = () => {};
});

afterEach(() => {
  vi.useRealTimers();
});

const LONG_LINE = "Universitas Indonesia, Teknik Informatika, 2018 sampai 2022";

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

describe("extractDocumentText", () => {
  it("extracts the text of a PDF", async () => {
    const text = await extractDocumentText(buildPdf(["PENDIDIKAN", LONG_LINE]));

    expect(text).toContain("PENDIDIKAN");
    expect(text).toContain("Universitas Indonesia");
  });

  it("extracts the text of a .docx", async () => {
    const xml = documentXml([
      "PENDIDIKAN",
      "Dewi &amp; Rekan, Teknik Informatika, 2018 sampai 2022",
    ]);

    const text = await extractDocumentText(buildDocx(xml));

    expect(text.split("\n")).toEqual([
      "PENDIDIKAN",
      "Dewi & Rekan, Teknik Informatika, 2018 sampai 2022",
    ]);
    expect(inflatedEntries).toEqual(["word/document.xml"]);
  });

  it("refuses a .docx whose document is over 5 MB uncompressed", async () => {
    const sixMegabytes = "kata ".repeat((6 * 1024 * 1024) / 5);
    const docx = buildDocx(documentXml([sixMegabytes]));

    const text = await extractDocumentText(docx);

    expect(text).toBe("");
    expect(inflatedEntries).toEqual([]);
  });

  it("returns empty on garbage", async () => {
    const randomBytes = Uint8Array.from({ length: 512 }, (_, index) => (index * 73 + 41) % 256);
    const zipWithoutDocument = zipSync({ "notes.txt": strToU8(LONG_LINE) });

    expect(await extractDocumentText(randomBytes)).toBe("");
    expect(await extractDocumentText(new Uint8Array(0))).toBe("");
    expect(await extractDocumentText(zipWithoutDocument)).toBe("");
    expect(inflatedEntries).toEqual([]);
  });

  it("returns empty for a document with under 40 characters of text", async () => {
    expect(await extractDocumentText(buildDocx(documentXml(["Halo"])))).toBe("");
  });
});

type PdfProxy = Awaited<ReturnType<typeof getDocumentProxy>>;

const fakePdfProxy = (getTextContent: () => Promise<{ items: Array<{ str: string }> }>) => {
  const destroy = vi.fn(async () => {});
  const proxy = {
    numPages: 1,
    getPage: async () => ({ getTextContent }),
    loadingTask: { destroy },
  } as unknown as PdfProxy;
  return { proxy, destroy };
};

describe("extractDocumentText time limit on a PDF", () => {
  const PDF_BYTES = buildPdf(["PENDIDIKAN", LONG_LINE]);

  it("gives up reading a PDF after 30 seconds", async () => {
    vi.useFakeTimers();
    const { proxy, destroy } = fakePdfProxy(() => new Promise(() => {}));
    vi.mocked(getDocumentProxy).mockResolvedValueOnce(proxy);

    const reading = extractDocumentText(PDF_BYTES);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await reading).toBe("");
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("gives up when the PDF never opens and destroys it once it opens", async () => {
    vi.useFakeTimers();
    const { proxy, destroy } = fakePdfProxy(async () => ({ items: [{ str: LONG_LINE }] }));
    vi.mocked(getDocumentProxy).mockImplementationOnce(
      () => new Promise<PdfProxy>((resolve) => setTimeout(() => resolve(proxy), 40_000)),
    );

    const reading = extractDocumentText(PDF_BYTES);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await reading).toBe("");
    expect(destroy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);

    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("a page that finishes after the deadline and before the timer gives no text", async () => {
    vi.useFakeTimers();
    const destroy = vi.fn(async () => {});
    const getTextContent = async () => {
      vi.setSystemTime(Date.now() + 30_000);
      return { items: [{ str: LONG_LINE }] };
    };
    const getPage = vi.fn(async () => ({ getTextContent }));
    const proxy = { numPages: 2, getPage, loadingTask: { destroy } } as unknown as PdfProxy;
    vi.mocked(getDocumentProxy).mockResolvedValueOnce(proxy);

    const text = await extractDocumentText(PDF_BYTES);

    expect(text).toBe("");
    expect(getPage).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("a PDF read within the limit returns its text and leaves no timer", async () => {
    vi.useFakeTimers();
    const { proxy, destroy } = fakePdfProxy(async () => ({ items: [{ str: LONG_LINE }] }));
    vi.mocked(getDocumentProxy).mockResolvedValueOnce(proxy);

    const text = await extractDocumentText(PDF_BYTES);

    expect(text).toBe(LONG_LINE);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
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
    expect(await extractDocumentText(buildDocx(documentXml([content])))).toBe(expected);
  });

  it("ends a run with no close at the next run", async () => {
    const xml = `<w:document><w:body><w:p><w:t>hilang<w:r><w:t>${LONG_LINE}</w:t></w:r></w:p></w:body></w:document>`;

    expect(await extractDocumentText(buildDocx(xml))).toBe(LONG_LINE);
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
        () => extractDocumentText(half),
        () => extractDocumentText(whole),
      );

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
      expect(inflatedEntries).toContain("word/document.xml");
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

    const text = await extractDocumentText(docx);

    expect(text).toBe(DOCUMENT_TEXT);
    expect(inflatedEntries).toEqual(["word/document.xml"]);
  });

  it("gives the first of two entries that hold the document and unpacks only that one", async () => {
    const second = documentXml(["PENGALAMAN", LONG_LINE]);
    const docx = buildDocxWithDataDescriptors([
      ["word/document.xml", strToU8(documentXml(PARAGRAPHS))],
      ["word/document.xml", strToU8(second)],
    ]);

    const text = await extractDocumentText(docx);

    expect(text).toBe(DOCUMENT_TEXT);
    expect(inflatedEntries).toEqual(["word/document.xml"]);
  });

  it("gives no text for a document that declares 4 KB and holds more than 5 MB", async () => {
    const limitBytes = 5 * 1024 * 1024;
    // DEFLATE gives at most 1,032 bytes for one byte, so this is the most one 16 KB piece holds.
    const mostFromOnePieceBytes = 16 * 1024 * 1032;
    const xml = documentXml(PARAGRAPHS) + " ".repeat(32 * 1024 * 1024);
    const docx = buildDocxDeclaring(xml, 4 * 1024);

    const text = await extractDocumentText(docx);

    expect(text).toBe("");
    expect(unpacked.bytes).toBeGreaterThan(limitBytes);
    expect(unpacked.bytes).toBeLessThan(limitBytes + mostFromOnePieceBytes);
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

    const text = await extractDocumentText(docx);

    expect(text).toBe(paragraphs.join("\n"));
  });

  it("reads a document stored without compression", async () => {
    const docx = zipSync({ "word/document.xml": [strToU8(documentXml(PARAGRAPHS)), { level: 0 }] });

    expect(await extractDocumentText(docx)).toBe(DOCUMENT_TEXT);
  });

  it("reads a document that comes after 50 other entries", async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let index = 0; index < 50; index++) {
      entries[`word/media/${index}.bin`] = strToU8(variedParagraphs(100).join(""));
    }
    entries["word/document.xml"] = strToU8(documentXml(PARAGRAPHS));

    expect(await extractDocumentText(zipSync(entries))).toBe(DOCUMENT_TEXT);
  });

  it.each([
    ["sizes in the local header", (docx: Uint8Array) => docx],
    [
      "a data descriptor after the data",
      () => buildDocxWithDataDescriptors([["word/document.xml", strToU8(xml)]]),
    ],
  ])("gives no text for a document cut short, written with %s", async (_label, rewrite) => {
    const docx = rewrite(buildDocx(xml));

    expect(await extractDocumentText(docx.subarray(0, docx.length / 2))).toBe("");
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

    expect(await extractDocumentText(docx)).toBe(DOCUMENT_TEXT);
  });

  it("gives no text when 10,001 entries come before the document", async () => {
    const docx = buildDocxAfterTinyEntries(10_001);

    expect(await extractDocumentText(docx)).toBe("");
  });

  // Local headers of empty entries named "a", as many as fit in `size` bytes, then a document, so
  // that a reader which passes over all of them has a text to give.
  const buildTinyEntries = (size: number): Uint8Array => {
    const header = new Uint8Array(31);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(26, 1, true);
    header.set(strToU8("a"), 30);
    const count = Math.floor(size / header.length);
    const headers: Uint8Array[] = Array(count).fill(header);
    const document = buildDocx(documentXml(PARAGRAPHS));
    return new Uint8Array(Buffer.concat([...headers, document]));
  };

  it(
    "takes less than 3 times as long for 10 MB of tiny entries as for 5 MB and gives no text",
    async () => {
      const half = buildTinyEntries(5 * 1024 * 1024);
      const whole = buildTinyEntries(10 * 1024 * 1024);
      let wholeText: string | undefined;

      const { halfMs, wholeMs } = await measureShortestReadsMs(
        () => extractDocumentText(half),
        async () => {
          wholeText = await extractDocumentText(whole);
        },
      );

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
      expect(wholeText).toBe("");
    },
    TIMING_TEST_TIMEOUT_MS,
  );

  it(
    "takes less than 3 times as long for 2,000 records of the document as for 1,000",
    async () => {
      const xmlToRepeat = documentXml(variedParagraphs(1000));
      const half = buildDocxNamedManyTimes(xmlToRepeat, 1000);
      const whole = buildDocxNamedManyTimes(xmlToRepeat, 2000);
      expect(await extractDocumentText(whole)).not.toBe("");

      const { halfMs, wholeMs } = await measureShortestReadsMs(
        () => extractDocumentText(half),
        () => extractDocumentText(whole),
      );

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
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

  const name = strToU8("word/document.xml");
  const header = new Uint8Array(30 + name.length);
  const view = new DataView(header.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(8, 8, true);
  view.setUint32(18, data.length, true);
  view.setUint32(22, content.length, true);
  view.setUint16(26, name.length, true);
  header.set(name, 30);
  return new Uint8Array(Buffer.concat([header, data]));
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

      expect(await extractDocumentText(crafted)).toBe("");
    },
    TIMING_TEST_TIMEOUT_MS,
  );

  it("gives no text when 1,000 milliseconds pass with pieces still to read", async () => {
    expect(docx.length).toBeGreaterThan(2 * 16 * 1024);
    jumpClockAfterFirstPiece(1_000);

    expect(await extractDocumentText(docx)).toBe("");
  });

  it("gives the text when 999 milliseconds pass with pieces still to read", async () => {
    expect(docx.length).toBeGreaterThan(2 * 16 * 1024);
    jumpClockAfterFirstPiece(999);

    expect(await extractDocumentText(docx)).toBe(paragraphs.join("\n"));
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

  const readCv = async (docx: Uint8Array) => readCvSections(await extractDocumentText(docx));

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
      expect(await extractDocumentText(whole)).toHaveLength(LARGEST_TEXT_CHARACTERS);

      const { halfMs, wholeMs } = await measureShortestReadsMs(
        () => readCv(half),
        () => readCv(whole),
      );

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
});
