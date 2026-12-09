// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({ getDb: vi.fn() }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { enqueueTeamInvitationDispatch } = vi.hoisted(() => ({
  enqueueTeamInvitationDispatch: vi.fn(),
}));
vi.mock("@/server/async/enqueue", () => ({
  enqueueTeamInvitationDispatch,
  enqueueRegistrationConfirmed: vi.fn(),
}));
vi.mock("@/server/competitions/competition-participation-lock", () => ({
  acquireCompetitionParticipationLock: vi.fn(),
}));
// The team row lock and the captain offers' lapse need real rows to mean anything: both are proven
// against a live Postgres in team-captain-offer-db.integration.test.ts. Here the locked team is the
// fake database's own forming team.
vi.mock("@/server/teams/team-row-lock", () => ({
  lockTeamRow: vi.fn(async (_tx: unknown, teamId: string) => ({
    id: teamId,
    competitionId: "comp_1",
    captainId: "cand_captain",
    status: "forming",
  })),
}));
vi.mock("@/server/teams/team-captain-offer-service", () => ({
  lapseOpenCaptainOffersFor: vi.fn(async () => []),
  lapseOpenCaptainOffersOfTeams: vi.fn(async () => undefined),
  announceCaptainOffersLapsed: vi.fn(async () => undefined),
}));
// The re-register bar reads the removal log, which this fake database has no table for. Its reading
// of a real log row, and the refusals it drives through the real service paths, are proven against
// a live Postgres in participant-removal-db.integration.test.ts.
vi.mock("@/server/participants/participant-removal-service", () => ({
  isRemovedFromCompetition: vi.fn().mockResolvedValue(false),
}));
vi.mock("@/server/competitions/competition-access", async () => {
  const actual = await vi.importActual<typeof import("@/server/competitions/competition-access")>(
    "@/server/competitions/competition-access",
  );
  return {
    ...actual,
    assertInstitutionNotSuspended: vi.fn().mockResolvedValue(undefined),
    assertCompetitionTakesNewParticipantsUnderLock: vi.fn().mockResolvedValue(undefined),
    isCompetitionHost: vi.fn().mockResolvedValue(false),
  };
});

// The stand-in competitions here hold one cabang, category_1, whose close, mode and sizes are the
// competition rows' own, one answer per call in the order the service asks, taken from the rows the
// queues serve. The last answer repeats. The reading of real cabang rows is proven against a live
// Postgres in team-cabang-db.integration.test.ts.
const { cabangAnswers } = vi.hoisted(() => ({ cabangAnswers: [] as unknown[] }));
vi.mock("@/server/competitions/hosted-cabang-store", async () => {
  const actual = await vi.importActual<typeof import("@/server/competitions/hosted-cabang-store")>(
    "@/server/competitions/hosted-cabang-store",
  );
  return {
    ...actual,
    resolveRequestedCabang: vi.fn().mockResolvedValue({ kind: "cabang", categoryId: "category_1" }),
    loadEntryCabang: vi.fn(async () =>
      cabangAnswers.length > 1 ? cabangAnswers.shift() : (cabangAnswers[0] ?? null),
    ),
  };
});
vi.mock("@/server/notifications/organizer-activity-batch", () => ({
  recordOrganizerActivityQuietly: vi.fn(async () => undefined),
}));

import {
  acceptTeamInvitationForUser,
  cancelTeamInvitationByToken,
  createTeam,
  declineTeamInvitationForUser,
  disbandTeam,
  inviteTeamMember,
  removeTeamMember,
} from "./team-service";
import { hashToken } from "./team-core";

const NOW = new Date("2026-06-01T12:00:00.000Z");
const FUTURE = new Date("2026-12-01T00:00:00.000Z");
const PAST = new Date("2026-01-01T00:00:00.000Z");
const RAW_TOKEN = "a".repeat(64);
const TOKEN_HASH = hashToken(RAW_TOKEN);

type SelectResult = unknown[];

