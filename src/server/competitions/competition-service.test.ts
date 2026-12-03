// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CompetitionError,
  type CompetitionPatchInput,
} from "@/server/competitions/competition-core";
import { PUBLIC_COMPETITION_COLUMNS } from "@/server/competitions/competition-access";
import type { CompetitionRow } from "@/server/competitions/competition-access";

const {
  assertCompetitionAccess,
  assertPublishTrustSatisfied,
  assertInstitutionNotSuspended,
  assertCompetitionHasOrganizerContact,
  assertCompetitionHasAudience,
  enqueueCompetitionSearchSync,
  enqueueCompetitionEdited,
  enqueueCompetitionCancelled,
  countCompetitionTopics,
  insertCompetitionTopics,
} = vi.hoisted(() => ({
  assertCompetitionAccess: vi.fn(),
  assertPublishTrustSatisfied: vi.fn(),
  assertInstitutionNotSuspended: vi.fn(),
  assertCompetitionHasOrganizerContact: vi.fn(),
  assertCompetitionHasAudience: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(async () => ({})),
  enqueueCompetitionEdited: vi.fn(async () => ({})),
  enqueueCompetitionCancelled: vi.fn(async () => ({})),
  countCompetitionTopics: vi.fn(async () => 1),
  insertCompetitionTopics: vi.fn(async () => undefined),
}));

vi.mock("@/server/competitions/competition-topics-service", () => ({
  countCompetitionTopics,
  insertCompetitionTopics,
}));

vi.mock("@/server/async/enqueue", () => ({
  enqueueCompetitionSearchSync,
  enqueueCompetitionEdited,
  enqueueCompetitionCancelled,
}));

// The guard reads the host check rows, which these stand-in transactions do not hold. Its own tests
// drive it against a real database.
vi.mock("@/server/host-trust/host-check-drafts", () => ({ assertNoPendingHostCheck: vi.fn() }));

vi.mock("@/server/competitions/competition-access", async () => {
  const actual = await vi.importActual<typeof import("@/server/competitions/competition-access")>(
    "@/server/competitions/competition-access",
  );
  return {
    ...actual,
    assertCompetitionAccess,
    assertPublishTrustSatisfied,
    assertInstitutionNotSuspended,
    assertCompetitionHasOrganizerContact,
    assertCompetitionHasAudience,
  };
});

import type { Database } from "@/server/db/client";
import {
  createCompetitionDraft,
  getCompetitionIdByInstitutionAndSlug,
  transitionCompetitionStatus,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";

// All tests in this file mock assertCompetitionAccess, so the underlying db is never read.
// We pass an empty stub that satisfies the type signature without triggering getDb().
const stubDb = {} as unknown as Database;
const futureDate = (days: number): Date => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

const baseCompetition = (overrides: Partial<CompetitionRow> = {}): CompetitionRow => ({
  id: "comp_1",
  institutionId: "inst_1",
  createdByUserId: "user_1",
  slug: "lomba-x",
  title: "Lomba X",
  description: "Deskripsi",
  status: "draft",
  channel: "hosted",
  mode: null,
  location: null,
  minTeamSize: null,
  maxTeamSize: null,
  registrationStartAt: null,
  registrationEndAt: null,
  eventStartAt: null,
  eventEndAt: null,
  resultAnnouncementAt: null,
  minimumParticipantEntries: null,
  participationConfirmedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  allowCancellation: false,
  cancellationCutoffDays: null,
  publishedAt: null,
  deletedAt: null,
  frozenAt: null,
  dateCheckRequiredAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe("F1 — deferred fields blocked from output", () => {
  it("PUBLIC_COMPETITION_COLUMNS excludes feeAmount, feeCurrency, isFeatured", () => {
    const keys = Object.keys(PUBLIC_COMPETITION_COLUMNS);
    expect(keys).not.toContain("feeAmount");
    expect(keys).not.toContain("feeCurrency");
    expect(keys).not.toContain("isFeatured");
  });

  it("CompetitionRow shape returned to routes excludes feeAmount, feeCurrency, isFeatured", () => {
    // Type-level guarantee: this object is typed as CompetitionRow and TypeScript will not allow
    // assignments of feeAmount/feeCurrency/isFeatured. The runtime check below documents the
    // contract for future readers and would catch a regression where someone widens CompetitionRow.
    const row: CompetitionRow = baseCompetition();
    expect(Object.prototype.hasOwnProperty.call(row, "feeAmount")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(row, "feeCurrency")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(row, "isFeatured")).toBe(false);
  });
});

describe("F2 — same-status transitions return 422", () => {
  afterEach(() => vi.clearAllMocks());

  it.each([
    ["draft", "draft"],
    ["published", "published"],
    ["archived", "archived"],
  ] as const)("rejects %s → %s with 422", async (from, to) => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({ status: from }),
      membershipRole: "institution_owner",
    });

    await expect(transitionCompetitionStatus("user_1", "comp_1", to, stubDb)).rejects.toMatchObject(
      {
        code: "competition_invalid_transition",
        httpStatus: 422,
      },
    );
  });

  // Archiving is retired: a finished competition stays published so its public record, organizer
  // contact details, and results survive the event. No caller may reintroduce a path into the
  // state, from either side.
  it.each([
    ["draft", "archived"],
    ["published", "archived"],
  ] as const)("refuses %s → %s with 422", async (from, to) => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({ status: from }),
      membershipRole: "institution_owner",
    });

    await expect(transitionCompetitionStatus("user_1", "comp_1", to, stubDb)).rejects.toMatchObject(
      {
        code: "competition_invalid_transition",
        httpStatus: 422,
      },
    );
  });

  it("does not call assertPublishTrustSatisfied on same-status draft → draft", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({ status: "draft" }),
      membershipRole: "institution_owner",
    });

    await expect(
      transitionCompetitionStatus("user_1", "comp_1", "draft", stubDb),
    ).rejects.toBeInstanceOf(CompetitionError);
    expect(assertPublishTrustSatisfied).not.toHaveBeenCalled();
  });
});

