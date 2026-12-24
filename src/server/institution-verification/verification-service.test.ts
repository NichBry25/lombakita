// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
const { noticeSpy } = vi.hoisted(() => ({ noticeSpy: vi.fn(async () => ({})) }));
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, enqueueInstitutionTickNotice: noticeSpy };
});
// The request that a decision closes and the trust of its submitter are read through the real
// database in tick-staff-db.integration.test.ts. Here no request is pending.
vi.mock("@/server/institution-verification/tick-service", () => ({
  acquireInstitutionSubmissionLock: vi.fn(async () => undefined),
  closePendingRequestInTransaction: vi.fn(async () => null),
  hasTickRequestAwaitingReview: vi.fn(async () => false),
}));

import { VerificationError } from "./verification-core";
import { listInstitutionsForPlatformOps, verifyInstitution } from "./verification-service";

// ─── Condition inspection ─────────────────────────────────────────────────────

// Flattens a drizzle condition into the strings it is built from: column names, SQL operator
// fragments, and bound parameter values. Lets a test prove WHICH predicate a query carries
// without a live database. Same technique as the Fix-C guard tests in institution-service.test.ts.
const flattenCondition = (condition: unknown): string => {
  const parts: string[] = [];

  const walk = (node: unknown): void => {
    if (node === null || node === undefined) return;
    if (typeof node === "string") {
      parts.push(node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node !== "object") {
      parts.push(String(node));
      return;
    }

    const record = node as Record<string, unknown>;
    if (Array.isArray(record.queryChunks)) {
      record.queryChunks.forEach(walk);
      return;
    }
    // A Column carries the physical column name; a Param/StringChunk carries `value`.
    if (typeof record.name === "string") parts.push(record.name);
    if (record.value !== undefined) walk(record.value);
  };

  walk(condition);
  return parts.join(" ");
};

// ─── DB mocks ─────────────────────────────────────────────────────────────────

// Records every condition passed to .where(), in call order. listInstitutionsForPlatformOps
// issues the page query first, then the count query.
const makeListDb = (rows: unknown[], count: number) => {
  const capturedWhere: unknown[] = [];
  const capturedPageWindow: { limit?: unknown; offset?: unknown } = {};

  const node = (result: unknown[]): Record<string, unknown> => {
    const n: Record<string, unknown> = {};
    n.from = () => n;
    n.where = (condition: unknown) => {
      capturedWhere.push(condition);
      return n;
    };
    n.orderBy = () => n;
    n.limit = (limit: unknown) => {
      capturedPageWindow.limit = limit;
      return n;
    };
    n.offset = (offset: unknown) => {
      capturedPageWindow.offset = offset;
      return Promise.resolve(result);
    };
    n.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
    return n;
  };

  let call = 0;
  const db = {
    select: () => node(call++ === 0 ? rows : [{ count }]),
  } as never;

  return { db, capturedWhere, capturedPageWindow };
};

const institutionRow = (overrides: Record<string, unknown> = {}) => ({
  id: "inst_1",
  displayName: "Universitas Contoh",
  slug: "universitas-contoh",
  verificationStatus: "pending_verification",
  verifiedAt: null,
  rejectedAt: null,
  rejectionReason: null,
  createdAt: new Date("2026-07-01T00:00:00Z"),
  adminEmail: "owner@contoh.ac.id",
  ...overrides,
});

// ─── listInstitutionsForPlatformOps ───────────────────────────────────────────

describe("listInstitutionsForPlatformOps lists every kind", () => {
  it("puts no institution_type condition on the page query when no status filter is given", async () => {
    const { db, capturedWhere } = makeListDb([institutionRow()], 1);

    await listInstitutionsForPlatformOps({ actorRole: "platform_ops", db });

    const pageWhere = flattenCondition(capturedWhere[0]);
    expect(pageWhere).not.toContain("institution_type");
    expect(pageWhere).not.toContain("personal");
  });

  it("applies the same predicate to the count query so the total matches the rows", async () => {
    // A mismatch here is the classic pagination bug: rows filtered, total not, leaving a last
    // page of nothing and an inflated "N institusi" header.
    const { db, capturedWhere } = makeListDb([institutionRow()], 1);

    await listInstitutionsForPlatformOps({ actorRole: "platform_ops", db });

    expect(capturedWhere).toHaveLength(2);
    expect(capturedWhere[0]).toBe(capturedWhere[1]);
  });

  it("filters by status alone when a status filter is applied", async () => {
    const { db, capturedWhere } = makeListDb([], 0);

    await listInstitutionsForPlatformOps({
      actorRole: "platform_ops",
      statusFilter: "verified",
      db,
    });

    const pageWhere = flattenCondition(capturedWhere[0]);
    expect(pageWhere).not.toContain("personal");
    expect(pageWhere).toContain("verification_status");
    expect(pageWhere).toContain("verified");
  });

  it("asks the database for the 5 rows asked for, from the offset of its page, and the total is the count of the whole list", async () => {
    const { db, capturedPageWindow } = makeListDb([institutionRow()], 12);

    const result = await listInstitutionsForPlatformOps({
      actorRole: "platform_ops",
      page: 2,
      pageSize: 5,
      db,
    });

    expect(capturedPageWindow).toEqual({ limit: 5, offset: 5 });
    expect(result.total).toBe(12);
  });

  it("asks for 20 rows when it is given no number", async () => {
    const { db, capturedPageWindow } = makeListDb([], 0);

    await listInstitutionsForPlatformOps({ actorRole: "platform_ops", db });

    expect(capturedPageWindow).toEqual({ limit: 20, offset: 0 });
  });

  it("still refuses a non-platform_ops actor before touching the database", async () => {
    const { db, capturedWhere } = makeListDb([], 0);

    await expect(
      listInstitutionsForPlatformOps({ actorRole: "recruiter", db }),
    ).rejects.toMatchObject({ status: 403 });
    expect(capturedWhere).toHaveLength(0);
  });
});

// ─── verifyInstitution ────────────────────────────────────────────────────────

describe("verifyInstitution treats a personal institution like any other kind", () => {
  const makeVerifyDb = (currentRows: unknown[]) => {
    const writes = { updates: 0, inserts: 0, updateSets: [] as unknown[] };

    const selectNode = (result: unknown[]): Record<string, unknown> => {
      const n: Record<string, unknown> = {};
      for (const method of ["from", "innerJoin", "where", "orderBy"]) n[method] = () => n;
      n.limit = () => Promise.resolve(result);
      n.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
      return n;
    };

    // The service resolves the platform-ops ACTOR from the database first, then reads the
    // institution, then runs the conflict rule's four reads in order: a membership, a submission this
    // actor filed, the acting account's own address, and an invitation naming them
    // (operator-institution-conflict.ts). The queue answers positionally; `suspendedAt: null` is
    // required rather than cosmetic, because the resolver refuses a row whose suspension field is not
    // exactly null.
    const selects = [
      [{ id: "ops_1", role: "platform_ops", suspendedAt: null }],
      currentRows,
      [],
      [],
      [{ email: "ops_1@lombakita.test" }],
      [],
    ];
    let call = 0;

    const db: Record<string, unknown> = {
      select: () => selectNode(selects[call++] ?? []),
      update: () => {
        writes.updates += 1;
        return {
          set: (values: unknown) => {
            writes.updateSets.push(values);
            return {
              where: () => ({
                returning: () =>
                  Promise.resolve([
                    {
                      id: "inst_1",
                      verificationStatus: "verified",
                      verifiedAt: new Date(),
                      rejectedAt: null,
                      rejectionReason: null,
                    },
                  ]),
              }),
            };
          },
        };
      },
      insert: () => {
        writes.inserts += 1;
        return {
          values: () => ({
            returning: () =>
              Promise.resolve([
                {
                  id: "audit_1",
                  actorUserId: "ops_1",
                  fromStatus: "under_review",
                  toStatus: "verified",
                  reason: null,
                  createdAt: new Date(),
                },
              ]),
          }),
        };
      },
    };
    db.transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(db);

    return { db: db as never, writes };
  };

  it("moves a personal institution to under_review like any other kind", async () => {
    const { db, writes } = makeVerifyDb([
      {
        id: "inst_personal",
        slug: "inst-personal",
        displayName: "Institusi pribadi",
        institutionType: "personal",
        verificationStatus: "pending_verification",
      },
    ]);

    await expect(
      verifyInstitution({
        institutionId: "inst_personal",
        targetStatus: "under_review",
        actorUserId: "ops_1",
        db,
      }),
    ).resolves.toBeDefined();

    expect(writes.updates).toBe(1);
    expect(writes.inserts).toBe(1);
  });

  it("gives a personal institution the staff tick", async () => {
    const { db, writes } = makeVerifyDb([
      {
        id: "inst_personal",
        slug: "inst-personal",
        displayName: "Institusi pribadi",
        institutionType: "personal",
        verificationStatus: "under_review",
      },
    ]);

    const result = await verifyInstitution({
      institutionId: "inst_personal",
      targetStatus: "verified",
      actorUserId: "ops_1",
      db,
    });

    expect(result.institution.verificationStatus).toBe("verified");
    expect(writes.updateSets[0]).toMatchObject({ tickPath: "staff" });
  });

  it("still verifies a full institution — the guard is type-scoped, not a blanket block", async () => {
    const { db, writes } = makeVerifyDb([
      {
        id: "inst_1",
        slug: "universitas-contoh",
        displayName: "Universitas Contoh",
        institutionType: "university",
        verificationStatus: "under_review",
      },
    ]);

    const result = await verifyInstitution({
      institutionId: "inst_1",
      targetStatus: "verified",
      actorUserId: "ops_1",
      db,
    });

    expect(result.institution.verificationStatus).toBe("verified");
    expect(result.auditEntry.toStatus).toBe("verified");
    expect(writes.updates).toBe(1);
    expect(writes.inserts).toBe(1);
  });
});

describe("verifyInstitution — revocation and concurrent-decision safety", () => {
  // Same shape as makeVerifyDb above, but the UPDATE's result is configurable: an empty array is
  // what Postgres returns when the CAS predicate no longer matches, i.e. another actor moved the
  // institution first.
  const makeTransitionDb = (currentRow: Record<string, unknown>, updateResult: unknown[]) => {
    const writes = { updates: 0, inserts: 0 };
    const updateWhere: unknown[] = [];

    const selectNode = (result: unknown[]): Record<string, unknown> => {
      const n: Record<string, unknown> = {};
      for (const method of ["from", "innerJoin", "where", "orderBy"]) n[method] = () => n;
      n.limit = () => Promise.resolve(result);
      n.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
      return n;
    };

    // Same queue as makeVerifyDb: actor, institution, the conflict rule's four reads.
    const selects = [
      [{ id: "ops_1", role: "platform_ops", suspendedAt: null }],
      [currentRow],
      [],
      [],
      [{ email: "ops_1@lombakita.test" }],
      [],
    ];
    let call = 0;

    const db: Record<string, unknown> = {
      select: () => selectNode(selects[call++] ?? []),
      update: () => {
        writes.updates += 1;
        return {
          set: () => ({
            where: (condition: unknown) => {
              updateWhere.push(condition);
              return { returning: () => Promise.resolve(updateResult) };
            },
          }),
        };
      },
      insert: () => {
        writes.inserts += 1;
        return {
          values: (payload: Record<string, unknown>) => ({
            returning: () =>
              Promise.resolve([
                {
                  id: "audit_1",
                  actorUserId: "ops_1",
                  fromStatus: payload.fromStatus,
                  toStatus: payload.toStatus,
                  reason: payload.reason ?? null,
                  createdAt: new Date(),
                },
              ]),
          }),
        };
      },
    };
    db.transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(db);

    return { db: db as never, writes, updateWhere };
  };

  const verifiedInstitution = {
    id: "inst_1",
    slug: "pt-contoh",
    displayName: "PT Contoh",
    institutionType: "company" as const,
    verificationStatus: "verified" as const,
  };

  it("revokes a verified institution, recording the reason and the from→to in the audit trail", async () => {
    const { db, writes } = makeTransitionDb(verifiedInstitution, [
      {
        id: "inst_1",
        verificationStatus: "rejected",
        verifiedAt: new Date(),
        rejectedAt: new Date(),
        rejectionReason: "Dokumen NPWP tidak sesuai catatan resmi",
      },
    ]);

    const result = await verifyInstitution({
      institutionId: "inst_1",
      targetStatus: "rejected",
      reason: "Dokumen NPWP tidak sesuai catatan resmi",
      actorUserId: "ops_1",
      db,
    });

    expect(result.institution.verificationStatus).toBe("rejected");
    // verified→rejected is what makes this a revocation rather than a denial — it is the only
    // record that tells the two apart, so it has to be written exactly this way.
    expect(result.auditEntry.fromStatus).toBe("verified");
    expect(result.auditEntry.toStatus).toBe("rejected");
    expect(result.auditEntry.reason).toBe("Dokumen NPWP tidak sesuai catatan resmi");
    expect(writes.updates).toBe(1);
    expect(writes.inserts).toBe(1);
  });

  it("pins the UPDATE to the status the decision was made against", async () => {
    const { db, updateWhere } = makeTransitionDb(verifiedInstitution, [
      {
        id: "inst_1",
        verificationStatus: "rejected",
        verifiedAt: new Date(),
        rejectedAt: new Date(),
        rejectionReason: "alasan",
      },
    ]);

    await verifyInstitution({
      institutionId: "inst_1",
      targetStatus: "rejected",
      reason: "alasan",
      actorUserId: "ops_1",
      db,
    });

    // Without verification_status in the WHERE clause the transition is last-write-wins and the
    // loser's audit row describes a change that never happened.
    const condition = flattenCondition(updateWhere[0]);
    expect(condition).toContain("verification_status");
    expect(condition).toContain("verified");
  });

  it("returns 409 and writes no audit row when another actor decided first", async () => {
    // Zero rows updated: the institution was 'verified' when this request read it, and something
    // else moved it before the UPDATE ran.
    const { db, writes } = makeTransitionDb(verifiedInstitution, []);

    const error = await verifyInstitution({
      institutionId: "inst_1",
      targetStatus: "rejected",
      reason: "alasan",
      actorUserId: "ops_1",
      db,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(VerificationError);
    expect(error).toMatchObject({ code: "verification_transition_conflict", status: 409 });
    expect(writes.inserts).toBe(0);
  });

  it("notifies the owner that a verification was revoked, not that an application was rejected", async () => {
    noticeSpy.mockClear();

    const { db } = makeTransitionDb(verifiedInstitution, [
      {
        id: "inst_1",
        verificationStatus: "rejected",
        verifiedAt: new Date(),
        rejectedAt: new Date(),
        rejectionReason: "Dokumen tidak lagi valid",
      },
    ]);

    await verifyInstitution({
      institutionId: "inst_1",
      targetStatus: "rejected",
      reason: "Dokumen tidak lagi valid",
      actorUserId: "ops_1",
      db,
    });

    // The owner never filed anything here — a turn-down notice would describe an event that did not
    // happen.
    expect(noticeSpy).toHaveBeenCalledTimes(1);
    expect(noticeSpy).toHaveBeenCalledWith({
      payload: expect.objectContaining({
        institutionId: "inst_1",
        kind: "tick_revoked",
        reason: "Dokumen tidak lagi valid",
      }),
    });
    expect(noticeSpy).not.toHaveBeenCalledWith({
      payload: expect.objectContaining({ kind: "tick_request_turned_down" }),
    });
  });

  it("still refuses verified → under_review — un-verifying is only ever an explicit revocation", async () => {
    const { db, writes } = makeTransitionDb(verifiedInstitution, []);

    const error = await verifyInstitution({
      institutionId: "inst_1",
      targetStatus: "under_review",
      actorUserId: "ops_1",
      db,
    }).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "verification_invalid_transition", status: 409 });
    expect(writes.updates).toBe(0);
  });
});
