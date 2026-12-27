// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import type { CompetitionRow } from "@/server/competitions/competition-access";
import type { Database } from "@/server/db/client";

const { assertCompetitionAccess } = vi.hoisted(() => ({ assertCompetitionAccess: vi.fn() }));

vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/competitions/competition-access", async () => ({
  ...(await vi.importActual<typeof import("@/server/competitions/competition-access")>(
    "@/server/competitions/competition-access",
  )),
  assertCompetitionAccess,
  // The contact guard reads rows this stand-in transaction does not hold. Its own tests drive it
  // against a real database.
  assertPublishedHostedHasContact: vi.fn(),
}));
// The guard reads the host check rows, which this stand-in transaction does not hold. Its own tests
// drive it against a real database.
vi.mock("@/server/host-trust/host-check-drafts", () => ({ assertNoPendingHostCheck: vi.fn() }));
// The question about a colleague's edit reads rows these stand-in transactions do not hold. Its own
// tests drive it against a real database.
vi.mock("@/server/competitions/competition-part-edits", () => ({
  readSeenEditedAt: () => undefined,
  assertColleagueEditSeen: vi.fn(),
  saveUnlessColleagueChangedPart: async (...args: unknown[]) => {
    const writePart = args[2] as () => Promise<{ result: unknown }>;
    return (await writePart()).result;
  },
}));
vi.mock("@/server/competitions/competition-participation-lock", () => ({
  acquireCompetitionParticipationLock: vi.fn(),
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  askRequiredDocumentsForRegistrations: vi.fn(),
  notifyParticipantsOfAddedDocuments: vi.fn(),
}));

import { CompetitionError } from "@/server/competitions/competition-core";
import { setCompetitionRequiredDocumentsForEditor } from "@/server/competitions/competition-required-documents-service";

// The competition the access check returned is still there when the save starts, and the row is
// gone when the save's transaction reads the dates, which is how a delete in between looks.
const databaseWhoseCompetitionRowVanishes = (): Database => {
  const rowsOfEachSelect: unknown[][] = [[], []];
  const chain = (): Record<string, unknown> => {
    const rows = rowsOfEachSelect.shift() ?? [];
    const query: Record<string, unknown> = {};
    query.from = () => query;
    query.where = () => query;
    query.orderBy = () => query;
    query.limit = () => query;
    query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(rows).then(resolve, reject);
    return query;
  };
  const tx = { select: chain, selectDistinct: chain };
  return { transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx) } as never;
};

describe("setCompetitionRequiredDocumentsForEditor", () => {
  it("refuses an added document when the competition row is gone inside the transaction", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: {
        id: "comp_1",
        channel: "hosted",
        status: "published",
        mode: "individual",
        frozenAt: null,
        eventStartAt: null,
        registrationEndAt: null,
      } as unknown as CompetitionRow,
      membershipRole: "institution_owner",
    });

    const refusal = await setCompetitionRequiredDocumentsForEditor(
      "owner_1",
      "comp_1",
      { documents: [{ title: "Surat izin", note: null, scope: "each_member" }] },
      databaseWhoseCompetitionRowVanishes(),
      new Date("2026-02-05T00:00:00.000Z"),
    ).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(CompetitionError);
    expect(refusal).toMatchObject({ code: "competition_not_found", httpStatus: 404 });
  });
});
