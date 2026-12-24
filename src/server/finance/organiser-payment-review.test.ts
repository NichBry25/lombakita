// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));

import { loadOrganiserPaymentQueue } from "./organiser-payment-review";

// db.select() starts the proof query. The mock records its orderBy and answers with no proofs, so
// the function returns before it reads the earlier attempts.
function createDbMock() {
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "leftJoin", "innerJoin", "where", "orderBy"]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.then = (resolve: (rows: unknown[]) => unknown, reject?: (error: unknown) => unknown) =>
    Promise.resolve([]).then(resolve, reject);
  const db = { select: vi.fn(() => chain) };
  return { db: db as never, chain: chain as Record<"orderBy", { mock: { calls: unknown[][] } }> };
}

describe("the organiser's queue of proofs", () => {
  it("ends the order with the id of the proof, so two proofs sent at the same time keep one order", async () => {
    const { db, chain } = createDbMock();

    await loadOrganiserPaymentQueue("inst_1", "comp_1", db);

    const orderArguments = chain.orderBy.mock.calls[0] as SQL[];
    expect(orderArguments.map((order) => new PgDialect().sqlToQuery(order).sql)).toEqual([
      '"finance_manual_payment_proofs"."submitted_at" desc',
      '"finance_manual_payment_proofs"."id" asc',
    ]);
  });
});
