// @vitest-environment node

import { EventEmitter } from "node:events";
import { deflateSync } from "node:zlib";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import {
  createPdfTextReader,
  readPdfText,
  SERVER_LIMITS,
  startPdfTextThread,
  type PdfReaderLimits,
  type PdfThread,
  type StartPdfThread,
} from "@/server/user-profile/pdf-text-reader";

const MEGABYTE = 1024 * 1024;
const USER_ID = "usr_1";
const SOME_BYTES = new Uint8Array([1, 2, 3]);
const PAGE_LINE = "Universitas Indonesia, Teknik Informatika, 2018 sampai 2022";
const SECRET_WORD = "RAHASIA";

// A PDF with one page for each content, each content compressed, with a real cross-reference table.
const buildPdf = (pageContents: Buffer[]): Uint8Array => {
  const firstPageObject = 4;
  const kids = pageContents.map((_, index) => `${firstPageObject + index * 2} 0 R`);
  const objects: Array<string | Buffer> = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pageContents.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  pageContents.forEach((content, index) => {
    const contentObject = firstPageObject + index * 2 + 1;
    const packed = deflateSync(content);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentObject} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      Buffer.concat([
        Buffer.from(`<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`),
        packed,
        Buffer.from("\nendstream"),
      ]),
    );
  });

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const byteLength = () => parts.reduce((total, part) => total + part.length, 0);
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(byteLength());
    parts.push(Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n"));
  });
  const xrefOffset = byteLength();
  const entries = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`);
  const table = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries.join("")}`;
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  parts.push(Buffer.from(table), Buffer.from(trailer));
  return new Uint8Array(Buffer.concat(parts));
};

const textContent = (lines: string[]): Buffer => {
  const operators = lines.map((line, index) => `${index === 0 ? "" : "0 -16 Td "}(${line}) Tj`);
  return Buffer.from(`BT /F1 12 Tf 72 720 Td ${operators.join(" ")} ET`);
};

// Far more text operators than are read within a test's limit.
const buildSlowPdf = (): Uint8Array => buildPdf([Buffer.alloc(100 * 1_000_000, "(a) Tj ")]);

// The start function of the server, with each thread kept so that a test can see it end.
const startedThreads: Array<{ thread: PdfThread; exitCode: Promise<number>; answers: unknown[] }> =
  [];

const startTrackedThread: StartPdfThread = (job) => {
  const thread = startPdfTextThread(job);
  const answers: unknown[] = [];
  thread.on("message", (answer: unknown) => answers.push(answer));
  const exitCode = new Promise<number>((resolve) => thread.on("exit", resolve));
  startedThreads.push({ thread, exitCode, answers });
  return thread;
};

const realReader = (limits: Partial<PdfReaderLimits> = {}) =>
  createPdfTextReader({ ...SERVER_LIMITS, ...limits }, startTrackedThread);

// The code a thread ended with, or "still running" when it has not ended within 2 seconds. A thread
// that was stopped ends with 1, and one that finished its work ends with 0.
const exitCodeOfStartedThread = async (): Promise<number | "still running"> => {
  const started = startedThreads[0];
  if (!started) throw new Error("No thread was started");
  const stillRunning = new Promise<"still running">((resolve) =>
    setTimeout(() => resolve("still running"), 2_000),
  );
  return Promise.race([started.exitCode, stillRunning]);
};

// A thread that does nothing until the test says so, and ends only when the test lets it.
class ControlledThread extends EventEmitter {
  hasEnded = false;
  finishTermination = () => {};

  terminate = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        this.finishTermination = () => {
          this.hasEnded = true;
          resolve(1);
        };
      }),
  );
}

const controlledReader = (limits: Partial<PdfReaderLimits> = {}) => {
  const threads: ControlledThread[] = [];
  const liveThreadsAtStart: number[] = [];
  const startThread = vi.fn<StartPdfThread>(() => {
    liveThreadsAtStart.push(threads.filter((thread) => !thread.hasEnded).length);
    const thread = new ControlledThread();
    threads.push(thread);
    return thread as unknown as PdfThread;
  });
  const read = createPdfTextReader({ ...SERVER_LIMITS, ...limits }, startThread);
  return { read, threads, startThread, liveThreadsAtStart };
};

// What a reading has answered so far, without waiting for it.
const answerSoFar = (reading: Promise<string>) => {
  const answer: { text?: string } = {};
  void reading.then((text) => {
    answer.text = text;
  });
  return answer;
};

const letPendingWorkRun = () => vi.advanceTimersByTimeAsync(0);

