// Times a reader on a text of half a size and of the whole size, to show that the time grows in line
// with the size.

// Twice the text takes about twice the time when the reader is linear, and about four times when it
// is quadratic.
export const MAX_GROWTH_FOR_DOUBLE_TEXT = 3;

const READS_PER_SET = 7;
const MOST_SETS = 6;
const PAUSE_BETWEEN_SETS_MS = 500;
// No new read starts after this, so a slow reader fails on its times and not on the test timeout.
const READS_BUDGET_MS = 30_000;

type ShortestReadsMs = { halfMs: number; wholeMs: number };

const timeReadMs = async (read: () => unknown): Promise<number> => {
  const startedAt = performance.now();
  await read();
  return performance.now() - startedAt;
};

const pause = (durationMs: number) => new Promise((resolve) => setTimeout(resolve, durationMs));

// The shortest time of each size, so that a slow moment of the machine does not count. The sizes are
// read in turn, so that a slow spell falls on both. A further set of reads follows a pause, so that
// one spell does not hold every read.
export const measureShortestReadsMs = async (
  readHalf: () => unknown,
  readWhole: () => unknown,
): Promise<ShortestReadsMs> => {
  const shortest: ShortestReadsMs = { halfMs: Infinity, wholeMs: Infinity };
  const startedAt = performance.now();
  const isBudgetSpent = () => performance.now() - startedAt > READS_BUDGET_MS;
  const isGrowthUnderLimit = () => shortest.wholeMs < shortest.halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT;

  const readOneSet = async () => {
    for (let pair = 0; pair < READS_PER_SET; pair++) {
      if (isBudgetSpent()) return;
      const halfMs = await timeReadMs(readHalf);
      shortest.halfMs = Math.min(shortest.halfMs, halfMs);
      if (isBudgetSpent()) return;
      const wholeMs = await timeReadMs(readWhole);
      shortest.wholeMs = Math.min(shortest.wholeMs, wholeMs);
    }
  };

  await readOneSet();
  for (let set = 2; set <= MOST_SETS; set++) {
    if (isGrowthUnderLimit() || isBudgetSpent()) break;
    await pause(PAUSE_BETWEEN_SETS_MS);
    await readOneSet();
  }
  return shortest;
};