// Build a chainable select that returns the next pre-queued row set on .limit() or directly
// awaitable. Each select() call consumes one entry from `selectQueue`.
const makeDb = (
  selectQueue: SelectResult[],
  options: {
    insertReturning?: unknown[];
    updateReturning?: unknown[];
    insertError?: unknown;
    transactionSelectQueue?: SelectResult[];
    transactionInsertReturning?: unknown[];
    transactionInsertError?: unknown;
    // The competition whose own close and mode a join under the lock reads as the team's cabang,
    // for a flow that serves no competition row to the queues.
    cabangOfCompetition?: Record<string, unknown>;
  } = {},
) => {
  cabangAnswers.length = 0;
  const competitionRows = [...selectQueue, ...(options.transactionSelectQueue ?? [])].flat();
  if (options.cabangOfCompetition) competitionRows.push(options.cabangOfCompetition);
  for (const row of competitionRows) {
    if (typeof row !== "object" || row === null) continue;
    if (!("registrationEndAt" in row) || !("mode" in row)) continue;
    const competition = row as {
      registrationEndAt: Date | null;
      mode: string;
      maxTeamSize?: number;
    };
    cabangAnswers.push({
      categoryId: "category_1",
      registrationEndAt: competition.registrationEndAt,
      mode: competition.mode,
      minTeamSize: null,
      maxTeamSize: competition.maxTeamSize ?? null,
    });
  }

  const buildChain = (queue: SelectResult[]) => {
    const select = vi.fn(() => {
      const result = queue.shift() ?? [];
      const limit = vi.fn().mockResolvedValue(result);
      const orderBy = vi.fn().mockReturnValue({ limit });
      const innerJoinB = vi.fn().mockReturnThis();
      const leftJoinB = vi.fn().mockReturnThis();
      const whereChain: {
        limit: ReturnType<typeof vi.fn>;
        orderBy: ReturnType<typeof vi.fn>;
        then: (cb: (value: unknown) => unknown) => Promise<unknown>;
      } = {
        limit,
        orderBy,
        // Allow awaiting the chain (e.g. for unbounded selects) — resolves to the queued result.
        then: (cb) => Promise.resolve(result).then(cb),
      };
      const where = vi.fn().mockReturnValue(whereChain);
      const innerJoin = vi.fn();
      const leftJoin = vi.fn();
      const fromChain = { where, innerJoin, leftJoin, limit, orderBy };
      innerJoin.mockReturnValue(fromChain);
      leftJoin.mockReturnValue(fromChain);
      innerJoinB.mockReturnValue(fromChain);
      leftJoinB.mockReturnValue(fromChain);
      const from = vi.fn().mockReturnValue(fromChain);
      return { from };
    });
    return select;
  };

  const select = buildChain(selectQueue);

  const insertReturning = vi.fn().mockResolvedValue(options.insertReturning ?? []);
  const insertValues = vi.fn().mockReturnValue({ returning: insertReturning });
  const insertWithError = () => {
    if (options.insertError) {
      return {
        values: vi.fn().mockImplementation(() => {
          // .values() can be either awaited directly or have .returning() called.
          const p = {
            returning: vi.fn().mockRejectedValue(options.insertError),
            then: (cb: (value: unknown) => unknown) =>
              Promise.reject(options.insertError).then(undefined, cb),
          };
          return p;
        }),
      };
    }
    return { values: insertValues };
  };
  const insert = vi.fn(insertWithError);

  const updateReturning = vi.fn().mockResolvedValue(options.updateReturning ?? []);
  const updateWhere = vi.fn(() =>
    Object.assign(Promise.resolve(options.updateReturning ?? []), { returning: updateReturning }),
  );
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere, returning: updateReturning });
  const update = vi.fn().mockReturnValue({ set: updateSet });

  // Transaction-scoped tx mock.
  const txSelectQueue = options.transactionSelectQueue ?? [];
  const txInsertReturning = options.transactionInsertReturning ?? [];
  const txInsertError = options.transactionInsertError;

  const txInsertIsOwn = options.transactionInsertReturning !== undefined || txInsertError;

  const tx = {
    select: buildChain(txSelectQueue),
    insert: txInsertIsOwn
      ? vi.fn(() => {
          if (txInsertError) {
            return {
              values: vi.fn().mockImplementation(() => {
                return Promise.reject(txInsertError);
              }),
            };
          }
          return {
            values: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue(txInsertReturning),
            }),
          };
        })
      : insert,
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn(() =>
          Object.assign(Promise.resolve([]), {
            returning: vi.fn().mockResolvedValue([{ id: "inv_1" }]),
          }),
        ),
      }),
    }),
  };

  const transaction = vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
    return cb(tx);
  });

  return { db: { select, insert, update, transaction }, tx, insertValues };
};

