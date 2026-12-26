import type { Database } from "@/server/db/client";

// A database that answers each awaited select with the next entry of `results`, and nothing else.
export const selectOnlyDb = (results: unknown[][]): Database => {
  const queue = [...results];
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "innerJoin", "leftJoin", "where", "orderBy", "limit", "for"]) {
    chain[method] = () => chain;
  }
  chain.then = (resolve: (rows: unknown[]) => unknown, reject?: (error: unknown) => unknown) =>
    Promise.resolve(queue.shift() ?? []).then(resolve, reject);
  return { select: () => chain } as unknown as Database;
};
