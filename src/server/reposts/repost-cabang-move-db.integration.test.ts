// @vitest-environment node

// The move of the values of a repost to its cabang, against real rows. A repost is made through the
// real route handlers and then given the stored shape of an unmoved one. Every test runs in a
// transaction that is rolled back. A row is planted directly where no route writes it: an account,
// a hosted host, the date of the last change, the archived status and a broken link.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { formatRupiah } from "@/lib/finance/payment-display";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  asSentByRepostForm,
  plantUnmovedRepost,
  requestCabangOf,
  type UnmovedCabangAmounts,
  type UnmovedRepostValues,
} from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  windowCounts: new Map<string, number>(),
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

import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { DELETE as deleteRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  loadUnmovedReposts,
  moveRepostCabangFields,
  moveUnmovedReposts,
  unmovedCountsOf,
  UnmovedCountsChangedError,
} from "@/server/reposts/repost-cabang-move";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";

const DAY_MS = 24 * 60 * 60 * 1000;
const PLANTED_UPDATED_AT = new Date("2026-11-01T00:00:00Z");
const GENERAL_DESCRIPTION = "Keterangan umum lomba uji.";
const OWN_DESCRIPTION = "Uraian cabang pertama.";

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
  routeState.actorRole = "platform_ops";
  routeState.windowCounts.clear();
});

const freshPart = (): string => randomUUID().slice(0, 8);

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}_${suffix}@example.test`,
      username: `${label}_${suffix}`,
      role,
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

const stageStaff = async (tx: Database): Promise<string> => {
  const staffId = await seedUser(tx, "ops_move", "platform_ops");
  routeState.actorUserId = staffId;
  routeState.actorRole = "platform_ops";
  return staffId;
};

type Host = { ownerId: string; institutionSlug: string };

const seedHost = async (tx: Database): Promise<Host> => {
  const id = freshPart();
  const ownerId = await seedUser(tx, "owner", "recruiter");
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `move-inst-${id}`,
      institutionType: "company",
      displayName: `Penyelenggara ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: schema.institutions.id, slug: schema.institutions.slug });
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  return { ownerId, institutionSlug: institution!.slug };
};

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${futureDate(days)}T${time}:00+07:00`);

const createHostedDraft = async (tx: Database, host: Host): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title: `Olimpiade Uji Pindah ${freshPart()}`,
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay"],
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 3,
      registrationStartAt: new Date(Date.now() - DAY_MS),
      registrationEndAt: wibInstantOf(15, "10:00"),
      eventStartAt: wibInstantOf(20, "10:00"),
      eventEndAt: wibInstantOf(25, "10:00"),
      resultAnnouncementAt: wibInstantOf(27, "10:00"),
      allowCancellation: true,
      cancellationCutoffDays: 1,
      minimumParticipantEntries: null,
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

const dateLastChange = async (tx: Database, competitionId: string): Promise<void> => {
  await tx
    .update(schema.competitions)
    .set({ updatedAt: PLANTED_UPDATED_AT })
    .where(eq(schema.competitions.id, competitionId));
};

const plantUnmoved = async (
  tx: Database,
  competitionId: string,
  values: UnmovedRepostValues,
  amounts: readonly UnmovedCabangAmounts[] = [],
): Promise<void> => {
  await plantUnmovedRepost(tx, competitionId, values, amounts);
  await dateLastChange(tx, competitionId);
};

// ── Reads ────────────────────────────────────────────────────────────────────────────────────

const rowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

const cabangRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));

const prizeRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select({
      categoryId: schema.competitionPrizes.categoryId,
      sortOrder: schema.competitionPrizes.sortOrder,
      title: schema.competitionPrizes.title,
      description: schema.competitionPrizes.description,
      cashAmount: schema.competitionPrizes.cashAmount,
    })
    .from(schema.competitionPrizes)
    .innerJoin(
      schema.competitionCategories,
      eq(schema.competitionCategories.id, schema.competitionPrizes.categoryId),
    )
    .where(eq(schema.competitionPrizes.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position), asc(schema.competitionPrizes.sortOrder));

const storedOf = async (tx: Database, competitionId: string) => ({
  row: await rowOf(tx, competitionId),
  cabang: await cabangRowsOf(tx, competitionId),
});

const viewedOf = async (tx: Database, competitionId: string) =>
  viewRepostCabang(await rowOf(tx, competitionId), await loadRepostCategories(tx, competitionId));

const unmovedIdsOf = async (tx: Database): Promise<string[]> =>
  (await loadUnmovedReposts(tx)).map((repost) => repost.id);

const countsOfNow = async (tx: Database) => unmovedCountsOf(await loadUnmovedReposts(tx));

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/test", {
    method,
    headers: {
      "content-type": "application/json",
      ...(routeState.actorUserId === null ? {} : { "x-expected-user-id": routeState.actorUserId }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

type Body = Record<string, unknown>;

// ── Request bodies ───────────────────────────────────────────────────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const freshSignUpUrl = (): string => `https://lomba.example/daftar/${freshPart()}`;