const baseCompetition = (overrides: Record<string, unknown> = {}) => ({
  id: "comp_1",
  channel: "hosted" as const,
  title: "Hackathon 2026",
  status: "published" as const,
  mode: "team" as const,
  maxTeamSize: 4,
  registrationEndAt: FUTURE,
  ...overrides,
});

const baseTeam = (overrides: Record<string, unknown> = {}) => ({
  id: "team_1",
  competitionId: "comp_1",
  name: "Tim Alfa",
  captainId: "cand_captain",
  status: "forming" as const,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const baseInvitation = (overrides: Record<string, unknown> = {}) => ({
  id: "inv_1",
  teamId: "team_1",
  invitedEmail: "invitee@example.com",
  invitedByUserId: "cand_captain",
  tokenHash: TOKEN_HASH,
  status: "pending" as const,
  expiresAt: FUTURE,
  acceptedAt: null,
  createdAt: NOW,
  ...overrides,
});

afterEach(() => vi.clearAllMocks());

describe("createTeam invariants", () => {
  it("rejects with team_competition_mode_not_allowed when mode is individual", async () => {
    const { db } = makeDb([[baseCompetition({ mode: "individual" })]]);
    await expect(
      createTeam("cand_1", "comp_1", { name: "Tim Alfa" }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_competition_mode_not_allowed" });
  });

  it("accepts mode = both", async () => {
    // Transaction inside createTeam runs the insert.values().returning() pattern. Wire the
    // tx mock to return a created team row.
    const { db: db2 } = makeDb([[baseCompetition({ mode: "both" })], []]);
    db2.transaction = vi.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        select: vi.fn(() => ({
          from: () => ({
            where: () => ({
              limit: vi.fn().mockResolvedValue([baseCompetition({ mode: "both" })]),
            }),
          }),
        })),
        insert: vi.fn().mockImplementation(() => ({
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([baseTeam()]),
          }),
        })),
      };
      return cb(tx);
    });
    const result = await createTeam("cand_1", "comp_1", { name: "Tim Alfa" }, db2 as never, NOW);
    expect(result.id).toBe("team_1");
  });

  it("rejects with team_competition_not_published when competition is draft", async () => {
    const { db } = makeDb([[baseCompetition({ status: "draft" })]]);
    await expect(
      createTeam("cand_1", "comp_1", { name: "Tim Alfa" }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_competition_not_published" });
  });

  it("rejects with team_competition_registration_closed when deadline passed", async () => {
    const { db } = makeDb([[baseCompetition({ registrationEndAt: PAST })]]);
    await expect(
      createTeam("cand_1", "comp_1", { name: "Tim Alfa" }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_competition_registration_closed" });
  });

  it("rejects with team_competition_not_found when competition missing", async () => {
    const { db } = makeDb([[]]);
    await expect(
      createTeam("cand_1", "comp_missing", { name: "Tim" }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_competition_not_found" });
  });

  it("rejects with team_candidate_already_member when caller is on a team for this competition", async () => {
    const { db } = makeDb([[baseCompetition()], [{ teamId: "other_team" }]]);
    await expect(
      createTeam("cand_1", "comp_1", { name: "Tim" }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_candidate_already_member" });
  });

  it("translates a 23505 duplicate name into team_name_taken", async () => {
    const { db } = makeDb([[baseCompetition()], []]);
    db.transaction = vi.fn().mockImplementation(async () => {
      const err = Object.assign(new Error("dup"), { code: "23505" });
      throw err;
    });
    await expect(
      createTeam("cand_1", "comp_1", { name: "Dup" }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_name_taken" });
  });
});

describe("inviteTeamMember invariants", () => {
  it("rejects with team_invalid_identifier when the identifier is empty", async () => {
    const { db } = makeDb([]);
    await expect(
      inviteTeamMember("cand_captain", "team_1", { invitedIdentifier: "  " }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_invalid_identifier" });
  });

  it("rejects with team_not_captain when caller is not the captain", async () => {
    const { db } = makeDb([[baseTeam({ captainId: "other" })]]);
    await expect(
      inviteTeamMember(
        "cand_imposter",
        "team_1",
        { invitedIdentifier: "x@y.io" },
        db as never,
        NOW,
      ),
    ).rejects.toMatchObject({ code: "team_not_captain" });
  });

  it("rejects with team_not_forming when team status is cancelled", async () => {
    const { db } = makeDb([[baseTeam({ status: "cancelled" })]]);
    await expect(
      inviteTeamMember("cand_captain", "team_1", { invitedIdentifier: "x@y.io" }, db as never, NOW),
    ).rejects.toMatchObject({ code: "team_not_forming" });
  });

  it("rejects with team_invite_recipient_not_found when a username resolves to no account", async () => {
    // selectQueue order: team, competition, resolution(username) — no match.
    const { db } = makeDb([[baseTeam()], [baseCompetition()], []]);
    await expect(
      inviteTeamMember(
        "cand_captain",
        "team_1",
        { invitedIdentifier: "ghost_user" },
        db as never,
        NOW,
      ),
    ).rejects.toMatchObject({ code: "team_invite_recipient_not_found" });
  });

  it("rejects with team_at_capacity when seats used >= maxTeamSize (captain counts)", async () => {
    // selectQueue order: team, competition, resolution. transactionSelectQueue: status under the lock, activeCount, pendingCount
    const { db } = makeDb(
      [
        [baseTeam()],
        [baseCompetition({ maxTeamSize: 2 })],
        [{ id: "user_target" }], // resolution — existing verified account
      ],
      {
        transactionSelectQueue: [
          [{ status: "forming" }], // status read under the lock
          [baseCompetition({ maxTeamSize: 2 })],
          [{ count: 1 }], // active members (captain)
          [{ count: 1 }], // pending invites (one outstanding; incl. pending_claim)
        ],
      },
    );
    await expect(
      inviteTeamMember(
        "cand_captain",
        "team_1",
        { invitedIdentifier: "fourth@y.io" },
        db as never,
        NOW,
      ),
    ).rejects.toMatchObject({ code: "team_at_capacity" });
  });

  it("rejects with team_invite_already_pending when a live invite for that email exists", async () => {
    const { db } = makeDb([[baseTeam()], [baseCompetition()], [{ id: "user_target" }]], {
      transactionSelectQueue: [
        [{ status: "forming" }], // status read under the lock
        [baseCompetition()],
        [{ count: 1 }],
        [{ count: 0 }],
        [], // existingActiveMember check
        [baseInvitation()], // existingPending (pending OR pending_claim) — found
      ],
    });
    await expect(
      inviteTeamMember(
        "cand_captain",
        "team_1",
        { invitedIdentifier: "invitee@example.com" },
        db as never,
        NOW,
      ),
    ).rejects.toMatchObject({ code: "team_invite_already_pending" });
  });

  it("rejects with team_competition_registration_closed when window has closed", async () => {
    const { db } = makeDb([[baseTeam()], [baseCompetition({ registrationEndAt: PAST })]]);
    await expect(
      inviteTeamMember(
        "cand_captain",
        "team_1",
        { invitedIdentifier: "invitee@example.com" },
        db as never,
        NOW,
      ),
    ).rejects.toMatchObject({ code: "team_competition_registration_closed" });
  });

  // Step 6.5e — resolution: existing verified email → targeted (pending + target_user_id set).
  it("sets target_user_id + status=pending when the email matches a verified account", async () => {
    const { db, insertValues } = makeDb(
      [
        [baseTeam()],
        [baseCompetition()],
        [{ id: "user_target" }], // resolution — verified account
      ],
      {
        insertReturning: [baseInvitation()],
        transactionSelectQueue: [
          [{ status: "forming" }], // status read under the lock
          [baseCompetition()],
          [{ count: 1 }],
          [{ count: 0 }],
          [], // existingActiveMember — none
          [], // existingPending — none
        ],
      },
    );

    await inviteTeamMember(
      "cand_captain",
      "team_1",
      { invitedIdentifier: "invitee@example.com" },
      db as never,
      NOW,
    );

    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ targetUserId: "user_target", status: "pending" }),
    );
  });

  // Step 6.5e — resolution: email with no verified account → pending_claim (null target).
  it("creates a pending_claim row (null target) when the email has no verified account", async () => {
    const { db, insertValues } = makeDb(
      [
        [baseTeam()],
        [baseCompetition()],
        [], // resolution — no verified account
      ],
      {
        insertReturning: [baseInvitation({ status: "pending_claim", targetUserId: null })],
        transactionSelectQueue: [
          [{ status: "forming" }], // status read under the lock
          [baseCompetition()],
          [{ count: 1 }],
          [{ count: 0 }],
          [],
          [],
        ],
      },
    );

    await inviteTeamMember(
      "cand_captain",
      "team_1",
      { invitedIdentifier: "nobody@example.com" },
      db as never,
      NOW,
    );

    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ targetUserId: null, status: "pending_claim" }),
    );
  });

  // Step 6.5e — dual-channel enqueue failure must NOT block invite creation.
  it("still returns the invitation when the dispatch enqueue throws", async () => {
    enqueueTeamInvitationDispatch.mockRejectedValueOnce(new Error("redis down"));
    const { db } = makeDb([[baseTeam()], [baseCompetition()], [{ id: "user_target" }]], {
      insertReturning: [baseInvitation()],
      transactionSelectQueue: [
        [{ status: "forming" }], // status read under the lock
        [baseCompetition()],
        [{ count: 1 }],
        [{ count: 0 }],
        [],
        [],
      ],
    });

    const result = await inviteTeamMember(
      "cand_captain",
      "team_1",
      { invitedIdentifier: "invitee@example.com" },
      db as never,
      NOW,
    );

    expect(result.id).toBe("inv_1");
  });
});

describe("acceptTeamInvitationForUser — session-id match + candidate gate", () => {
  const targetInvitation = (overrides: Record<string, unknown> = {}) =>
    baseInvitation({ targetUserId: "cand_invitee", ...overrides });

  it("rejects 404 (non-leaking) when the caller is NOT the target user", async () => {
    const { db } = makeDb([], {
      transactionSelectQueue: [[targetInvitation()]],
    });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_other", db as never, NOW),
    ).rejects.toMatchObject({ code: "team_invite_not_found" });
  });

  it("rejects 404 when the invitation does not exist", async () => {
    const { db } = makeDb([], { transactionSelectQueue: [[]] });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_invitee", db as never, NOW),
    ).rejects.toMatchObject({ code: "team_invite_not_found" });
  });

  it("a pending_claim row (null target) is unacceptable — 404", async () => {
    const { db } = makeDb([], {
      transactionSelectQueue: [[baseInvitation({ status: "pending_claim", targetUserId: null })]],
    });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_invitee", db as never, NOW),
    ).rejects.toMatchObject({ code: "team_invite_not_found" });
  });

  it("rejects with team_invite_not_actionable when expired", async () => {
    const { db } = makeDb([], {
      transactionSelectQueue: [[targetInvitation({ expiresAt: PAST })]],
    });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_invitee", db as never, NOW),
    ).rejects.toMatchObject({ code: "team_invite_not_actionable" });
  });

  it("rejects with team_not_forming when team is cancelled", async () => {
    const { db } = makeDb([], {
      transactionSelectQueue: [[targetInvitation()], [baseTeam({ status: "cancelled" })]],
    });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_invitee", db as never, NOW),
    ).rejects.toMatchObject({ code: "team_not_forming" });
  });

  it("rejects with team_invite_candidate_required when the accepting account is not candidate-verified", async () => {
    const { db } = makeDb([], {
      transactionSelectQueue: [
        [targetInvitation()],
        [baseTeam()],
        [{ id: "cand_invitee", candidateVerifiedAt: null }], // session user — not candidate-verified
      ],
      cabangOfCompetition: baseCompetition(),
    });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_invitee", db as never, NOW),
    ).rejects.toMatchObject({ code: "team_invite_candidate_required" });
  });

  it("rejects with team_candidate_already_member when caller already has a team for this competition", async () => {
    const { db } = makeDb([], {
      transactionSelectQueue: [
        [targetInvitation()],
        [baseTeam()],
        [{ id: "cand_invitee", candidateVerifiedAt: NOW }],
        [{ teamId: "other_team_for_same_competition" }],
      ],
      cabangOfCompetition: baseCompetition(),
    });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_invitee", db as never, NOW),
    ).rejects.toMatchObject({ code: "team_candidate_already_member" });
  });

  it("accepts when caller is the candidate-verified target and not already on a team", async () => {
    const { db } = makeDb([], {
      transactionSelectQueue: [
        [targetInvitation()],
        [baseTeam()],
        [{ id: "cand_invitee", candidateVerifiedAt: NOW }],
        [], // no existing team for competition
      ],
      cabangOfCompetition: baseCompetition(),
      transactionInsertReturning: [{ id: "mem_1" }],
    });
    await expect(
      acceptTeamInvitationForUser("inv_1", "cand_invitee", db as never, NOW),
    ).resolves.toMatchObject({ teamId: "team_1" });
  });
});

