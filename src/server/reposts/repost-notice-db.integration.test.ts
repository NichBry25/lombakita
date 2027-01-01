// @vitest-environment node

// The notices of a takedown and of a claim, through the real route handlers and services, against
// real rows. The session and the connection are staged per request (this process has neither a
// cookie nor a pooled client), and the role gate is the real assertSessionRole. Every test runs in a
// transaction that is rolled back. Only the enqueue functions are replaced, with spies. Every repost
// is built through the staff routes or the manual routes, every claim through the claim routes, and
// every staff action through the platform_ops routes. A row is written directly only for the
// accounts, workspaces and memberships, and for the organisation email of a claimant. Each such
// place says so.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  windowCounts: new Map<string, number>(),
  sentEmails: [] as { toEmail: string; title: string; body: string; audience: string }[],
  sentReminderEmails: [] as { toEmail: string; title: string }[],
}));

// after() needs the request scope of the framework, so its task runs at once here.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

vi.mock("@/server/notifications/notification-email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/notifications/notification-email")>()),
  sendRepostNoticeEmail: async (options: {
    toEmail: string;
    title: string;
    body: string;
    audience: string;
  }) => {
    routeState.sentEmails.push(options);
  },
  sendSavedListingReminderEmail: async (options: { toEmail: string; title: string }) => {
    routeState.sentReminderEmails.push(options);
  },
}));

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async () => undefined,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: routeState.actorRole,
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

// A fixed window kept in memory: the first `limit` calls of a key are allowed and the rest refused.
vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: async (input: { key: string; limit: number; windowSeconds: number }) => {
    const count = (routeState.windowCounts.get(input.key) ?? 0) + 1;
    routeState.windowCounts.set(input.key, count);
    return count <= input.limit
      ? { allowed: true, retryAfterSeconds: 0 }
      : { allowed: false, retryAfterSeconds: input.windowSeconds };
  },
}));

import { enqueueRepostNotice } from "@/server/async/enqueue";
import { processRepostNoticeJob, type RepostNoticeJob } from "@/server/async/jobs/repost-notice";
import {
  processSavedListingReminderJob,
  type SavedListingReminderJob,
} from "@/server/async/jobs/saved-listing-reminder";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as posterTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown/route";
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualImageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as manualAttachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { POST as reportTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { POST as decideTakedownRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_TITLE = "Lomba Uji Pemberitahuan";
const ORGANIZER_DOMAIN = "himti.org";
const ORGANIZER_SITE = `https://${ORGANIZER_DOMAIN}`;
const STAFF_NOTE = "Diperiksa staf lewat surel penyelenggara.";
const REQUESTER_EMAIL = "penyelenggara.nyata@contoh.test";
const REQUEST_REASON = "Kami penyelenggara asli dan tidak mengizinkan unggahan ulang ini.";
const REQUESTER_IP = "198.51.100.9";
const ORGANIZER_TAKEDOWN_REASON = "Diturunkan atas permintaan penyelenggara.";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      routeState.transaction = tx as unknown as Database;
      await test(tx as unknown as Database);
      (tx as Tx).rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    routeState.transaction = null;
  }
};