const freshGuidebookUrl = (): string => `https://lomba.example/panduan/${freshPart()}`;

const keyOfUrl = (url: string): string => url.replace("https://", "");

const newShapeCabang = (overrides: Body = {}): Body => ({
  title: "Cabang Poster",
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["design"],
  registrationUrl: freshSignUpUrl(),
  ...overrides,
});

const lombaFields = (categories: Body[]): Body => ({
  title: `Lomba Desain Poster ${freshPart()}`,
  organizerDisplayName: "Himpunan Contoh",
  categories,
});

const createDraft = async (body: Body): Promise<string> => {
  const created = await createRoute(jsonRequest("POST", body));
  expect(created.status).toBe(201);
  const { repost } = (await created.json()) as { repost: { id: string } };
  return repost.id;
};

const createPublished = async (body: Body): Promise<string> => {
  const competitionId = await createDraft(body);
  const published = await publishRoute(jsonRequest("POST"), paramsOf(competitionId));
  expect(published.status).toBe(200);
  return competitionId;
};

const wibMidnight = (date: string): Date => new Date(`${date}T00:00:00+07:00`);
const wibLastMinute = (date: string): Date => new Date(`${date}T23:59:00+07:00`);

// Published, with three cabang: one with a description of its own, one with a blank description
// and both prize amounts, one with no description.
const plantTheOldOne = async (tx: Database) => {
  const competitionId = await createPublished(
    lombaFields([
      newShapeCabang({ description: OWN_DESCRIPTION }),
      newShapeCabang({ title: "Cabang Debat" }),
      newShapeCabang({ title: "Cabang Esai" }),
    ]),
  );
  const [, second] = await cabangRowsOf(tx, competitionId);
  await tx
    .update(schema.competitionCategories)
    .set({ description: "  " })
    .where(eq(schema.competitionCategories.id, second!.id));

  const values = {
    registrationUrl: freshSignUpUrl(),
    guidebookUrl: freshGuidebookUrl(),
    registrationStartDate: futureDate(1),
    eventStartDate: futureDate(30),
    eventEndDate: futureDate(31),
    awardingDate: futureDate(40),
    location: "offline" as const,
    locationCity: "Bandung",
    description: GENERAL_DESCRIPTION,
  };
  await plantUnmoved(tx, competitionId, values, [
    { prizeFirstAmount: null, prizeTotalAmount: null },
    { prizeFirstAmount: 1_000_000, prizeTotalAmount: 3_000_000 },
    { prizeFirstAmount: null, prizeTotalAmount: null },
  ]);
  return { competitionId, values };
};

const plantUnmovedDraft = async (
  tx: Database,
  values: UnmovedRepostValues,
  categories: Body[] = [newShapeCabang()],
): Promise<string> => {
  const competitionId = await createDraft(lombaFields(categories));
  await plantUnmoved(tx, competitionId, values);
  return competitionId;
};