describe("updateCompetitionDraft — non-editable status guard", () => {
  afterEach(() => vi.clearAllMocks());

  // No live row can hold the archived status any more, but the guard still refuses one — this
  // pins that a stray row from before the state was retired stays non-editable rather than
  // falling through into the draft path. Published is editable in place via the post-publish
  // path, covered in competition-service.published-edit.test.ts.
  it("rejects PATCH on an archived competition with 409 competition_not_draft", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({ status: "archived" }),
      membershipRole: "institution_owner",
    });
    const patch: CompetitionPatchInput = { title: "Tampered Title 2026" };
    await expect(updateCompetitionDraft("user_1", "comp_1", patch, stubDb)).rejects.toMatchObject({
      code: "competition_not_draft",
      httpStatus: 409,
    });
  });
});

describe("updateCompetitionDraft — effective timeline validation", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects a partial patch that moves registration end before the stored start", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({
        status: "draft",
        registrationStartAt: futureDate(10),
        registrationEndAt: futureDate(20),
      }),
      membershipRole: "institution_owner",
    });

    await expect(
      updateCompetitionDraft("user_1", "comp_1", { registrationEndAt: futureDate(5) }, stubDb),
    ).rejects.toMatchObject({
      code: "competition_invalid_value",
      details: { fields: ["registrationStartAt", "registrationEndAt"] },
    });
  });

  it("rejects a partial patch that announces results before the stored event end", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({
        status: "draft",
        eventStartAt: futureDate(20),
        eventEndAt: futureDate(25),
        resultAnnouncementAt: futureDate(30),
      }),
      membershipRole: "institution_owner",
    });

    await expect(
      updateCompetitionDraft("user_1", "comp_1", { resultAnnouncementAt: futureDate(24) }, stubDb),
    ).rejects.toMatchObject({
      code: "competition_invalid_value",
      details: { fields: ["eventEndAt", "resultAnnouncementAt"] },
    });
  });
});

describe("updateCompetitionDraft — IMMUTABLE_AFTER_PUBLISH guard (Step 3.3)", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects 422 competition_field_immutable when mode changes on a published competition", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({ status: "published", mode: "individual" }),
      membershipRole: "institution_owner",
    });
    const patch: CompetitionPatchInput = { mode: "team" };
    await expect(updateCompetitionDraft("user_1", "comp_1", patch, stubDb)).rejects.toMatchObject({
      code: "competition_field_immutable",
      httpStatus: 422,
    });
  });

  it("rejects 422 competition_field_immutable when mode changes on an archived competition", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({ status: "archived", mode: "individual" }),
      membershipRole: "institution_owner",
    });

    await expect(
      updateCompetitionDraft("user_1", "comp_1", { mode: "team" }, stubDb),
    ).rejects.toMatchObject({
      code: "competition_field_immutable",
      httpStatus: 422,
      details: { fields: ["mode"] },
    });
  });
});