beforeEach(() => {
  vi.clearAllMocks();
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.actorRole = "candidate";
  routeState.storedObjects.clear();
  routeState.windowCounts.clear();
  routeState.sentEmails.length = 0;
  routeState.sentReminderEmails.length = 0;
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

type SeededUser = { id: string; email: string; name: string };

// Planted directly: the account seeds.
const seedUser = async (
  tx: Database,
  label: string,
  options: { role?: AppRole } = {},
): Promise<SeededUser> => {
  const suffix = freshPart();
  const email = `${label}_${suffix}@example.test`;
  const name = `Nama ${label} ${suffix}`;
  const now = new Date();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name,
      email,
      username: `${label}_${suffix}`,
      role: options.role ?? "candidate",
      emailVerified: now,
      candidateVerifiedAt: now,
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return { id: row.id, email, name };
};

const seedStaff = (tx: Database, label = "staf"): Promise<SeededUser> =>
  seedUser(tx, label, { role: "platform_ops" });

// Planted directly: the confirmed organisation email of a claimant, which no route in this step writes.
const seedOrganizationEmail = async (
  tx: Database,
  userId: string,
  domain: string,
): Promise<void> => {
  await tx.insert(schema.hostOrganizationEmails).values({
    userId,
    email: `pengurus_${freshPart()}@${domain}`,
    domain,
    confirmedAt: new Date(),
  });
};

// Planted directly: a workspace seed.
const seedWorkspace = async (tx: Database, displayName: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.institutions)
    .values({ displayName, slug: `ruang-${freshPart()}`, institutionType: "company" })
    .returning({ id: schema.institutions.id });
  if (!row) throw new Error("No workspace row");
  return row.id;
};

type Claimant = { user: SeededUser; workspaceId: string };

// A claimant who runs a workspace of their own and holds an organisation email on the organiser's domain.
const seedClaimant = async (tx: Database, label: string): Promise<Claimant> => {
  const user = await seedUser(tx, label);
  await seedOrganizationEmail(tx, user.id, ORGANIZER_DOMAIN);
  const workspaceId = await seedWorkspace(tx, `Himpunan Resmi ${freshPart()}`);
  // Planted directly: a membership seed.
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId: workspaceId, userId: user.id, membershipRole: "institution_owner" });
  return { user, workspaceId };
};

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const inboxRowsOf = (tx: Database, userId: string) =>
  tx
    .select()
    .from(schema.notifications)
    .where(
      and(eq(schema.notifications.userId, userId), eq(schema.notifications.type, "repost_notice")),
    );

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type ReplyBody = {
  claimId: string;
  outcome: string;
  repost: { id: string };
  claim: { id: string; outcome: string };
  id: string;
  fileKey: string;
  error: { code: string; message: string };
};

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

const jsonRequest = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/test", {
    method,
    headers: {
      "content-type": "application/json",
      ...(routeState.actorUserId === null ? {} : { "x-expected-user-id": routeState.actorUserId }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

const actAs = (user: { id: string }, role: AppRole = "candidate"): void => {
  routeState.actorUserId = user.id;
  routeState.actorRole = role;
};

type Body = Record<string, unknown>;

const fileClaim = async (competitionId: string, body: Body): Promise<Reply> =>
  reply(await claimRoute(jsonRequest("POST", body), paramsOf(competitionId)));

const moveClaimBody = (method: string, targetInstitutionId: string): Body => ({
  method,
  claimAction: "move",
  targetInstitutionId,
});

const takeDownClaimBody = (method: string): Body => ({ method, claimAction: "take_down" });

const decideClaim = async (claimId: string, body: Body): Promise<Reply> =>
  reply(
    await decideClaimRoute(jsonRequest("POST", body), { params: Promise.resolve({ claimId }) }),
  );

const requestWholeListingTakedown = async (competitionId: string): Promise<Reply> =>
  reply(
    await requestTakedownRoute(
      jsonRequest(
        "POST",
        { requesterEmail: REQUESTER_EMAIL, reason: REQUEST_REASON, scope: "whole_listing" },
        { "x-forwarded-for": REQUESTER_IP },
      ),
      paramsOf(competitionId),
    ),
  );

const decideTakedown = async (requestId: string, body: Body): Promise<Reply> =>
  reply(
    await decideTakedownRoute(jsonRequest("POST", body), {
      params: Promise.resolve({ requestId }),
    }),
  );

const takedownForReports = async (competitionId: string): Promise<Reply> =>
  reply(
    await reportTakedownRoute(
      jsonRequest("POST", { note: STAFF_NOTE, releaseLinks: false }),
      paramsOf(competitionId),
    ),
  );

// ── A complete repost, written through the create, save and image routes ─────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const lombaFields = (): Body => ({
  title: BASE_TITLE,
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: ORGANIZER_SITE,
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Ketua" }],
  categories: [
    {
      title: "Cabang Olimpiade",
      registrationEnd: { date: futureDate(10), time: null },
      audience: ["sma_smk"],
      mode: "individual",
      feeState: "free",
      topics: ["olympiad"],
      registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
      location: "online",
    },
  ],
});

