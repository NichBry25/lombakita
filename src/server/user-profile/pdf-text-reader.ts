import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/user-profile/pdf-text-reader");

import path from "node:path";
import { Worker } from "node:worker_threads";
import { logger } from "@/lib/logger";

export const MAX_TEXT_CHARACTERS = 100_000;
// A full heap of the thread ends the whole process, so this limit is far above the memory growth
// that ends a read.
const THREAD_HEAP_MB = 4096;
const NO_TEXT = "";

export type PdfReaderLimits = {
  readMs: number;
  memoryCheckMs: number;
  memoryGrowthBytes: number;
  waitMs: number;
  mostWaiting: number;
  mostPages: number;
  mostCharacters: number;
};

export const SERVER_LIMITS: PdfReaderLimits = {
  readMs: 10_000,
  memoryCheckMs: 25,
  memoryGrowthBytes: 600 * 1024 * 1024,
  waitMs: 20_000,
  mostWaiting: 5,
  mostPages: 10,
  mostCharacters: MAX_TEXT_CHARACTERS,
};

export type PdfThreadJob = {
  bytes: Uint8Array<ArrayBuffer>;
  mostPages: number;
  mostCharacters: number;
};

export type PdfThread = Pick<Worker, "on" | "terminate">;

export type StartPdfThread = (job: PdfThreadJob) => PdfThread;

type PdfThreadAnswer = { text: string } | { errorName: string };

type BusyReason = "waited" | "line_full" | "same_account";

export const startPdfTextThread: StartPdfThread = (job) =>
  // The path is one literal inside the call, because the bundler finds the thread only that way.
  new Worker(path.join(process.cwd(), "src/server/user-profile/pdf-text-thread.mjs"), {
    workerData: job,
    transferList: [job.bytes.buffer],
    resourceLimits: { maxOldGenerationSizeMb: THREAD_HEAP_MB },
  });

const errorNameOf = (error: unknown): string =>
  error instanceof Error ? error.name : typeof error;

// The one place in which a PDF is read, and the line for it. An account is in it once at most.
const createReadingLine = ({ waitMs, mostWaiting }: PdfReaderLimits) => {
  const userIdsInLine = new Set<string>();
  const waitingTurns: Array<() => void> = [];
  let isPlaceTaken = false;

  const waitForTurn = (userId: string): Promise<BusyReason | null> =>
    new Promise((resolve) => {
      const takeTurn = () => {
        clearTimeout(waitTimer);
        resolve(null);
      };
      const waitTimer = setTimeout(() => {
        waitingTurns.splice(waitingTurns.indexOf(takeTurn), 1);
        userIdsInLine.delete(userId);
        resolve("waited");
      }, waitMs);
      waitingTurns.push(takeTurn);
    });

  // Gives null once the place is the caller's, or the reason the caller got none.
  const takePlace = async (userId: string): Promise<BusyReason | null> => {
    if (userIdsInLine.has(userId)) return "same_account";
    if (isPlaceTaken && waitingTurns.length >= mostWaiting) return "line_full";
    userIdsInLine.add(userId);
    if (isPlaceTaken) return waitForTurn(userId);
    isPlaceTaken = true;
    return null;
  };

  const freePlace = (userId: string): void => {
    userIdsInLine.delete(userId);
    const takeNextTurn = waitingTurns.shift();
    if (takeNextTurn) takeNextTurn();
    else isPlaceTaken = false;
  };

  return { takePlace, freePlace };
};

// Reads one PDF in a thread of its own and stops the thread at the limit of time or of memory.
// The text is given as soon as the read is decided. `onThreadEnded` runs once the thread is gone,
// which can be later.
const readInThread = (
  bytes: Uint8Array,
  limits: PdfReaderLimits,
  startThread: StartPdfThread,
  onThreadEnded: () => void,
): Promise<string> =>
  new Promise((resolve) => {
    let memoryAtStart: number;
    let thread: PdfThread;
    try {
      memoryAtStart = process.memoryUsage.rss();
      // A copy, because the thread takes over the buffer it is given and the caller keeps its own.
      const copiedBytes = new Uint8Array(bytes);
      const { mostPages, mostCharacters } = limits;
      thread = startThread({ bytes: copiedBytes, mostPages, mostCharacters });
    } catch (error) {
      logger.error("document.text-extraction.thread_failed", { error: errorNameOf(error) });
      onThreadEnded();
      resolve(NO_TEXT);
      return;
    }

    let isDecided = false;
    // The listeners of the thread stay on after the read is decided, so only the first ending counts.
    const endRead = (text: string, logEnding: () => void = () => {}) => {
      if (isDecided) return;
      isDecided = true;
      clearTimeout(timeLimit);
      clearInterval(memoryWatch);
      logEnding();
      resolve(text);
      void thread.terminate().then(onThreadEnded, onThreadEnded);
    };

    const timeLimit = setTimeout(() => {
      endRead(NO_TEXT, () => logger.warn("document.text-extraction.timed_out", {}));
    }, limits.readMs);
    const memoryWatch = setInterval(() => {
      const growth = process.memoryUsage.rss() - memoryAtStart;
      if (growth <= limits.memoryGrowthBytes) return;
      endRead(NO_TEXT, () => logger.warn("document.text-extraction.too_much_memory", {}));
    }, limits.memoryCheckMs);

    thread.on("message", (answer: PdfThreadAnswer) => {
      if ("text" in answer) return endRead(answer.text);
      const fields = { error: answer.errorName };
      endRead(NO_TEXT, () => logger.warn("document.text-extraction.failed", fields));
    });
    thread.on("error", (error: unknown) => {
      const fields = { error: errorNameOf(error) };
      endRead(NO_TEXT, () => logger.error("document.text-extraction.thread_failed", fields));
    });
    thread.on("exit", (exitCode: number) => {
      const fields = { exitCode };
      endRead(NO_TEXT, () => logger.error("document.text-extraction.thread_failed", fields));
    });
  });

export const createPdfTextReader = (limits: PdfReaderLimits, startThread: StartPdfThread) => {
  const line = createReadingLine(limits);

  // Gives the empty string for a PDF that got no place or could not be read. Never rejects.
  return async (bytes: Uint8Array, userId: string): Promise<string> => {
    const busyReason = await line.takePlace(userId);
    if (busyReason) {
      logger.warn("document.text-extraction.busy", { reason: busyReason });
      return NO_TEXT;
    }
    return readInThread(bytes, limits, startThread, () => line.freePlace(userId));
  };
};

export const readPdfText = createPdfTextReader(SERVER_LIMITS, startPdfTextThread);