describe("declineTeamInvitationForUser — session-id match", () => {
  it("rejects 404 when no row matches", async () => {
    const { db } = makeDb([[]]);
    await expect(
      declineTeamInvitationForUser("inv_1", "cand_invitee", db as never),
    ).rejects.toMatchObject({ code: "team_invite_not_found" });
  });

  it("rejects 404 when the caller is not the target user", async () => {
    const { db } = makeDb([[baseInvitation({ targetUserId: "someone_else" })]]);
    await expect(
      declineTeamInvitationForUser("inv_1", "cand_invitee", db as never),
    ).rejects.toMatchObject({ code: "team_invite_not_found" });
  });

  it("rejects with team_invite_not_actionable when already accepted", async () => {
    const { db } = makeDb([[baseInvitation({ status: "accepted", targetUserId: "cand_invitee" })]]);
    await expect(
      declineTeamInvitationForUser("inv_1", "cand_invitee", db as never),
    ).rejects.toMatchObject({ code: "team_invite_not_actionable" });
  });

  it("declines a pending invitation addressed to the caller", async () => {
    const { db } = makeDb([[baseInvitation({ targetUserId: "cand_invitee" })]], {
      updateReturning: [{ id: "inv_1" }],
    });
    await expect(
      declineTeamInvitationForUser("inv_1", "cand_invitee", db as never),
    ).resolves.toBeUndefined();
  });
});