type RouteContext = { params: Promise<{ competitionId: string }> };

type Lane = {
  create: (request: Request) => Promise<Response>;
  publish: (request: Request, context: RouteContext) => Promise<Response>;
  imageUpload: (request: Request, context: RouteContext) => Promise<Response>;
  attachImage: (request: Request, context: RouteContext) => Promise<Response>;
};

const staffLane: Lane = {
  create: staffCreateRoute,
  publish: staffPublishRoute,
  imageUpload: staffImageUploadRoute,
  attachImage: staffAttachImageRoute,
};

const manualLane: Lane = {
  create: manualCreateRoute,
  publish: manualPublishRoute,
  imageUpload: manualImageUploadRoute,
  attachImage: manualAttachImageRoute,
};

const attachOneImage = async (lane: Lane, competitionId: string): Promise<void> => {
  const grant = await reply(
    await lane.imageUpload(
      jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, { sizeBytes: 2000, contentType: "image/png" });
  const attached = await lane.attachImage(
    jsonRequest("POST", { fileKey: grant.body.fileKey }),
    paramsOf(competitionId),
  );
  expect(attached.status).toBe(201);
};

// The poster or staff session is staged by the caller.
const createPublished = async (lane: Lane): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", lombaFields())));
  expect(created.status).toBe(201);
  const competitionId = created.body.repost.id;
  await attachOneImage(lane, competitionId);
  const published = await reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
  return competitionId;
};

// A published staff repost. The session is left on the staff member who posted it.
const createStaffRepost = async (tx: Database): Promise<string> => {
  const staff = await seedStaff(tx, "penulis");
  actAs(staff, "platform_ops");
  return createPublished(staffLane);
};

// A published manual repost. The session is left on the poster.
const createManualRepost = async (
  tx: Database,
): Promise<{ competitionId: string; poster: SeededUser }> => {
  const poster = await seedUser(tx, "pengunggah");
  actAs(poster);
  return { competitionId: await createPublished(manualLane), poster };
};

// The claimant files a move claim that waits for staff, and the session is left on them.
const fileWaitingMove = async (
  tx: Database,
  competitionId: string,
  label: string,
): Promise<{ claimId: string; claimant: Claimant }> => {
  const claimant = await seedClaimant(tx, label);
  actAs(claimant.user);
  const filed = await fileClaim(competitionId, moveClaimBody("staff_check", claimant.workspaceId));
  expect(filed.status).toBe(201);
  expect(filed.body.outcome).toBe("pending");
  return { claimId: filed.body.claimId, claimant };
};

const actAsNewStaff = async (tx: Database): Promise<void> => {
  actAs(await seedStaff(tx), "platform_ops");
};

const approveMoveAsNewStaff = async (tx: Database, claimId: string): Promise<void> => {
  await actAsNewStaff(tx);
  const approved = await decideClaim(claimId, { action: "approve", note: null });
  expect(approved.body.claim.outcome).toBe("moved");
};

const noticeCalls = () => vi.mocked(enqueueRepostNotice).mock.calls.map(([payload]) => payload);

const noticeTo = (recipientUserId: string, competitionId: string, kind: string) => ({
  recipientUserId,
  competitionId,
  kind,
  epoch: expect.any(Number),
});

const describeDb = describe.skipIf(skipWithoutDatabase);

// ── Takedowns ────────────────────────────────────────────────────────────────────────────────