describe.skipIf(skipWithoutDatabase)(
  "the move of the values of a repost to its cabang, real database",
  () => {
    it("moves every value of the row to each cabang and shows what it showed before", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const { competitionId, values } = await plantTheOldOne(tx);
        const viewedBefore = await viewedOf(tx, competitionId);

        expect(await moveRepostCabangFields(tx, competitionId)).toBe("moved");

        const cabang = await cabangRowsOf(tx, competitionId);
        expect(cabang).toHaveLength(3);
        for (const entry of cabang) {
          expect(entry).toMatchObject({
            registrationUrl: values.registrationUrl,
            registrationUrlKey: keyOfUrl(values.registrationUrl),
            guidebookUrl: values.guidebookUrl,
            registrationStartAt: wibMidnight(values.registrationStartDate),
            eventStartAt: wibMidnight(values.eventStartDate),
            eventEndAt: wibLastMinute(values.eventEndDate),
            resultAnnouncementAt: wibMidnight(values.awardingDate),
            location: "offline",
            locationCity: "Bandung",
            prizeTotalAmount: null,
            prizeFirstAmount: null,
          });
        }
        expect(cabang.map((entry) => entry.description)).toEqual([
          OWN_DESCRIPTION,
          GENERAL_DESCRIPTION,
          GENERAL_DESCRIPTION,
        ]);
        expect(await prizeRowsOf(tx, competitionId)).toEqual(
          [
            { title: "Juara 1", description: formatRupiah(1_000_000, "IDR") },
            { title: "Total hadiah", description: formatRupiah(3_000_000, "IDR") },
          ].map((prize, sortOrder) => ({
            categoryId: cabang[1]!.id,
            sortOrder,
            ...prize,
            cashAmount: null,
          })),
        );
        const stored = await loadRepostCategories(tx, competitionId);
        expect(stored.map(requestCabangOf)).toEqual(viewedBefore.map(requestCabangOf));
        await tx.execute(sql`set constraints all immediate`);
      });
    });

    it("keeps the row as it was, apart from the marker and what repeats the first cabang", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const { competitionId, values } = await plantTheOldOne(tx);
        const before = await rowOf(tx, competitionId);

        await moveRepostCabangFields(tx, competitionId);

        const after = await rowOf(tx, competitionId);
        expect(after.cabangFieldsMovedAt).toBeInstanceOf(Date);
        expect(after).toEqual({
          ...before,
          cabangFieldsMovedAt: after.cabangFieldsMovedAt,
          registrationUrlKey: null,
          awardingAt: null,
          resultAnnouncementAt: wibMidnight(values.awardingDate),
        });
        expect(after.updatedAt).toEqual(PLANTED_UPDATED_AT);
        expect(after.description).toBe(GENERAL_DESCRIPTION);
      });
    });

    it("moves a repost in every state", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const registrationUrl = freshSignUpUrl();
        const unmovedDraft = () => plantUnmovedDraft(tx, { registrationUrl });
        const unmovedPublished = async (): Promise<string> => {
          const competitionId = await createPublished(lombaFields([newShapeCabang()]));
          await plantUnmoved(tx, competitionId, { registrationUrl: freshSignUpUrl() });
          return competitionId;
        };

        const draftId = await unmovedDraft();
        const publishedId = await unmovedPublished();
        const archivedId = await unmovedPublished();
        await tx
          .update(schema.competitions)
          .set({ status: "archived" })
          .where(eq(schema.competitions.id, archivedId));
        const deletedId = await unmovedDraft();
        const deleted = await deleteRoute(jsonRequest("DELETE"), paramsOf(deletedId));
        expect(deleted.status).toBe(200);
        const takenDownId = await unmovedPublished();
        const takenDown = await moderationTakedownRoute(
          jsonRequest("POST", { note: "Diturunkan staf.", releaseLinks: false }),
          paramsOf(takenDownId),
        );
        expect(takenDown.status).toBe(200);
        expect((await rowOf(tx, deletedId)).deletedAt).toBeInstanceOf(Date);
        expect((await rowOf(tx, takenDownId)).takenDownAt).toBeInstanceOf(Date);

        for (const competitionId of [draftId, publishedId, archivedId, deletedId, takenDownId]) {
          const link = (await rowOf(tx, competitionId)).registrationUrl;
          expect(link).not.toBeNull();
          expect(await moveRepostCabangFields(tx, competitionId)).toBe("moved");
          const cabang = await cabangRowsOf(tx, competitionId);
          expect(cabang.map((entry) => entry.registrationUrl)).toEqual([link]);
        }
      });
    });

    it("gives a draft without a cabang one cabang when its row holds a value", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const guidebookUrl = freshGuidebookUrl();
        const withValueId = await plantUnmovedDraft(tx, { guidebookUrl }, []);
        const bareId = await plantUnmovedDraft(tx, {}, []);

        expect(await moveRepostCabangFields(tx, withValueId)).toBe("moved");
        expect(await moveRepostCabangFields(tx, bareId)).toBe("moved");

        const cabang = await cabangRowsOf(tx, withValueId);
        expect(cabang).toHaveLength(1);
        expect(cabang[0]).toMatchObject({ title: "", guidebookUrl });
        expect((await rowOf(tx, withValueId)).guidebookUrl).toBe(guidebookUrl);
        expect(await cabangRowsOf(tx, bareId)).toEqual([]);
        expect((await rowOf(tx, bareId)).cabangFieldsMovedAt).toBeInstanceOf(Date);
      });
    });

    it("touches no hosted lomba", async () => {
      await inRollback(async (tx) => {
        const competitionId = await createHostedDraft(tx, await seedHost(tx));
        await dateLastChange(tx, competitionId);
        const before = await storedOf(tx, competitionId);

        const listed = (await unmovedIdsOf(tx)).includes(competitionId);
        const outcome = await moveRepostCabangFields(tx, competitionId).catch(
          (error: unknown) => error,
        );

        expect({ listed, outcome }).toEqual({ listed: false, outcome: "skipped" });
        expect(await storedOf(tx, competitionId)).toEqual(before);
      });
    });

    it("leaves a repost alone that is moved", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createDraft(lombaFields([newShapeCabang()]));
        await dateLastChange(tx, competitionId);
        const before = await storedOf(tx, competitionId);

        const outcome = await moveRepostCabangFields(tx, competitionId);

        const after = await storedOf(tx, competitionId);
        expect(after.cabang.map((entry) => entry.id)).toEqual(
          before.cabang.map((entry) => entry.id),
        );
        expect(outcome).toBe("skipped");
        expect(after).toEqual(before);
      });
    });

    it("moves two reposts that share a sign-up link", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const registrationUrl = freshSignUpUrl();
        const firstId = await plantUnmovedDraft(tx, { registrationUrl });
        const secondId = await plantUnmovedDraft(tx, { registrationUrl });

        for (const competitionId of [firstId, secondId]) {
          expect(await moveRepostCabangFields(tx, competitionId)).toBe("moved");
          const cabang = await cabangRowsOf(tx, competitionId);
          expect(cabang.map((entry) => entry.registrationUrlKey)).toEqual([
            keyOfUrl(registrationUrl),
          ]);
        }
      });
    });

    it("counts the cabang and the general texts that no cabang will show", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const before = await countsOfNow(tx);

        await plantTheOldOne(tx);
        await plantUnmovedDraft(tx, { description: GENERAL_DESCRIPTION }, [
          newShapeCabang({ description: OWN_DESCRIPTION }),
          newShapeCabang({ title: "Cabang Debat", description: OWN_DESCRIPTION }),
        ]);
        await plantUnmovedDraft(tx, {});
        await plantUnmovedDraft(tx, { description: GENERAL_DESCRIPTION }, []);
        await createDraft(lombaFields([newShapeCabang()]));

        const after = await countsOfNow(tx);
        expect({
          reposts: after.reposts - before.reposts,
          cabang: after.cabang - before.cabang,
          hiddenDescriptions: after.hiddenDescriptions - before.hiddenDescriptions,
        }).toEqual({ reposts: 4, cabang: 6, hiddenDescriptions: 1 });
      });
    });

    it("refuses counts that are not those of now, and moves nothing", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const { competitionId } = await plantTheOldOne(tx);
        const { reposts, cabang } = await countsOfNow(tx);
        const before = await storedOf(tx, competitionId);

        const refusals: unknown[] = [];
        for (const expected of [
          { reposts: reposts + 1, cabang },
          { reposts, cabang: cabang + 1 },
          { reposts: reposts - 1, cabang },
        ]) {
          refusals.push(await moveUnmovedReposts(tx, expected).catch((error: unknown) => error));
        }

        expect(await storedOf(tx, competitionId)).toEqual(before);
        for (const refusal of refusals) {
          expect(refusal).toBeInstanceOf(UnmovedCountsChangedError);
          expect((refusal as Error).message).toBe(
            `The counts changed: ${reposts} reposts and ${cabang} cabang now. Nothing was moved. Run the list again.`,
          );
        }
      });
    });

    it("one repost that fails leaves the others whole", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const ids: string[] = [];
        for (let index = 0; index < 3; index += 1) {
          ids.push(await plantUnmovedDraft(tx, { registrationUrl: freshSignUpUrl() }));
        }
        const [firstId, brokenId, lastId] = ids.sort();
        await tx
          .update(schema.competitions)
          .set({ registrationUrl: "bukan tautan", registrationUrlKey: `bukan-${freshPart()}` })
          .where(eq(schema.competitions.id, brokenId!));
        const brokenBefore = await storedOf(tx, brokenId!);

        const report = await moveUnmovedReposts(tx, await countsOfNow(tx));

        expect(report.failed.filter((failure) => ids.includes(failure.id))).toEqual([
          { id: brokenId, code: "23514" },
        ]);
        for (const competitionId of [firstId!, lastId!]) {
          expect((await rowOf(tx, competitionId)).cabangFieldsMovedAt).toBeInstanceOf(Date);
        }
        expect((await rowOf(tx, brokenId!)).cabangFieldsMovedAt).toBeNull();
        expect(await storedOf(tx, brokenId!)).toEqual(brokenBefore);
      });
    });

    it("a second run finds nothing", async () => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const { competitionId } = await plantTheOldOne(tx);
        const countsOfThen = await countsOfNow(tx);
        await moveUnmovedReposts(tx, countsOfThen);
        const moved = await storedOf(tx, competitionId);

        expect(await unmovedIdsOf(tx)).not.toContain(competitionId);
        await expect(moveUnmovedReposts(tx, countsOfThen)).rejects.toBeInstanceOf(
          UnmovedCountsChangedError,
        );
        await moveUnmovedReposts(tx, await countsOfNow(tx));

        const after = await storedOf(tx, competitionId);
        expect(after.cabang.map((entry) => entry.id)).toEqual(
          moved.cabang.map((entry) => entry.id),
        );
        expect(after.row.cabangFieldsMovedAt).toEqual(moved.row.cabangFieldsMovedAt);
      });
    });
  },
);