describe("removeTeamMember invariants", () => {
  it("rejects with team_captain_cannot_leave when membership row is the captain", async () => {
    const { db } = makeDb([
      [baseTeam()],
      [
        {
          id: "mem_captain",
          teamId: "team_1",
          userId: "cand_captain",
          role: "captain",
          status: "active",
        },
      ],
    ]);
    await expect(
      removeTeamMember("cand_captain", "team_1", "mem_captain", db as never),
    ).rejects.toMatchObject({ code: "team_captain_cannot_leave" });
  });

  it("rejects with team_not_forming when team has been cancelled", async () => {
    const { db } = makeDb([[baseTeam({ status: "cancelled" })]]);
    await expect(
      removeTeamMember("cand_captain", "team_1", "mem_other", db as never),
    ).rejects.toMatchObject({ code: "team_not_forming" });
  });

  it("allows captain to remove a non-captain member", async () => {
    const otherMembership = {
      id: "mem_other",
      teamId: "team_1",
      userId: "cand_other",
      role: "member",
      status: "active",
    };
    const { db } = makeDb([[baseTeam()], [otherMembership]], {
      transactionSelectQueue: [[otherMembership]],
    });
    await expect(
      removeTeamMember("cand_captain", "team_1", "mem_other", db as never),
    ).resolves.toBeUndefined();
  });

  it("allows a member to leave voluntarily", async () => {
    const ownMembership = {
      id: "mem_self",
      teamId: "team_1",
      userId: "cand_self",
      role: "member",
      status: "active",
    };
    const { db } = makeDb([[baseTeam()], [ownMembership]], {
      transactionSelectQueue: [[ownMembership]],
    });
    await expect(
      removeTeamMember("cand_self", "team_1", "mem_self", db as never),
    ).resolves.toBeUndefined();
  });

  it("rejects with team_forbidden when caller is neither captain nor the member themselves", async () => {
    const { db } = makeDb([
      [baseTeam()],
      [
        {
          id: "mem_other",
          teamId: "team_1",
          userId: "cand_other",
          role: "member",
          status: "active",
        },
      ],
    ]);
    await expect(
      removeTeamMember("cand_imposter", "team_1", "mem_other", db as never),
    ).rejects.toMatchObject({ code: "team_forbidden" });
  });
});