describeDb("the notices of a takedown (real database)", () => {
  it("a takedown for reports tells the poster of a manual repost", async () => {
    await inRollback(async (tx) => {
      const { competitionId, poster } = await createManualRepost(tx);
      await actAsNewStaff(tx);

      const taken = await takedownForReports(competitionId);

      expect(taken.status).toBe(200);
      expect(noticeCalls()).toEqual([noticeTo(poster.id, competitionId, "poster_taken_down")]);
    });
  });

  it("a decided takedown request tells the poster and carries nothing the requester wrote", async () => {
    await inRollback(async (tx) => {
      const { competitionId, poster } = await createManualRepost(tx);
      const requested = await requestWholeListingTakedown(competitionId);
      expect(requested.status).toBe(201);
      await actAsNewStaff(tx);

      const decided = await decideTakedown(requested.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      expect(noticeCalls()).toEqual([noticeTo(poster.id, competitionId, "poster_taken_down")]);
      const payloadText = JSON.stringify(noticeCalls());
      expect(payloadText).not.toContain(REQUESTER_EMAIL);
      expect(payloadText).not.toContain(REQUEST_REASON);
    });
  });

  it("a takedown request decided on a staff takedown tells the poster once, with the final notice and no further takedown notice", async () => {
    await inRollback(async (tx) => {
      const { competitionId, poster } = await createManualRepost(tx);
      const requested = await requestWholeListingTakedown(competitionId);
      expect(requested.status).toBe(201);
      await actAsNewStaff(tx);
      const reported = await takedownForReports(competitionId);
      expect(reported.status).toBe(200);
      expect(noticeCalls()).toEqual([noticeTo(poster.id, competitionId, "poster_taken_down")]);
      vi.mocked(enqueueRepostNotice).mockClear();

      const decided = await decideTakedown(requested.body.id, {
        action: "take_down",
        note: STAFF_NOTE,
        releaseLinks: false,
      });

      expect(decided.status).toBe(200);
      expect((await rowOf(tx, competitionId)).takenDownKind).toBe("organizer_request");
      expect(noticeCalls()).toEqual([noticeTo(poster.id, competitionId, "poster_takedown_final")]);
    });
  });

  it("a takedown of a staff repost tells no poster", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      await actAsNewStaff(tx);

      const taken = await takedownForReports(competitionId);

      expect(taken.status).toBe(200);
      expect(noticeCalls()).toEqual([]);
    });
  });

  it("the poster's own takedown tells nobody", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createManualRepost(tx);

      const taken = await reply(
        await posterTakedownRoute(jsonRequest("POST", {}), paramsOf(competitionId)),
      );

      expect(taken.status).toBe(200);
      expect(noticeCalls()).toEqual([]);
    });
  });
});

// ── Saved listing reminders ──────────────────────────────────────────────────────────────────

const reminderJobFor = (userId: string, competitionId: string): SavedListingReminderJob =>
  ({
    id: `reminder-${freshPart()}`,
    data: {
      userId,
      competitionId,
      deadlineKind: "registration_close",
      reminderKind: "three_days",
      closeAt: new Date(Date.now() + 3 * DAY_MS).toISOString(),
    },
  }) as unknown as SavedListingReminderJob;

const reminderInboxRowsOf = (tx: Database, userId: string) =>
  tx
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.userId, userId),
        eq(schema.notifications.type, "saved_listing_reminder"),
      ),
    );

describeDb("the saved listing reminder of a repost (real database)", () => {
  it("tells the saver of a live repost and tells nobody once the repost is taken down", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createManualRepost(tx);
      const saver = await seedUser(tx, "penyimpan");

      await processSavedListingReminderJob(reminderJobFor(saver.id, competitionId));

      expect(routeState.sentReminderEmails).toHaveLength(1);
      expect(await reminderInboxRowsOf(tx, saver.id)).toHaveLength(1);

      await actAsNewStaff(tx);
      const taken = await takedownForReports(competitionId);
      expect(taken.status).toBe(200);

      await processSavedListingReminderJob(reminderJobFor(saver.id, competitionId));

      expect(routeState.sentReminderEmails).toHaveLength(1);
      expect(await reminderInboxRowsOf(tx, saver.id)).toHaveLength(1);
    });
  });
});