const threadAt = (threads: ControlledThread[], index: number): ControlledThread => {
  const thread = threads[index];
  if (!thread) throw new Error(`No thread number ${index + 1} was started`);
  return thread;
};

const endThreadWithText = async (thread: ControlledThread, text = PAGE_LINE) => {
  thread.emit("message", { text });
  thread.finishTermination();
  await letPendingWorkRun();
};

const reportedMemory = () => vi.spyOn(process.memoryUsage, "rss").mockReturnValue(0);

type ReadEnding = (thread: ControlledThread) => Promise<void>;

const ENDINGS: Array<[string, ReadEnding]> = [
  [
    "text",
    async (thread) => {
      thread.emit("message", { text: PAGE_LINE });
    },
  ],
  [
    "a failure",
    async (thread) => {
      thread.emit("message", { errorName: "InvalidPDFException" });
    },
  ],
  [
    "the time limit",
    async () => {
      await vi.advanceTimersByTimeAsync(SERVER_LIMITS.readMs);
    },
  ],
  [
    "the memory limit",
    async () => {
      vi.mocked(process.memoryUsage.rss).mockReturnValue(601 * MEGABYTE);
      await vi.advanceTimersByTimeAsync(SERVER_LIMITS.memoryCheckMs);
      vi.mocked(process.memoryUsage.rss).mockReturnValue(0);
    },
  ],
  [
    "an error event",
    async (thread) => {
      thread.emit("error", new Error("the thread broke"));
    },
  ],
  [
    "the exit of the thread",
    async (thread) => {
      thread.emit("exit", 1);
    },
  ],
];

beforeEach(() => {
  vi.spyOn(logger, "debug").mockImplementation(() => {});
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(startedThreads.splice(0).map(({ thread }) => thread.terminate()));
  vi.restoreAllMocks();
});

describe("the PDF reader with its real thread", () => {
  let slowPdf: Uint8Array;

  beforeAll(() => {
    slowPdf = buildSlowPdf();
  });

  it("gives the text of a PDF of two pages", async () => {
    const pdf = buildPdf([textContent(["halaman satu"]), textContent(["halaman dua"])]);

    expect(await readPdfText(pdf, USER_ID)).toBe("halaman satu\nhalaman dua");
  });

  // Ahead of the other slow reads: memory that a finished read leaves resident is used again,
  // and then does not count as growth.
  it("stops a PDF that needs too much memory and the thread has ended", async () => {
    const read = realReader({ memoryGrowthBytes: 50 * MEGABYTE, readMs: 10_000 });

    const text = await read(slowPdf, USER_ID);

    expect(text).toBe("");
    expect(logger.warn).toHaveBeenCalledWith("document.text-extraction.too_much_memory", {});
    expect(logger.warn).not.toHaveBeenCalledWith("document.text-extraction.timed_out", {});
    expect(await exitCodeOfStartedThread()).toBe(1);
  });

  it("stops a PDF that takes too long and the thread has ended", async () => {
    const read = realReader({ readMs: 500 });

    const text = await read(slowPdf, USER_ID);

    expect(text).toBe("");
    expect(logger.warn).toHaveBeenCalledWith("document.text-extraction.timed_out", {});
    expect(await exitCodeOfStartedThread()).toBe(1);
  });

  it("the main thread goes on while a PDF is read", async () => {
    const read = realReader({ readMs: 500 });
    let ticks = 0;
    const ticking = setInterval(() => ticks++, 25);

    await read(slowPdf, USER_ID);
    clearInterval(ticking);

    expect(ticks).toBeGreaterThanOrEqual(5);
  });

  it("the thread posts at most 100,000 characters", async () => {
    // Every line at the same place, because text outside the page is not read.
    const content = Buffer.from(textContent([PAGE_LINE]).toString().repeat(2_500));
    const read = realReader();

    await read(buildPdf([content]), USER_ID);

    const [answer] = startedThreads[0]?.answers ?? [];
    expect((answer as { text: string }).text).toHaveLength(100_000);
  });

  // Reads the file and gives all that the thread printed, once the thread has ended.
  const readAndCollectOutput = async (pdf: Uint8Array): Promise<string> => {
    const printed: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write.bind(stream);
      vi.spyOn(stream, "write").mockImplementation((chunk: string | Uint8Array) => {
        printed.push(Buffer.from(chunk).toString());
        return write(chunk);
      });
    }

    await realReader()(pdf, USER_ID);
    await startedThreads[0]?.exitCode;
    await new Promise((resolve) => setTimeout(resolve, 100));
    return printed.join("");
  };

  const everyLoggerCall = (): string =>
    JSON.stringify(
      [logger.debug, logger.info, logger.warn, logger.error].map(
        (log) => vi.mocked(log).mock.calls,
      ),
    );

  it("no word of the file reaches the log from a page with an unknown operator", async () => {
    const content = Buffer.concat([textContent([PAGE_LINE]), Buffer.from(` ${SECRET_WORD}`)]);

    const output = await readAndCollectOutput(buildPdf([content]));

    expect(output).not.toContain(SECRET_WORD);
    expect(everyLoggerCall()).not.toContain(SECRET_WORD);
  });

  it("only the name of the error is logged for a file that is cut off", async () => {
    const cutOff = new TextEncoder().encode(`%PDF-1.4\n1 0 obj\n<< /Type /${SECRET_WORD} `);

    const output = await readAndCollectOutput(cutOff);

    expect(output).not.toContain(SECRET_WORD);
    expect(everyLoggerCall()).not.toContain(SECRET_WORD);
    expect(logger.warn).toHaveBeenCalledWith("document.text-extraction.failed", {
      error: "InvalidPDFException",
    });
  });

  it("keeps the caller's bytes usable", async () => {
    const pdf = buildPdf([textContent([PAGE_LINE])]);
    const bytesBefore = Buffer.from(pdf);
    const read = realReader();

    const first = await read(pdf, USER_ID);

    expect(first).toBe(PAGE_LINE);
    expect(Buffer.from(pdf).equals(bytesBefore)).toBe(true);
    expect(await read(pdf, "usr_2")).toBe(PAGE_LINE);
  });
});

