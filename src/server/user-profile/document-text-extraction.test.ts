// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strToU8, zipSync, type UnzipFileFilter } from "fflate";

const { inflatedEntries } = vi.hoisted(() => ({ inflatedEntries: [] as string[] }));

// Wraps the zip reader so each test can see which entries its filter let through to be inflated.
vi.mock("fflate", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fflate")>();
  return {
    ...actual,
    unzipSync: (data: Uint8Array, options: { filter?: UnzipFileFilter } = {}) =>
      actual.unzipSync(data, {
        ...options,
        filter: (file) => {
          const accepted = options.filter ? options.filter(file) : true;
          if (accepted) inflatedEntries.push(file.name);
          return accepted;
        },
      }),
  };
});

// Delegates to the real reader unless a test queues a fake document for one call.
vi.mock("unpdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("unpdf")>();
  return { ...actual, getDocumentProxy: vi.fn(actual.getDocumentProxy) };
});

import { getDocumentProxy } from "unpdf";
import { readCvSections } from "@/server/user-profile/cv-reader-core";
import { extractDocumentText } from "@/server/user-profile/document-text-extraction";

beforeEach(() => {
  inflatedEntries.length = 0;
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

// The shortest of a few runs, so that a pause of the machine does not count.
const shortestRunMs = async (run: () => unknown): Promise<number> => {
  let shortest = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3; attempt++) {
    const startedAt = performance.now();
    await run();
    shortest = Math.min(shortest, performance.now() - startedAt);
  }
  return shortest;
};

// Twice the text takes about twice the time when the pattern is linear, and about four times when it
// is quadratic.
const MAX_GROWTH_FOR_DOUBLE_TEXT = 3;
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

      const halfMs = await shortestRunMs(() => extractDocumentText(half));
      const wholeMs = await shortestRunMs(() => extractDocumentText(whole));

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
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

  const readCvMs = async (docx: Uint8Array): Promise<number> => {
    const startedAt = performance.now();
    const text = await extractDocumentText(docx);
    readCvSections(text);
    return performance.now() - startedAt;
  };

  const MOST_ATTEMPTS = 7;
  // No new pair of reads starts after this, so a slow reader fails on its times and not on the clock.
  const ATTEMPTS_BUDGET_MS = 30_000;

  // These reads take milliseconds, so the two sizes are read in turn: a slow spell of the machine
  // then falls on both.
  const shortestReadsMs = async (half: Uint8Array, whole: Uint8Array) => {
    const shortest = { halfMs: Number.POSITIVE_INFINITY, wholeMs: Number.POSITIVE_INFINITY };
    const startedAt = performance.now();
    for (let attempt = 0; attempt < MOST_ATTEMPTS; attempt++) {
      if (performance.now() - startedAt > ATTEMPTS_BUDGET_MS) break;
      shortest.halfMs = Math.min(shortest.halfMs, await readCvMs(half));
      shortest.wholeMs = Math.min(shortest.wholeMs, await readCvMs(whole));
    }
    return shortest;
  };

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

      const { halfMs, wholeMs } = await shortestReadsMs(half, whole);

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
});