// F5-5 — publish floor: a team competition with min < 2 must be rejected at publish even when
//        every other publish field is valid (API path: transitionCompetitionStatus → publish).
describe("F5-5 — publish rejects team competition with minTeamSize < 2 (Step 6.5b)", () => {
  afterEach(() => vi.clearAllMocks());

  const future = (days: number): Date => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d;
  };

  it("throws competition_publish_validation_failed with a minTeamSize failure", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({
        status: "draft",
        mode: "team",
        minTeamSize: 1,
        maxTeamSize: 4,
        title: "Lomba Tim",
        description: "Deskripsi lengkap",
        registrationStartAt: future(2),
        registrationEndAt: future(10),
        eventStartAt: future(20),
        eventEndAt: future(25),
        resultAnnouncementAt: future(30),
        minimumParticipantEntries: 0,
      }),
      membershipRole: "institution_owner",
    });
    assertPublishTrustSatisfied.mockResolvedValue(undefined);
    assertInstitutionNotSuspended.mockResolvedValue(undefined);

    await expect(
      transitionCompetitionStatus("user_1", "comp_1", "published", stubDb),
    ).rejects.toMatchObject({
      code: "competition_publish_validation_failed",
      httpStatus: 422,
      details: { fields: expect.arrayContaining(["minTeamSize"]) },
    });
  });

  it("refuses an incomplete draft before the trust gate runs", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({
        status: "draft",
        mode: "individual",
        title: "Lomba Individu",
        description: "Deskripsi lengkap",
        registrationStartAt: future(2),
        registrationEndAt: future(10),
        eventStartAt: future(20),
        eventEndAt: future(25),
      }),
      membershipRole: "institution_owner",
    });
    assertPublishTrustSatisfied.mockRejectedValue(
      new CompetitionError(
        "competition_recruiter_not_trusted",
        403,
        "Publishing requires a trusted host, or a trusted owner of the institution",
      ),
    );
    assertInstitutionNotSuspended.mockResolvedValue(undefined);

    await expect(
      transitionCompetitionStatus("user_1", "comp_1", "published", stubDb),
    ).rejects.toMatchObject({
      code: "competition_publish_validation_failed",
      httpStatus: 422,
    });
    expect(assertPublishTrustSatisfied).not.toHaveBeenCalled();
  });

  it("validatePublishChecklist passes for an otherwise-identical team competition with minTeamSize=2", async () => {
    // Proves the rejection above is attributable to the floor, not another field — same valid
    // dates/title/topics, only minTeamSize differs. Checked at the pure-validation layer so the
    // test takes no dependency on the DB-update / search-sync tail of the publish path.
    const { validatePublishChecklist } = await import("@/server/competitions/competition-core");
    const result = validatePublishChecklist({
      title: "Lomba Tim",
      description: "Deskripsi lengkap",
      topicCount: 1,
      mode: "team",
      location: "online",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: future(2),
      registrationEndAt: future(10),
      eventStartAt: future(20),
      eventEndAt: future(25),
      resultAnnouncementAt: future(30),
      minimumParticipantEntries: 0,
    });
    expect(result.passed).toBe(true);
  });
});

// F5 — secondary floor check in updateCompetitionDraft (cross-field: patch only minTeamSize
//      while existing row has mode=team)
describe("F5 — updateCompetitionDraft secondary floor (Step 6.5b)", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects patching minTeamSize=1 on a team-mode draft competition", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({
        status: "draft",
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 4,
      }),
      membershipRole: "institution_owner",
    });
    await expect(
      updateCompetitionDraft("user_1", "comp_1", { minTeamSize: 1 }, stubDb),
    ).rejects.toMatchObject({ code: "competition_invalid_value", httpStatus: 400 });
  });

  it("allows patching minTeamSize=3 on a team-mode draft competition", async () => {
    const updatedRow = baseCompetition({
      status: "draft",
      mode: "team",
      minTeamSize: 3,
      maxTeamSize: 4,
    });
    const tx = {
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([updatedRow]),
          }),
        }),
      }),
    };
    const db = {
      transaction: (callback: (transaction: typeof tx) => unknown) => callback(tx),
    } as unknown as Database;
    assertCompetitionAccess.mockResolvedValue({
      competition: baseCompetition({
        status: "draft",
        mode: "team",
        minTeamSize: 2,
        maxTeamSize: 4,
      }),
      membershipRole: "institution_owner",
    });
    const result = await updateCompetitionDraft("user_1", "comp_1", { minTeamSize: 3 }, db);
    expect(result.minTeamSize).toBe(3);
  });
});