describe("the order of PDF reads", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    reportedMemory();
  });

  it.each(ENDINGS)("never has two live threads when a read ends with %s", async (_label, end) => {
    const { read, threads, liveThreadsAtStart } = controlledReader();
    void read(SOME_BYTES, "usr_1");
    void read(SOME_BYTES, "usr_2");
    await letPendingWorkRun();

    await end(threadAt(threads, 0));
    await letPendingWorkRun();

    expect(threads).toHaveLength(1);
    threadAt(threads, 0).finishTermination();
    await letPendingWorkRun();
    expect(threads).toHaveLength(2);
    expect(liveThreadsAtStart).toEqual([0, 0]);
  });

  it("answers at the limit without waiting for the thread to end", async () => {
    const { read, threads } = controlledReader();
    const answer = answerSoFar(read(SOME_BYTES, USER_ID));

    await vi.advanceTimersByTimeAsync(SERVER_LIMITS.readMs);

    expect(answer.text).toBe("");
    expect(threadAt(threads, 0).terminate).toHaveBeenCalledTimes(1);
    expect(threadAt(threads, 0).hasEnded).toBe(false);
  });

  it("reads in the order the requests came", async () => {
    const { read, threads, startThread } = controlledReader();
    for (const account of [1, 2, 3]) void read(new Uint8Array([account]), `usr_${account}`);
    await letPendingWorkRun();

    await endThreadWithText(threadAt(threads, 0));
    await endThreadWithText(threadAt(threads, 1));

    expect(startThread.mock.calls.map(([job]) => job.bytes[0])).toEqual([1, 2, 3]);
  });

  it("a read that waits 20 seconds gets no text and never starts", async () => {
    const { read, threads } = controlledReader({ readMs: 60_000 });
    void read(SOME_BYTES, "usr_1");
    const answer = answerSoFar(read(SOME_BYTES, "usr_2"));

    await vi.advanceTimersByTimeAsync(19_999);
    expect(answer.text).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);

    expect(answer.text).toBe("");
    expect(logger.warn).toHaveBeenCalledWith("document.text-extraction.busy", {
      reason: "waited",
    });
    await endThreadWithText(threadAt(threads, 0));
    expect(threads).toHaveLength(1);
  });

  it("the sixth waiting read is answered at once", async () => {
    const { read } = controlledReader();
    void read(SOME_BYTES, "usr_reading");
    const waiting = [1, 2, 3, 4, 5].map((account) =>
      answerSoFar(read(SOME_BYTES, `usr_${account}`)),
    );

    const sixth = answerSoFar(read(SOME_BYTES, "usr_6"));
    await letPendingWorkRun();

    expect(sixth.text).toBe("");
    expect(logger.warn).toHaveBeenCalledWith("document.text-extraction.busy", {
      reason: "line_full",
    });
    expect(waiting.map((answer) => answer.text)).toEqual(Array(5).fill(undefined));
  });

  it("a second read of the same user is answered at once while the first reads", async () => {
    const { read, threads } = controlledReader();
    void read(SOME_BYTES, USER_ID);

    const second = answerSoFar(read(SOME_BYTES, USER_ID));
    await letPendingWorkRun();

    expect(second.text).toBe("");
    expect(logger.warn).toHaveBeenCalledWith("document.text-extraction.busy", {
      reason: "same_account",
    });
    await endThreadWithText(threadAt(threads, 0));
    void read(SOME_BYTES, USER_ID);
    await letPendingWorkRun();
    expect(threads).toHaveLength(2);
  });

  it("a second read of the same user is answered at once while the first waits", async () => {
    const { read, threads } = controlledReader();
    void read(SOME_BYTES, "usr_other");
    void read(SOME_BYTES, USER_ID);

    const second = answerSoFar(read(SOME_BYTES, USER_ID));
    await letPendingWorkRun();

    expect(second.text).toBe("");
    expect(logger.warn).toHaveBeenCalledWith("document.text-extraction.busy", {
      reason: "same_account",
    });
    await endThreadWithText(threadAt(threads, 0));
    await endThreadWithText(threadAt(threads, 1));
    void read(SOME_BYTES, USER_ID);
    await letPendingWorkRun();
    expect(threads).toHaveLength(3);
  });

  it.each<[string, string, unknown, Record<string, unknown>]>([
    ["exits", "exit", 0, { exitCode: 0 }],
    ["raises an error", "error", new TypeError("the thread broke"), { error: "TypeError" }],
  ])(
    "a thread that ends without an answer is an error in the log when it %s",
    async (_label, event, value, fields) => {
      const { read, threads } = controlledReader();
      const reading = read(SOME_BYTES, USER_ID);
      await letPendingWorkRun();

      threadAt(threads, 0).emit(event, value);

      expect(await reading).toBe("");
      expect(logger.error).toHaveBeenCalledWith("document.text-extraction.thread_failed", fields);
    },
  );

  it("leaves no timer after a read and after a wait", async () => {
    const { read, threads } = controlledReader();
    void read(SOME_BYTES, "usr_1");
    await letPendingWorkRun();
    await endThreadWithText(threadAt(threads, 0));
    expect(vi.getTimerCount()).toBe(0);

    void read(SOME_BYTES, "usr_1");
    void read(SOME_BYTES, "usr_2");
    await letPendingWorkRun();
    await endThreadWithText(threadAt(threads, 1));
    await endThreadWithText(threadAt(threads, 2));

    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(ENDINGS)("the same user can read again after %s", async (_label, end) => {
    const { read, threads } = controlledReader();
    void read(SOME_BYTES, USER_ID);
    await letPendingWorkRun();
    await end(threadAt(threads, 0));
    threadAt(threads, 0).finishTermination();
    await letPendingWorkRun();

    const again = read(SOME_BYTES, USER_ID);
    await letPendingWorkRun();
    await endThreadWithText(threadAt(threads, 1), "read again");

    expect(await again).toBe("read again");
  });

  it("the same user can read again after having waited too long", async () => {
    const { read, threads } = controlledReader({ readMs: 60_000 });
    void read(SOME_BYTES, "usr_other");
    void read(SOME_BYTES, USER_ID);
    await vi.advanceTimersByTimeAsync(SERVER_LIMITS.waitMs);

    const again = read(SOME_BYTES, USER_ID);
    await letPendingWorkRun();
    await endThreadWithText(threadAt(threads, 0));
    await endThreadWithText(threadAt(threads, 1), "read again");

    expect(await again).toBe("read again");
  });

  it("the same user and another can read after the memory reading at the start throws", async () => {
    const { read, threads } = controlledReader();
    vi.mocked(process.memoryUsage.rss).mockImplementationOnce(() => {
      throw new Error("no memory reading");
    });

    expect(await read(SOME_BYTES, USER_ID)).toBe("");

    const again = read(SOME_BYTES, USER_ID);
    const another = read(SOME_BYTES, "usr_2");
    await letPendingWorkRun();
    await endThreadWithText(threadAt(threads, 0), "read again");
    await endThreadWithText(threadAt(threads, 1), "read by another");
    expect(await again).toBe("read again");
    expect(await another).toBe("read by another");
  });

  it("the same user can read again after a start function that throws", async () => {
    const { read, threads, startThread } = controlledReader();
    startThread.mockImplementationOnce(() => {
      throw new RangeError("no thread");
    });

    expect(await read(SOME_BYTES, USER_ID)).toBe("");

    expect(logger.error).toHaveBeenCalledWith("document.text-extraction.thread_failed", {
      error: "RangeError",
    });
    const again = read(SOME_BYTES, USER_ID);
    await letPendingWorkRun();
    await endThreadWithText(threadAt(threads, 0), "read again");
    expect(await again).toBe("read again");
  });
});