describe("disbandTeam invariants", () => {
  it("rejects with team_not_captain when caller is not the captain", async () => {
    const { db } = makeDb([[baseTeam()]]);
    await expect(disbandTeam("cand_imposter", "team_1", db as never, NOW)).rejects.toMatchObject({
      code: "team_not_captain",
    });
  });

  it("rejects with team_not_forming on a cancelled team", async () => {
    const { db } = makeDb([[baseTeam({ status: "cancelled" })]]);
    await expect(disbandTeam("cand_captain", "team_1", db as never, NOW)).rejects.toMatchObject({
      code: "team_not_forming",
    });
  });

  it("disbands a forming team owned by the caller", async () => {
    const { db } = makeDb([[baseTeam()]]);
    await expect(disbandTeam("cand_captain", "team_1", db as never, NOW)).resolves.toBeUndefined();
  });
});

// G6 — cancelTeamInvitationByToken (token-keyed cancel, Step 6.5b)
describe("cancelTeamInvitationByToken", () => {
  it("cancels a pending invitation looked up by tokenHash", async () => {
    const { db } = makeDb([[baseTeam()], [baseInvitation()]], {
      updateReturning: [{ id: "inv_1" }],
    });
    await expect(
      cancelTeamInvitationByToken("cand_captain", "team_1", TOKEN_HASH, db as never),
    ).resolves.toBeUndefined();
  });

  it("rejects with team_invite_not_found when tokenHash has no match", async () => {
    const { db } = makeDb([[baseTeam()], []]);
    await expect(
      cancelTeamInvitationByToken("cand_captain", "team_1", "no-match-hash", db as never),
    ).rejects.toMatchObject({ code: "team_invite_not_found" });
  });

  it("rejects with team_invite_not_actionable when invitation is already accepted", async () => {
    const { db } = makeDb([[baseTeam()], [baseInvitation({ status: "accepted" })]]);
    await expect(
      cancelTeamInvitationByToken("cand_captain", "team_1", TOKEN_HASH, db as never),
    ).rejects.toMatchObject({ code: "team_invite_not_actionable" });
  });

  it("rejects with team_not_forming when team is cancelled", async () => {
    const { db } = makeDb([[baseTeam({ status: "cancelled" })]]);
    await expect(
      cancelTeamInvitationByToken("cand_captain", "team_1", TOKEN_HASH, db as never),
    ).rejects.toMatchObject({ code: "team_not_forming" });
  });
});