describe("F14 — createCompetitionDraft defaults mode to individual", () => {
  afterEach(() => vi.clearAllMocks());

  const makeCreateDb = () => {
    // Track what values are passed to db.insert().values()
    let capturedValues: Record<string, unknown> = {};

    const selectChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([{ id: "inst_1" }]),
    };

    const insertChain = {
      values: vi.fn((vals: Record<string, unknown>) => {
        capturedValues = vals;
        return {
          returning: vi.fn().mockResolvedValue([{ ...baseCompetition(), mode: vals.mode ?? null }]),
        };
      }),
    };

    const db: Database = {
      select: vi.fn().mockReturnValue(selectChain),
      insert: vi.fn().mockReturnValue(insertChain),
      transaction: vi.fn(async (run: (tx: unknown) => unknown) => run(db)),
    } as unknown as Database;

    return { db, getInsertedValues: () => capturedValues };
  };

  it("sets mode to individual when no mode is supplied in the input", async () => {
    const { db, getInsertedValues } = makeCreateDb();

    await createCompetitionDraft(
      "user_1",
      {
        institutionSlug: "test-inst",
        title: "Lomba Test",
        description: "Deskripsi",
        slug: null,
        topics: ["hackathon"],
      },
      db,
    );

    expect(getInsertedValues().mode).toBe("individual");
  });

  it("writes the topics in the transaction of the competition, at the id of the new row", async () => {
    const { db } = makeCreateDb();

    await createCompetitionDraft(
      "user_1",
      {
        institutionSlug: "test-inst",
        title: "Lomba Test",
        description: "Deskripsi",
        slug: null,
        topics: ["law", "essay"],
      },
      db,
    );

    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(insertCompetitionTopics).toHaveBeenCalledWith(db, "comp_1", ["law", "essay"]);
  });

  it("respects an explicit mode override when provided", async () => {
    const { db, getInsertedValues } = makeCreateDb();

    await createCompetitionDraft(
      "user_1",
      {
        institutionSlug: "test-inst",
        title: "Lomba Tim",
        description: "Deskripsi",
        slug: null,
        topics: ["hackathon"],
        mode: "team",
      },
      db,
    );

    expect(getInsertedValues().mode).toBe("team");
  });
});

// G6 — institution-scoped competition slug lookup (Step 6.5b)
describe("getCompetitionIdByInstitutionAndSlug", () => {
  const makeSlugDb = (rows: Array<{ id: string }>) =>
    ({
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue(rows),
            }),
          }),
        }),
      }),
    }) as unknown as Database;

  it("returns the competitionId when institution+slug match", async () => {
    const db = makeSlugDb([{ id: "comp_abc" }]);
    const result = await getCompetitionIdByInstitutionAndSlug("inst-a", "my-comp", db);
    expect(result).toBe("comp_abc");
  });

  it("throws competition_not_found when no match exists", async () => {
    const db = makeSlugDb([]);
    await expect(
      getCompetitionIdByInstitutionAndSlug("inst-a", "unknown-slug", db),
    ).rejects.toMatchObject({ code: "competition_not_found" });
  });

  it("same slug under different institutions resolves independently (no cross-tenant leak)", async () => {
    // Inst A returns comp_1, inst B returns comp_2 for the same slug "shared-slug".
    const dbA = makeSlugDb([{ id: "comp_1" }]);
    const dbB = makeSlugDb([{ id: "comp_2" }]);

    const idA = await getCompetitionIdByInstitutionAndSlug("inst-a", "shared-slug", dbA);
    const idB = await getCompetitionIdByInstitutionAndSlug("inst-b", "shared-slug", dbB);

    expect(idA).toBe("comp_1");
    expect(idB).toBe("comp_2");
    expect(idA).not.toBe(idB);
  });
});