// ── Claims ───────────────────────────────────────────────────────────────────────────────────

describeDb("the notices of a claim (real database)", () => {
  it("a move approved by staff tells the claimant and, on a staff repost, no poster", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);

      const filed = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", claimant.workspaceId),
      );
      await approveMoveAsNewStaff(tx, filed.body.claimId);

      expect(noticeCalls()).toEqual([
        noticeTo(claimant.user.id, competitionId, "claimant_approved_move"),
      ]);
    });
  });

  it("a move approved by staff tells the claimant and the poster of a manual repost", async () => {
    await inRollback(async (tx) => {
      const { competitionId, poster } = await createManualRepost(tx);
      const { claimId, claimant } = await fileWaitingMove(tx, competitionId, "penyelenggara");
      expect(noticeCalls()).toEqual([]);
      await actAsNewStaff(tx);

      const approved = await decideClaim(claimId, { action: "approve", note: STAFF_NOTE });

      expect(approved.body.claim.outcome).toBe("moved");
      expect(noticeCalls()).toEqual([
        noticeTo(claimant.user.id, competitionId, "claimant_approved_move"),
        noticeTo(poster.id, competitionId, "poster_claimed"),
      ]);
      const payloadText = JSON.stringify(noticeCalls());
      expect(payloadText).not.toContain(claimant.user.name);
    });
  });

  it("a claim by the poster themself tells no poster notice", async () => {
    await inRollback(async (tx) => {
      const { competitionId, poster } = await createManualRepost(tx);
      const workspaceId = await seedWorkspace(tx, `Ruang Pengunggah ${freshPart()}`);
      // Planted directly: a membership seed.
      await tx.insert(schema.institutionMemberships).values({
        institutionId: workspaceId,
        userId: poster.id,
        membershipRole: "institution_owner",
      });
      const filed = await fileClaim(competitionId, moveClaimBody("staff_check", workspaceId));
      expect(filed.body.outcome).toBe("pending");
      await actAsNewStaff(tx);

      const approved = await decideClaim(filed.body.claimId, { action: "approve", note: null });

      expect(approved.body.claim.outcome).toBe("moved");
      expect(noticeCalls()).toEqual([noticeTo(poster.id, competitionId, "claimant_approved_move")]);
    });
  });

  it("a take_down claim tells the poster with the fixed reason the job reads", async () => {
    await inRollback(async (tx) => {
      const { competitionId, poster } = await createManualRepost(tx);
      const claimant = await seedClaimant(tx, "penyelenggara");
      actAs(claimant.user);
      const filed = await fileClaim(competitionId, takeDownClaimBody("staff_check"));
      expect(filed.body.outcome).toBe("pending");
      await actAsNewStaff(tx);

      const approved = await decideClaim(filed.body.claimId, { action: "approve", note: null });

      expect(approved.body.claim.outcome).toBe("taken_down");
      expect(noticeCalls()).toEqual([
        noticeTo(claimant.user.id, competitionId, "claimant_approved_take_down"),
        noticeTo(poster.id, competitionId, "poster_taken_down"),
      ]);
      expect((await rowOf(tx, competitionId)).takenDownReason).toBe(ORGANIZER_TAKEDOWN_REASON);

      const posterNotice = noticeCalls()[1];
      await processRepostNoticeJob({
        id: "job_t",
        data: posterNotice,
      } as unknown as RepostNoticeJob);

      const expectedBody = `${BASE_TITLE} tidak lagi tampil di Lombakita. Alasan: ${ORGANIZER_TAKEDOWN_REASON}`;
      const inboxRows = await inboxRowsOf(tx, poster.id);
      expect(inboxRows.map((row) => row.body)).toEqual([expectedBody]);
      expect(routeState.sentEmails).toEqual([
        {
          toEmail: poster.email,
          recipientId: poster.id,
          title: "Repost Anda sudah diturunkan",
          body: expectedBody,
          audience: "poster",
          language: "id",
        },
      ]);
    });
  });

  it("a claim filed on a claimed repost is stored disputed and tells its claimant", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const firstFiled = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", first.workspaceId),
      );
      await approveMoveAsNewStaff(tx, firstFiled.body.claimId);
      vi.mocked(enqueueRepostNotice).mockClear();
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);

      const disputed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );

      expect(disputed.body.outcome).toBe("disputed");
      expect(noticeCalls()).toEqual([noticeTo(second.user.id, competitionId, "claimant_disputed")]);
    });
  });

  it("a claim that waits for staff sends nothing at filing", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createManualRepost(tx);

      await fileWaitingMove(tx, competitionId, "penyelenggara");

      expect(noticeCalls()).toEqual([]);
    });
  });

  it("a refusal tells the claimant with the staff note, and without one carries no note", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const withNote = await fileWaitingMove(tx, competitionId, "pertama");
      const withoutNote = await fileWaitingMove(tx, competitionId, "kedua");
      await actAsNewStaff(tx);

      const noted = await decideClaim(withNote.claimId, { action: "refuse", note: STAFF_NOTE });
      const plain = await decideClaim(withoutNote.claimId, { action: "refuse", note: null });

      expect(noted.status).toBe(200);
      expect(plain.status).toBe(200);
      expect(noticeCalls()).toEqual([
        {
          ...noticeTo(withNote.claimant.user.id, competitionId, "claimant_refused"),
          note: STAFF_NOTE,
        },
        noticeTo(withoutNote.claimant.user.id, competitionId, "claimant_refused"),
      ]);
    });
  });

  it("keeping the first claim refuses the disputed claim and tells its claimant", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createStaffRepost(tx);
      const first = await seedClaimant(tx, "pertama");
      actAs(first.user);
      const firstFiled = await fileClaim(
        competitionId,
        moveClaimBody("organization_email", first.workspaceId),
      );
      await approveMoveAsNewStaff(tx, firstFiled.body.claimId);
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );
      vi.mocked(enqueueRepostNotice).mockClear();
      await actAsNewStaff(tx);

      const kept = await decideClaim(disputed.body.claimId, { action: "keep", note: STAFF_NOTE });

      expect(kept.status).toBe(200);
      expect(noticeCalls()).toEqual([
        { ...noticeTo(second.user.id, competitionId, "claimant_refused"), note: STAFF_NOTE },
      ]);
    });
  });

  it("an overturn tells both claimants and not the poster, whom the first claim told", async () => {
    await inRollback(async (tx) => {
      const { competitionId } = await createManualRepost(tx);
      const first = await fileWaitingMove(tx, competitionId, "pertama");
      await actAsNewStaff(tx);
      const approved = await decideClaim(first.claimId, { action: "approve", note: null });
      expect(approved.body.claim.outcome).toBe("moved");
      const second = await seedClaimant(tx, "kedua");
      actAs(second.user);
      const disputed = await fileClaim(
        competitionId,
        moveClaimBody("staff_check", second.workspaceId),
      );
      expect(disputed.body.outcome).toBe("disputed");
      vi.mocked(enqueueRepostNotice).mockClear();
      await actAsNewStaff(tx);

      const overturned = await decideClaim(disputed.body.claimId, {
        action: "overturn",
        note: STAFF_NOTE,
      });

      expect(overturned.status).toBe(200);
      expect(noticeCalls()).toEqual([
        noticeTo(first.claimant.user.id, competitionId, "claimant_overturned"),
        noticeTo(second.user.id, competitionId, "claimant_approved_move"),
      ]);
    });
  });
});
