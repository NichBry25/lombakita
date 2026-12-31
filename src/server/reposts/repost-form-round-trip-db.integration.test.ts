// @vitest-environment node

// A saved repost read into the values of the repost form and sent back through the real route
// handlers, against real rows. Every test runs in a transaction that is rolled back. A row is
// planted directly where no route of this file writes it: an account and a guidebook file.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm, plantUnmovedRepost } from "@/server/testing/repost-cabang-seed";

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
import { PATCH as patchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as moderationTakedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/moderation-takedown/route";
import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import { PATCH as manualPatchRoute } from "@/app/api/v1/reposts/[competitionId]/route";
import { toRepostFormValues } from "@/components/reposts/repost-edit-form-values";
import {
  toRepostRequestBody,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { formatRupiah } from "@/lib/finance/payment-display";
import { getManualRepostDetail } from "@/server/reposts/repost-manual-service";
import { getStaffRepostDetail } from "@/server/reposts/repost-staff-service";

const DAY_MS = 24 * 60 * 60 * 1000;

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

const actAs = (userId: string, role: AppRole): void => {
  routeState.actorUserId = userId;
  routeState.actorRole = role;
};

const stageStaff = async (tx: Database): Promise<void> => {
  const staffId = await seedUser(tx, "ops_form", "platform_ops");
  actAs(staffId, "platform_ops");
};

const plantGuidebookFile = async (tx: Database, competitionId: string): Promise<string> => {
  const [row] = await tx
    .insert(schema.repostGuidebookFiles)
    .values({
      competitionId,
      r2Key: `repost-guidebooks/${competitionId}/${freshPart()}.pdf`,
      fileName: "panduan.pdf",
      contentType: "application/pdf",
      byteSize: 1000,
    })
    .returning({ id: schema.repostGuidebookFiles.id });
  if (!row) throw new Error("No file row");
  return row.id;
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

const fileRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.repostGuidebookFiles)
    .where(eq(schema.repostGuidebookFiles.competitionId, competitionId));

const namedFileIdsOf = async (tx: Database, competitionId: string): Promise<(string | null)[]> => {
  const rows = await tx
    .select({ fileId: schema.competitionCategories.guidebookFileId })
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));
  return rows.map((row) => row.fileId);
};

const openedValues = async (tx: Database, competitionId: string): Promise<RepostFormValues> =>
  toRepostFormValues(await getStaffRepostDetail(competitionId, tx));

// The key of a cabang card and of a guidebook row is new at every opening.
const withoutCardKeys = (values: RepostFormValues): RepostFormValues => ({
  ...values,
  categories: values.categories.map((cabang) => ({ ...cabang, key: "" })),
  guidebooks: values.guidebooks.map((guidebook) => ({ ...guidebook, key: "" })),
  stages: values.stages.map((stage) => ({ ...stage, key: "" })),
});

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

type ReplyBody = { repost: { id: string } };

type Reply = { status: number; body: ReplyBody };

const reply = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as ReplyBody,
});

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

const patchRepost = async (competitionId: string, body: Body): Promise<Reply> =>
  reply(await patchRoute(jsonRequest("PATCH", body), paramsOf(competitionId)));

const publishRepost = async (competitionId: string): Promise<Reply> =>
  reply(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));

const takeDownAsStaff = async (competitionId: string): Promise<Reply> =>
  reply(
    await moderationTakedownRoute(
      jsonRequest("POST", { note: "Diturunkan staf.", releaseLinks: false }),
      paramsOf(competitionId),
    ),
  );

// ── Request bodies ───────────────────────────────────────────────────────────────────────────

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const freshSignUpUrl = (): string => `https://lomba.example/daftar/${freshPart()}`;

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

const lombaFields = (categories: Body[], overrides: Body = {}): Body => ({
  title: `Lomba Desain Poster ${freshPart()}`,
  organizerDisplayName: "Himpunan Contoh",
  categories,
  ...overrides,
});

