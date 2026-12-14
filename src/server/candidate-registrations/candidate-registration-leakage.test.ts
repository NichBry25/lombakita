// @vitest-environment node
//
// 5.2-D1: the candidate dashboard's registration list (listCandidateRegistrationsPage), individual
// and team rows alike, never selects internalReviewStatus or internalNotes.

import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));

import { listCandidateRegistrationsPage } from "@/server/candidate-registrations/candidate-registration-service";

describe("the candidate registration list does not expose internal review fields", () => {
  it("listCandidateRegistrationsPage select allowlist omits internalReviewStatus and internalNotes", async () => {
    const selections: Record<string, unknown>[] = [];
    const rowsChain: Record<string, unknown> = {
      from: () => rowsChain,
      innerJoin: () => rowsChain,
      leftJoin: () => rowsChain,
      where: () => rowsChain,
      orderBy: () => rowsChain,
      limit: () => rowsChain,
      offset: () => Promise.resolve([]),
    };
    const countChain: Record<string, unknown> = {
      from: () => countChain,
      innerJoin: () => countChain,
      leftJoin: () => countChain,
      where: () => Promise.resolve([{ total: 0, unseenCount: 0 }]),
    };
    const db = {
      select: (cols: Record<string, unknown>) => {
        selections.push(cols);
        return selections.length === 1 ? rowsChain : countChain;
      },
    };

    await listCandidateRegistrationsPage("user_1", 1, db as never);

    const rowKeys = Object.keys(selections[0] ?? {});
    expect(rowKeys).toContain("registrationStatus");
    expect(rowKeys).not.toContain("internalReviewStatus");
    expect(rowKeys).not.toContain("internalNotes");
  });
});