// A personal institution is never document-verified — it has no documents, and it is excluded
// from the platform-ops verification queue for exactly that reason. These tests pin the
// consequence that matters: excluding it costs it no capability it would otherwise have. Publishing
// a FREE competition is gated on host trust, the actor's or a trusted owner's, and reads nothing
// about the institution's verification_status.
//
// That does NOT mean assertInstitutionVerified has no caller on this path. It does, and the
// distinction is the whole of DEC-0158. transitionCompetitionStatus calls it whenever the
// competition being published is PRICED, so an unverified institution may publish freely and may
// not charge. These tests use free competitions, which is why the gate does not fire in them; the
// paid case is proven against a live Postgres in manual-lane-db.integration.test.ts, including a
// test that fails if the call is removed.
describe("personal institution publish — capability is independent of institution verification", () => {
  afterEach(() => vi.clearAllMocks());

  const future = (days: number): Date => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d;
  };

  const publishableDraft = () =>
    baseCompetition({
      status: "draft",
      mode: "individual",
      location: "online",
      title: "Lomba Individu",
      description: "Deskripsi lengkap",
      registrationStartAt: future(2),
      registrationEndAt: future(10),
      eventStartAt: future(20),
      eventEndAt: future(25),
      resultAnnouncementAt: future(30),
      minimumParticipantEntries: 0,
    });

  // Serves exactly the read the publish path is expected to make: the competition's fee, for the
  // DEC-0158 charging gate, FREE here. Anything beyond that draws an empty result and fails the
  // transition, so this mock is the tripwire, not just a stub. A read of the institution's kind would
  // draw that empty result.
  //
  // The fee is null deliberately, and it is what these tests are ABOUT: publishing is independent
  // of institution verification, so a FREE competition must sail past the charging gate without a
  // verification lookup happening at all. If the gate ever started firing on free competitions, the
  // verification read would land here, draw an empty result, and fail, which is the tripwire
  // working.
  const makePersonalPublishDb = () => {
    const selectResults: unknown[][] = [[{ feeAmount: null }]];
    let selectCall = 0;
    const capturedUpdates: Record<string, unknown>[] = [];

    const selectNode = (result: unknown[]): Record<string, unknown> => {
      const n: Record<string, unknown> = {};
      for (const method of ["from", "innerJoin", "orderBy"]) n[method] = () => n;
      n.where = () => {
        const terminal = { ...n } as Record<string, unknown>;
        terminal.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
        return terminal;
      };
      n.limit = () => Promise.resolve(result);
      return n;
    };

    const db = {
      select: () => selectNode(selectResults[selectCall++] ?? []),
      update: () => ({
        set: (values: Record<string, unknown>) => {
          capturedUpdates.push(values);
          return {
            where: () => ({
              returning: () =>
                Promise.resolve([
                  { ...publishableDraft(), status: "published", publishedAt: new Date() },
                ]),
            }),
          };
        },
      }),
    } as unknown as Database;

    return { db, capturedUpdates };
  };

  it("publishes an individual-mode competition for a personal institution", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: publishableDraft(),
      membershipRole: "institution_owner",
    });
    assertPublishTrustSatisfied.mockResolvedValue(undefined);
    assertInstitutionNotSuspended.mockResolvedValue(undefined);
    const { db, capturedUpdates } = makePersonalPublishDb();

    const result = await transitionCompetitionStatus("user_1", "comp_1", "published", db);

    expect(result.competition.status).toBe("published");
    expect(capturedUpdates[0]).toMatchObject({ status: "published" });
    // The host trust gate, the actor's or a trusted owner's, is what authorizes this publish.
    expect(assertPublishTrustSatisfied).toHaveBeenCalledTimes(1);
    expect(assertPublishTrustSatisfied).toHaveBeenCalledWith("user_1", "inst_1", db);
    expect(assertCompetitionAccess).toHaveBeenCalledWith("user_1", "comp_1", "member", db);
  });

  it("publishes a team-mode competition of a personal institution and reads nothing of its kind", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: { ...publishableDraft(), mode: "team", minTeamSize: 2, maxTeamSize: 4 },
      membershipRole: "institution_owner",
    });
    assertPublishTrustSatisfied.mockResolvedValue(undefined);
    assertInstitutionNotSuspended.mockResolvedValue(undefined);
    const { db, capturedUpdates } = makePersonalPublishDb();

    const result = await transitionCompetitionStatus("user_1", "comp_1", "published", db);

    expect(result.competition.status).toBe("published");
    expect(capturedUpdates).toHaveLength(1);
    expect(capturedUpdates[0]).toMatchObject({ status: "published" });
  });

  it("runs the trust gate last and writes nothing when it refuses", async () => {
    assertCompetitionAccess.mockResolvedValue({
      competition: publishableDraft(),
      membershipRole: "institution_owner",
    });
    assertInstitutionNotSuspended.mockResolvedValue(undefined);
    assertPublishTrustSatisfied.mockRejectedValue(
      new CompetitionError(
        "competition_recruiter_not_trusted",
        403,
        "Publishing requires a trusted host, or a trusted owner of the institution",
      ),
    );
    const { db, capturedUpdates } = makePersonalPublishDb();

    await expect(
      transitionCompetitionStatus("user_1", "comp_1", "published", db),
    ).rejects.toMatchObject({ code: "competition_recruiter_not_trusted", httpStatus: 403 });
    expect(capturedUpdates).toEqual([]);
    expect(assertPublishTrustSatisfied).toHaveBeenCalledWith("user_1", "inst_1", db);
    expect(assertInstitutionNotSuspended.mock.invocationCallOrder[0]!).toBeLessThan(
      assertPublishTrustSatisfied.mock.invocationCallOrder[0]!,
    );
  });
});