const createDraft = async (body: Body): Promise<string> => {
  const created = await reply(await createRoute(jsonRequest("POST", body)));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

// A moved draft of two cabang whose guidebook list names one file.
const createDraftWithFile = async (
  tx: Database,
): Promise<{ competitionId: string; fileId: string }> => {
  const cabang = [newShapeCabang(), newShapeCabang({ title: "Cabang Debat" })];
  const competitionId = await createDraft(lombaFields(cabang));
  const fileId = await plantGuidebookFile(tx, competitionId);
  const named = await patchRepost(competitionId, {
    categories: cabang,
    guidebooks: [{ name: "Panduan", fileId }],
  });
  expect(named.status).toBe(200);
  return { competitionId, fileId };
};

describe.skipIf(skipWithoutDatabase)("a repost through the form and back, real database", () => {
  it("an old listing opens with its values on each cabang and keeps them through a save", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const lombaValues = {
        registrationUrl: freshSignUpUrl(),
        guidebookUrl: `https://lomba.example/panduan/${freshPart()}`,
        registrationStartDate: futureDate(1),
        eventStartDate: futureDate(30),
        eventEndDate: futureDate(31),
        location: "offline" as const,
        locationCity: "Bandung",
      };
      const awardingDate = futureDate(45);
      const competitionId = await createDraft(
        lombaFields([
          newShapeCabang({ description: "Deskripsi cabang poster." }),
          newShapeCabang({ title: "Cabang Debat" }),
        ]),
      );
      expect((await publishRepost(competitionId)).status).toBe(200);
      await plantUnmovedRepost(
        tx,
        competitionId,
        { ...lombaValues, awardingDate, description: "Deskripsi umum lomba." },
        [
          { prizeFirstAmount: null, prizeTotalAmount: null },
          { prizeFirstAmount: 1_000_000, prizeTotalAmount: 3_000_000 },
        ],
      );
      expect((await rowOf(tx, competitionId)).cabangFieldsMovedAt).toBeNull();

      const opened = await openedValues(tx, competitionId);

      const { guidebookUrl, ...valuesOfEachCabang } = lombaValues;
      // The event dates both cabang share open as one stage of the lomba.
      const expected = {
        ...valuesOfEachCabang,
        eventStartDate: "",
        eventEndDate: "",
        resultAnnouncementDate: awardingDate,
      };
      expect(opened.stages).toMatchObject([
        {
          title: "Pelaksanaan",
          startDate: lombaValues.eventStartDate,
          endDate: lombaValues.eventEndDate,
        },
      ]);
      expect(opened.guidebooks.map(({ url }) => url)).toEqual([guidebookUrl]);
      expect(opened.categories).toHaveLength(2);
      expect(opened.categories[0]).toMatchObject(expected);
      expect(opened.categories[1]).toMatchObject(expected);
      expect(opened.categories[0]?.description).toBe("Deskripsi cabang poster.");
      expect(opened.categories[1]?.description).toBe("Deskripsi umum lomba.");
      expect(opened.categories[1]?.prizes).toEqual([
        { title: "Juara 1", description: formatRupiah(1_000_000, "IDR") },
        { title: "Total hadiah", description: formatRupiah(3_000_000, "IDR") },
      ]);

      const saved = await patchRepost(competitionId, toRepostRequestBody(opened));

      expect(saved.status).toBe(200);
      expect((await rowOf(tx, competitionId)).cabangFieldsMovedAt).toBeInstanceOf(Date);
      const reopened = await openedValues(tx, competitionId);
      expect(withoutCardKeys(reopened)).toEqual(withoutCardKeys(opened));
    });
  });

  it("event dates that differ stay with each cabang through a save", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const posterDates = { eventStartDate: futureDate(30), eventEndDate: futureDate(31) };
      const debateDates = { eventStartDate: futureDate(40), eventEndDate: null };
      const competitionId = await createDraft(
        lombaFields([
          newShapeCabang(posterDates),
          newShapeCabang({ title: "Cabang Debat", ...debateDates }),
        ]),
      );
      const opened = await openedValues(tx, competitionId);

      const saved = await patchRepost(competitionId, toRepostRequestBody(opened));

      expect(saved.status).toBe(200);
      const reopened = await openedValues(tx, competitionId);
      expect(reopened.stages).toEqual([]);
      expect(reopened.categories).toMatchObject([
        posterDates,
        { ...debateDates, eventEndDate: "" },
      ]);
      expect(withoutCardKeys(reopened)).toEqual(withoutCardKeys(opened));
    });
  });

  it("shared event dates, a named last price and a place with no format are kept", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const eventDates = { eventStartDate: futureDate(30), eventEndDate: futureDate(31) };
      const lastDay = futureDate(10);
      const competitionId = await createDraft(
        lombaFields([
          newShapeCabang({
            ...eventDates,
            feeState: "stated",
            feeBasis: "per_person",
            feeWaves: [{ name: "Early Bird", amount: 50_000, endsOn: lastDay }],
            location: null,
            locationCity: "Gedung Serbaguna, Jalan Contoh 1, Bandung",
          }),
        ]),
      );
      const opened = await openedValues(tx, competitionId);

      const saved = await patchRepost(competitionId, toRepostRequestBody(opened));

      expect(saved.status).toBe(200);
      const reopened = await openedValues(tx, competitionId);
      expect(reopened.stages).toMatchObject([
        {
          title: "Pelaksanaan",
          startDate: eventDates.eventStartDate,
          endDate: eventDates.eventEndDate,
        },
      ]);
      expect(reopened.categories[0]).toMatchObject({
        eventStartDate: "",
        eventEndDate: "",
        feeWaves: [{ name: "Early Bird", amount: "50000", endsOn: lastDay }],
        location: "",
        locationCity: "Gedung Serbaguna, Jalan Contoh 1, Bandung",
      });
      expect(withoutCardKeys(reopened)).toEqual(withoutCardKeys(opened));
    });
  });

  it("a website a person typed opens as typed and stays so through a save", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft(
        lombaFields([newShapeCabang()], {
          organizerWebsiteUrl: "https://himpunan.example",
          organizerWebsiteTyped: true,
        }),
      );
      const opened = await openedValues(tx, competitionId);
      expect(opened.organizerWebsiteTyped).toBe(true);

      const body = toRepostRequestBody(opened);
      const saved = await patchRepost(competitionId, body);

      expect(body).not.toHaveProperty("organizerWebsiteTyped");
      expect(saved.status).toBe(200);
      expect((await openedValues(tx, competitionId)).organizerWebsiteTyped).toBe(true);
    });
  });

  it("a guidebook file stays through a save that changes the Judul", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId, fileId } = await createDraftWithFile(tx);
      expect((await publishRepost(competitionId)).status).toBe(200);
      const [stored] = await fileRowsOf(tx, competitionId);

      const opened = await openedValues(tx, competitionId);

      expect(opened.guidebooks.map(({ file }) => file)).toEqual([
        {
          id: fileId,
          fileName: "panduan.pdf",
          uploadedAt: stored?.uploadedAt.toISOString(),
          openPath: `/api/v1/competitions/${competitionId}/guidebook/${fileId}`,
        },
      ]);

      const saved = await patchRepost(
        competitionId,
        toRepostRequestBody({ ...opened, title: `Lomba Poster Baru ${freshPart()}` }),
      );

      expect(saved.status).toBe(200);
      expect((await fileRowsOf(tx, competitionId)).map((row) => row.id)).toEqual([fileId]);
      const reopened = await openedValues(tx, competitionId);
      expect(reopened.guidebooks.map(({ file }) => file?.id)).toEqual([fileId]);
      expect(await namedFileIdsOf(tx, competitionId)).toEqual([null, null]);
    });
  });

  it("a file of a draft or of a listing taken down has no address to open", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const draft = await createDraftWithFile(tx);
      const takenDown = await createDraftWithFile(tx);
      expect((await publishRepost(takenDown.competitionId)).status).toBe(200);
      expect((await takeDownAsStaff(takenDown.competitionId)).status).toBe(200);

      const openedDraft = await openedValues(tx, draft.competitionId);
      const openedTakenDown = await openedValues(tx, takenDown.competitionId);

      expect(openedDraft.guidebooks[0]?.file).toMatchObject({
        id: draft.fileId,
        openPath: null,
      });
      expect(openedTakenDown.guidebooks[0]?.file).toMatchObject({
        id: takenDown.fileId,
        openPath: null,
      });
    });
  });

  it("a cabang that names an unknown file does not open", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId, fileId } = await createDraftWithFile(tx);
      const detail = await getStaffRepostDetail(competitionId, tx);

      expect(() => toRepostFormValues({ ...detail, guidebookFiles: [] })).toThrow(fileId);
    });
  });

  it("the poster's page reads the same files", async () => {
    await inRollback(async (tx) => {
      const posterId = await seedUser(tx, "pengunggah", "candidate");
      actAs(posterId, "candidate");
      const cabang = newShapeCabang();
      const created = await reply(
        await manualCreateRoute(jsonRequest("POST", lombaFields([cabang]))),
      );
      expect(created.status).toBe(201);
      const competitionId = created.body.repost.id;
      const fileId = await plantGuidebookFile(tx, competitionId);
      const named = await reply(
        await manualPatchRoute(
          jsonRequest("PATCH", {
            categories: [cabang],
            guidebooks: [{ name: "Panduan", fileId }],
          }),
          paramsOf(competitionId),
        ),
      );
      expect(named.status).toBe(200);
      const [stored] = await fileRowsOf(tx, competitionId);

      const poster = { userId: posterId, role: "candidate" };
      const detail = await getManualRepostDetail(poster, competitionId, tx);

      expect(detail.guidebookFiles).toStrictEqual([
        { id: fileId, fileName: "panduan.pdf", uploadedAt: stored?.uploadedAt },
      ]);
    });
  });
});
