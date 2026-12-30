// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const { assertCompetitionAccess } = vi.hoisted(() => ({ assertCompetitionAccess: vi.fn() }));

vi.mock("@/server/competitions/competition-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/competitions/competition-access")>()),
  assertCompetitionAccess,
}));

import { AccessError } from "@/server/auth/access-core";
import { CompetitionError } from "@/server/competitions/competition-core";
import type { Database } from "@/server/db/client";
import {
  findManagedCompetition,
  isSuspendedInstitution,
  readInstitutionSlug,
  userIdOf,
} from "@/server/mcp/managed-competition-access";

// Answers every select with the one row.
const databaseAnswering = (row: object) => {
  const limit = vi.fn().mockResolvedValue([row]);
  const select = vi.fn(() => ({ from: () => ({ where: () => ({ limit }) }) }));
  return { database: { select } as unknown as Database, select };
};

const { database } = databaseAnswering({});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("findManagedCompetition", () => {
  it("asks for the member level and gives a hosted competition", async () => {
    const competition = { id: "c", channel: "hosted" };
    assertCompetitionAccess.mockResolvedValue({ competition });

    expect(await findManagedCompetition("user-1", "c", database)).toBe(competition);
    expect(assertCompetitionAccess).toHaveBeenCalledExactlyOnceWith(
      "user-1",
      "c",
      "member",
      database,
    );
  });

  it.each([
    ["a repost", () => Promise.resolve({ competition: { id: "c", channel: "staff_repost" } })],
    ["a refused access", () => Promise.reject(new AccessError("forbidden", 403, "no"))],
    [
      "an unknown competition",
      () => Promise.reject(new CompetitionError("competition_not_found", 404, "no")),
    ],
  ])("gives null for %s", async (_case, answer) => {
    assertCompetitionAccess.mockImplementation(answer);

    expect(await findManagedCompetition("user-1", "c", database)).toBeNull();
  });

  it("passes on a failure that is not a refusal of access", async () => {
    const failure = new Error("The database did not answer");
    assertCompetitionAccess.mockRejectedValue(failure);

    await expect(findManagedCompetition("user-1", "c", database)).rejects.toBe(failure);
  });
});

describe("the reads of a managed competition", () => {
  it("reads through the database it is given", async () => {
    const competition = { id: "c", channel: "hosted" };
    assertCompetitionAccess.mockResolvedValue({ competition });
    const slugs = databaseAnswering({ slug: "kampus" });
    const suspensions = databaseAnswering({ suspendedAt: new Date() });

    await findManagedCompetition("user-1", "c", database);

    expect(assertCompetitionAccess).toHaveBeenCalledWith("user-1", "c", "member", database);
    expect(await readInstitutionSlug("institution-1", slugs.database)).toBe("kampus");
    expect(slugs.select).toHaveBeenCalledOnce();
    expect(await isSuspendedInstitution("institution-1", suspensions.database)).toBe(true);
    expect(suspensions.select).toHaveBeenCalledOnce();
  });
});

describe("userIdOf", () => {
  it("refuses a run with nobody signed in", () => {
    expect(() => userIdOf(null)).toThrow(
      "A tool that needs a person was run with nobody signed in",
    );
    expect(userIdOf({ grantId: "grant-id", userId: "user-1" })).toBe("user-1");
  });
});
