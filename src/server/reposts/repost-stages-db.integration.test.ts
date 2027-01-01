// @vitest-environment node

// The dated stages of a repost through the real route handlers, against real rows. The session and
// the connection are staged per request, and the role gate is the real assertSessionRole. Every test
// runs in a transaction that is rolled back. Every repost is built through the staff routes or the
// manual routes. A row is written directly only for the accounts.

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
import { requestCabangOf } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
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

vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async () => null,
  deleteObject: async () => undefined,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  getCurrentSession: async () => null,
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

vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
}));

import { POST as manualCreateRoute } from "@/app/api/v1/reposts/route";
import { PATCH as manualPatchRoute } from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as manualPublishRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as staffCreateRoute } from "@/app/api/platform-ops/reposts/route";
import { PATCH as staffPatchRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffPublishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as requestTakedownRoute } from "@/app/api/v1/reposts/[competitionId]/takedown-requests/route";
import { POST as decideRoute } from "@/app/api/platform-ops/reposts/takedown-requests/[requestId]/route";
import { toRepostFormValues } from "@/components/reposts/repost-edit-form-values";
import { toRepostRequestBody } from "@/components/reposts/repost-form-values";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import { loadRepostCategories } from "@/server/reposts/repost-category-store";
import { getManualRepostDetail } from "@/server/reposts/repost-manual-service";
import { getStaffRepostDetail } from "@/server/reposts/repost-staff-service";
import { loadRepostStages } from "@/server/reposts/repost-stages";

const DAY_MS = 24 * 60 * 60 * 1000;
const STAGE_CONTACT_MESSAGE = "Nama jadwal tidak boleh memuat tautan atau nomor telepon.";
const INVALID_CORRECTION_MESSAGE = "Koreksi tidak valid.";
const OUTDATED_PAGE_MESSAGE = "Halaman ini sudah berubah. Muat ulang halaman lalu coba lagi.";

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
});

const freshPart = (): string => randomUUID().slice(0, 8);

// Planted directly: an account seed.
const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      name: `Nama ${label} ${suffix}`,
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

const seedStaff = async (tx: Database): Promise<string> => {
  const staffId = await seedUser(tx, "staf", "platform_ops");
  actAs(staffId, "platform_ops");
  return staffId;
};

const seedPoster = async (tx: Database): Promise<string> => {
  const posterId = await seedUser(tx, "pengunggah", "candidate");
  actAs(posterId, "candidate");
  return posterId;
};

const roundRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionRounds)
    .where(eq(schema.competitionRounds.competitionId, competitionId))
    .orderBy(asc(schema.competitionRounds.sortOrder));

const viewOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return viewRepostCabang(row, await loadRepostCategories(tx, competitionId));
};

type Body = Record<string, unknown>;

type ReplyBody = {
  id: string;
  repost: { id: string };
  error: { code: string; message: string; details: { fields: string[] } };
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
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

type RouteContext = { params: Promise<{ competitionId: string }> };
type Route = (request: Request, context: RouteContext) => Promise<Response>;
type Lane = { create: (request: Request) => Promise<Response>; patch: Route; publish: Route };

const staffLane: Lane = {
  create: staffCreateRoute,
  patch: staffPatchRoute,
  publish: staffPublishRoute,
};

const manualLane: Lane = {
  create: manualCreateRoute,
  patch: manualPatchRoute,
  publish: manualPublishRoute,
};

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const STAGES = [
  { title: "Final", startDate: futureDate(40), endDate: futureDate(42) },
  { title: "Technical meeting", startDate: futureDate(25), endDate: null },
];

/** A stage as a correction names it: its position and the values it was read with. */
const seenStage = (
  position: number,
  stage: { title: string; startDate: string; endDate: string | null },
): Body => ({
  position,
  storedTitle: stage.title,
  storedStartDate: stage.startDate,
  storedEndDate: stage.endDate,
});

const cabangFields = (): Body => ({
  title: "Cabang Satu",
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "stated",
  feeWaves: [
    { name: "Pelajar", amount: 25_000, endsOn: null },
    { name: null, amount: 50_000, endsOn: null },
  ],
  topics: ["design"],
  location: "offline",
  locationCity: "Bandung",
  registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
  guidebookFileId: null,
});

const lombaFields = (overrides: Body = {}): Body => ({
  title: `Lomba Uji Jadwal ${freshPart()}`,
  organizerDisplayName: "Himpunan Uji",
  organizerWebsiteUrl: "https://himpunan.example",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  contacts: [
    { name: "Sari Panitia", phone: "081234567890", roleLabel: "Humas" },
    { name: "Budi Panitia", phone: "081298765432", roleLabel: "Ketua" },
  ],
  categories: [cabangFields()],
  stages: STAGES,
  ...overrides,
});

const createDraft = async (lane: Lane, fields: Body): Promise<string> => {
  const created = await reply(await lane.create(jsonRequest("POST", fields)));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const createPublished = async (lane: Lane, fields: Body): Promise<string> => {
  const competitionId = await createDraft(lane, fields);
  const published = await reply(await lane.publish(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
  return competitionId;
};

const patch = async (lane: Lane, competitionId: string, body: Body): Promise<Reply> =>
  reply(await lane.patch(jsonRequest("PATCH", body), paramsOf(competitionId)));

// Saves the one cabang as it is stored, with the changes given here.
const saveCabang = async (
  tx: Database,
  lane: Lane,
  competitionId: string,
  changes: Body,
): Promise<Reply> => {
  const [stored] = await viewOf(tx, competitionId);
  if (!stored) throw new Error("No cabang");
  // The page sends the guidebooks in the list of the repost and none on a cabang.
  const sent = { ...requestCabangOf(stored), guidebookUrl: null, guidebookFileId: null };
  const stages = await loadRepostStages(tx, competitionId);
  return patch(lane, competitionId, { categories: [{ ...sent, ...changes }], stages });
};

type ContactRequest = { competitionId: string; requestId: string };

// Asks for the first contact to be removed and leaves the session on a staff member.
const requestContactRemoval = async (
  tx: Database,
  competitionId: string,
): Promise<ContactRequest> => {
  const [contact] = await tx
    .select()
    .from(schema.competitionContacts)
    .where(eq(schema.competitionContacts.competitionId, competitionId))
    .orderBy(asc(schema.competitionContacts.sortOrder));
  if (!contact) throw new Error("No contact row");
  const stored = await reply(
    await requestTakedownRoute(
      jsonRequest(
        "POST",
        {
          requesterEmail: "sari@example.com",
          reason: "Nomor saya tidak boleh tampil.",
          scope: "own_contact_only",
          contactId: contact.id,
        },
        { "x-forwarded-for": "198.51.100.9" },
      ),
      paramsOf(competitionId),
    ),
  );
  expect(stored.status).toBe(201);
  await seedStaff(tx);
  return { competitionId, requestId: stored.body.id };
};

const removeContact = async (requestId: string, corrections: Body = {}): Promise<Reply> =>
  reply(
    await decideRoute(jsonRequest("POST", { action: "remove_contact", ...corrections }), {
      params: Promise.resolve({ requestId }),
    }),
  );

const refusalOf = ({ status, body }: Reply) => ({
  status,
  message: body.error?.message,
  fields: body.error?.details.fields,
});

describe.skipIf(skipWithoutDatabase)("the dated stages of a repost, real database", () => {
  it("a save stores the stages in the order of the list", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);

      const competitionId = await createDraft(staffLane, lombaFields());

      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
      const [final, meeting] = await roundRowsOf(tx, competitionId);
      expect(final).toMatchObject({
        sortOrder: 0,
        title: "Final",
        startsAt: new Date(`${STAGES[0]!.startDate}T00:00:00+07:00`),
        endsAt: new Date(`${STAGES[0]!.endDate}T23:59:00+07:00`),
        description: null,
        platformLabel: null,
      });
      expect(meeting).toMatchObject({ sortOrder: 1, title: "Technical meeting", endsAt: null });
    });
  });

  it("a save without the list keeps the stages and an empty list removes them", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane, lombaFields());

      expect((await patch(staffLane, competitionId, { title: "Judul Baru" })).status).toBe(200);
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);

      expect((await patch(staffLane, competitionId, { stages: [] })).status).toBe(200);
      expect(await roundRowsOf(tx, competitionId)).toEqual([]);
    });
  });

  it("a stage title with a link or a phone number is refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane, lombaFields());

      const refused = await patch(staffLane, competitionId, {
        stages: [{ ...STAGES[0], title: "Hubungi 0812-3456-7890" }],
      });

      expect(refusalOf(refused)).toEqual({
        status: 400,
        message: STAGE_CONTACT_MESSAGE,
        fields: ["stages.0.title"],
      });
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  it("after a contact removal the poster cannot change the stages, the places or the price names", async () => {
    await inRollback(async (tx) => {
      const posterId = await seedPoster(tx);
      const competitionId = await createPublished(manualLane, lombaFields());
      const request = await requestContactRemoval(tx, competitionId);
      expect((await removeContact(request.requestId)).status).toBe(200);
      actAs(posterId, "candidate");

      const stages = await patch(manualLane, competitionId, { stages: [STAGES[0]] });
      const place = await saveCabang(tx, manualLane, competitionId, { locationCity: "Jakarta" });
      const names = await saveCabang(tx, manualLane, competitionId, {
        feeWaves: [
          { name: "Umum", amount: 25_000, endsOn: null },
          { name: null, amount: 50_000, endsOn: null },
        ],
      });
      const amounts = await saveCabang(tx, manualLane, competitionId, {
        feeWaves: [
          { name: "Pelajar", amount: 30_000, endsOn: null },
          { name: null, amount: 60_000, endsOn: null },
        ],
      });

      const refusals = [
        [stages, "stages"],
        [place, "categoryPlaces"],
        [names, "categoryFeeWaveNames"],
      ] as const;
      for (const [refused, lockedName] of refusals) {
        expect(refused.status, lockedName).toBe(409);
        expect(refused.body.error.code, lockedName).toBe("repost_field_locked");
        expect(refused.body.error.details.fields).toEqual([lockedName]);
      }
      expect(amounts.status).toBe(200);
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  const eventDates = { eventStartDate: futureDate(60), eventEndDate: futureDate(61) };
  const eventRow = {
    title: "Pelaksanaan",
    startDate: eventDates.eventStartDate,
    endDate: eventDates.eventEndDate,
  };

  // A published repost of a poster whose first cabang holds event dates, after a contact removal,
  // with the session back on the poster.
  const createLockedWithEventDates = async (tx: Database, otherCabang: Body[] = []) => {
    const posterId = await seedPoster(tx);
    const categories = [{ ...cabangFields(), ...eventDates }, ...otherCabang];
    const fields = lombaFields({ categories });
    const competitionId = await createPublished(manualLane, fields);
    const request = await requestContactRemoval(tx, competitionId);
    expect((await removeContact(request.requestId)).status).toBe(200);
    actAs(posterId, "candidate");
    const openedByTheForm = async () => {
      const poster = { userId: posterId, role: "candidate" };
      return toRepostFormValues(await getManualRepostDetail(poster, competitionId, tx));
    };
    return { competitionId, openedByTheForm };
  };

  it("after a contact removal the form can still save the event dates as their stage", async () => {
    await inRollback(async (tx) => {
      const { competitionId, openedByTheForm } = await createLockedWithEventDates(tx);
      const opened = await openedByTheForm();

      const saved = await patch(manualLane, competitionId, toRepostRequestBody(opened));

      expect(saved.status).toBe(200);
      expect(await loadRepostStages(tx, competitionId)).toEqual([...STAGES, eventRow]);
      const [cabang] = await viewOf(tx, competitionId);
      expect(cabang).toMatchObject({ eventStartDate: null, eventEndDate: null });
    });
  });

  it("after a contact removal a save that adds Pelaksanaan and keeps the event dates is refused", async () => {
    await inRollback(async (tx) => {
      const { competitionId, openedByTheForm } = await createLockedWithEventDates(tx);
      const body = toRepostRequestBody(await openedByTheForm());
      const categories = (body.categories as Body[]).map((cabang) => ({
        ...cabang,
        ...eventDates,
      }));

      const sent = { ...body, categories, stages: [...STAGES, eventRow] };
      const refused = await patch(manualLane, competitionId, sent);

      expect(refused.status).toBe(409);
      expect(refused.body.error.details.fields).toContain("stages");
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  it("after a contact removal the event dates do not become a stage while a cabang holds none", async () => {
    await inRollback(async (tx) => {
      const second = { ...cabangFields(), title: "Cabang Dua" };
      const { competitionId, openedByTheForm } = await createLockedWithEventDates(tx, [second]);
      const body = toRepostRequestBody(await openedByTheForm());
      const categories = (body.categories as Body[]).map((cabang) => ({
        ...cabang,
        eventStartDate: null,
        eventEndDate: null,
      }));

      const sent = { ...body, categories, stages: [...STAGES, eventRow] };
      const refused = await patch(manualLane, competitionId, sent);

      expect(refused.status).toBe(409);
      expect(refused.body.error.details.fields).toContain("stages");
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  it("after a contact removal the days of the stages may move with the event dates", async () => {
    await inRollback(async (tx) => {
      const { competitionId, openedByTheForm } = await createLockedWithEventDates(tx);
      const body = toRepostRequestBody(await openedByTheForm());
      const [final, meeting] = STAGES;
      const moved = [
        { ...final!, startDate: futureDate(47), endDate: futureDate(49) },
        meeting!,
        { ...eventRow, startDate: futureDate(70), endDate: null },
      ];

      const saved = await patch(manualLane, competitionId, { ...body, stages: moved });

      expect(saved.status).toBe(200);
      expect(await loadRepostStages(tx, competitionId)).toEqual(moved);
    });
  });

  it("after a contact removal no other change of the stages passes as the event dates", async () => {
    await inRollback(async (tx) => {
      const { competitionId, openedByTheForm } = await createLockedWithEventDates(tx);
      const body = toRepostRequestBody(await openedByTheForm());
      const [final, meeting] = STAGES;
      const sentInstead = [
        [final!, meeting!, { ...eventRow, title: "Pendaftaran ulang" }],
        [final!, meeting!, eventRow, eventRow],
        [meeting!, final!, eventRow],
        [{ ...final!, title: "Grand final" }, meeting!, eventRow],
      ];

      for (const stages of sentInstead) {
        const refused = await patch(manualLane, competitionId, { ...body, stages });

        expect(refused.status, JSON.stringify(stages)).toBe(409);
        expect(refused.body.error.details.fields, JSON.stringify(stages)).toContain("stages");
      }
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  // A published repost of a poster after a contact removal, with the session back on the poster.
  const createLockedRepost = async (tx: Database): Promise<string> => {
    const posterId = await seedPoster(tx);
    const competitionId = await createPublished(manualLane, lombaFields());
    const request = await requestContactRemoval(tx, competitionId);
    expect((await removeContact(request.requestId)).status).toBe(200);
    actAs(posterId, "candidate");
    return competitionId;
  };

  it("after a contact removal the poster can move the days of a stage", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createLockedRepost(tx);
      const [final, meeting] = STAGES;
      const moved = [{ ...final!, startDate: futureDate(47), endDate: futureDate(49) }, meeting!];

      const saved = await patch(manualLane, competitionId, { stages: moved });

      expect(saved.status).toBe(200);
      expect(await loadRepostStages(tx, competitionId)).toEqual(moved);
    });
  });

  it("after a contact removal the poster cannot retitle or reorder the stages", async () => {
    await inRollback(async (tx) => {
      const competitionId = await createLockedRepost(tx);
      const [final, meeting] = STAGES;
      const changes = [
        [{ ...final!, title: "Grand final" }, meeting!],
        [meeting!, final!],
      ];

      for (const stages of changes) {
        const refused = await patch(manualLane, competitionId, { stages });

        expect(refused.status, JSON.stringify(stages)).toBe(409);
        expect(refused.body.error.details.fields).toEqual(["stages"]);
      }
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  // The body the edit page of staff sends for what it holds, beside the number of contact removals
  // it was opened after.
  const openedByStaffPage = async (tx: Database, competitionId: string, removals: number) => {
    const values = toRepostFormValues(await getStaffRepostDetail(competitionId, tx));
    return { ...toRepostRequestBody(values), finishedContactRemovals: removals };
  };

  const storedContactNames = async (tx: Database, competitionId: string): Promise<string[]> => {
    const rows = await tx
      .select({ name: schema.competitionContacts.name })
      .from(schema.competitionContacts)
      .where(eq(schema.competitionContacts.competitionId, competitionId))
      .orderBy(asc(schema.competitionContacts.sortOrder));
    return rows.map((row) => row.name);
  };

  it("a staff page opened before a contact removal cannot put the removed rows back", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane, lombaFields());
      const stale = await openedByStaffPage(tx, competitionId, 0);
      const request = await requestContactRemoval(tx, competitionId);
      const removeMeeting = { stages: [{ ...seenStage(1, STAGES[1]!), remove: true }] };
      expect((await removeContact(request.requestId, removeMeeting)).status).toBe(200);
      const contactsAfter = await storedContactNames(tx, competitionId);
      const withoutTheNumber = { ...stale, finishedContactRemovals: undefined };

      for (const body of [stale, withoutTheNumber]) {
        const refused = await patch(staffLane, competitionId, body);

        expect(refused.status).toBe(400);
        expect(refused.body.error.message).toBe(OUTDATED_PAGE_MESSAGE);
      }
      expect(await storedContactNames(tx, competitionId)).toEqual(contactsAfter);
      expect(await loadRepostStages(tx, competitionId)).toEqual([STAGES[0]]);

      const reloaded = await openedByStaffPage(tx, competitionId, 1);
      expect((await patch(staffLane, competitionId, reloaded)).status).toBe(200);
      expect(await storedContactNames(tx, competitionId)).toEqual(contactsAfter);
    });
  });

  it("a staff repost without a contact removal is saved, with or without the number", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane, lombaFields());
      const opened = await openedByStaffPage(tx, competitionId, 0);
      const withoutTheNumber = { ...opened, finishedContactRemovals: undefined };

      expect((await patch(staffLane, competitionId, opened)).status).toBe(200);
      expect((await patch(staffLane, competitionId, withoutTheNumber)).status).toBe(200);
    });
  });

  it("a NUL character in a stage title, a place or a price name is refused at its field", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane, lombaFields());
      const cabang = cabangFields();
      const bodies: [Body, string][] = [
        [{ stages: [{ ...STAGES[0], title: "Fi\u0000nal" }] }, "stages.0.title"],
        [
          { stages: STAGES, categories: [{ ...cabang, locationCity: "Ban\u0000dung" }] },
          "categories.0.locationCity",
        ],
        [
          {
            stages: STAGES,
            categories: [
              { ...cabang, feeWaves: [{ name: "Um\u0000um", amount: 25_000, endsOn: null }] },
            ],
          },
          "categories.0.feeWaves.0.name",
        ],
      ];

      for (const [body, field] of bodies) {
        const refused = await patch(staffLane, competitionId, body);

        expect(refused.status, field).toBe(400);
        expect(refused.body.error.details.fields).toEqual([field]);
        expect(refused.body.error.message, field).toMatch(/ tidak valid\.$/);
      }
    });
  });

  it("a NUL character in a title, a description or a text on how to register is refused at its field", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane, lombaFields());
      const cabang = cabangFields();
      const bodies: [Body, string][] = [
        [{ title: "Olimpiade\u0000Sains" }, "title"],
        [
          { stages: STAGES, categories: [{ ...cabang, description: "Babak\u0000penyisihan" }] },
          "categories.0.description",
        ],
        [
          {
            stages: STAGES,
            categories: [{ ...cabang, registrationInstructions: "Isi\u0000formulir" }],
          },
          "categories.0.registrationInstructions",
        ],
      ];

      for (const [body, field] of bodies) {
        const refused = await patch(staffLane, competitionId, body);

        expect(refused.status, field).toBe(400);
        expect(refused.body.error.details.fields).toEqual([field]);
        expect(refused.body.error.message, field).toMatch(/ tidak valid\.$/);
      }
    });
  });

  it("staff correct the place, the price names and the stages in a removal decision", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane, lombaFields());
      const request = await requestContactRemoval(tx, competitionId);
      const [before] = await viewOf(tx, competitionId);
      const [cabang] = await loadRepostCategories(tx, competitionId);
      const [category] = await tx
        .select({ id: schema.competitionCategories.id })
        .from(schema.competitionCategories)
        .where(eq(schema.competitionCategories.competitionId, competitionId));

      const decided = await removeContact(request.requestId, {
        categories: {
          [category!.id]: { locationCity: "Gedung Serbaguna", feeWaveNames: ["Mahasiswa", null] },
        },
        stages: [
          { ...seenStage(0, STAGES[0]!), remove: true },
          { ...seenStage(1, STAGES[1]!), title: "Pertemuan teknis" },
        ],
      });

      expect(decided.status).toBe(200);
      const [after] = await viewOf(tx, competitionId);
      expect(after).toEqual({
        ...before,
        locationCity: "Gedung Serbaguna",
        feeWaves: [
          { ...cabang!.feeWaves[0]!, name: "Mahasiswa" },
          { ...cabang!.feeWaves[1]!, name: null },
        ],
      });
      expect(await loadRepostStages(tx, competitionId)).toEqual([
        { ...STAGES[1], title: "Pertemuan teknis" },
      ]);
    });
  });

  it("a decision that names no place, price name or stage leaves them as they are", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane, lombaFields());
      const request = await requestContactRemoval(tx, competitionId);
      const before = await viewOf(tx, competitionId);

      expect((await removeContact(request.requestId)).status).toBe(200);

      expect(await viewOf(tx, competitionId)).toEqual(before);
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  it("a correction that the save would refuse changes nothing", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane, lombaFields());
      const request = await requestContactRemoval(tx, competitionId);
      const [category] = await tx
        .select({ id: schema.competitionCategories.id })
        .from(schema.competitionCategories)
        .where(eq(schema.competitionCategories.competitionId, competitionId));
      const corrections: [Body, string, string][] = [
        [
          { categories: { [category!.id]: { feeWaveNames: ["Mahasiswa"] } } },
          INVALID_CORRECTION_MESSAGE,
          "categories",
        ],
        [
          { stages: [{ ...seenStage(2, STAGES[0]!), remove: true }] },
          OUTDATED_PAGE_MESSAGE,
          "stages",
        ],
        [
          { stages: [{ ...seenStage(0, STAGES[0]!), title: "Hubungi 0812-3456-7890" }] },
          STAGE_CONTACT_MESSAGE,
          "stages.0.title",
        ],
      ];

      for (const [correction, message, field] of corrections) {
        const refused = await removeContact(request.requestId, correction);
        expect(refusalOf(refused)).toEqual({ status: 400, message, fields: [field] });
      }
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  it("a stage correction that names another title than the stored one is refused", async () => {
    await inRollback(async (tx) => {
      const posterId = await seedPoster(tx);
      const competitionId = await createPublished(manualLane, lombaFields());
      const request = await requestContactRemoval(tx, competitionId);
      const inFront = { title: "Babak penyisihan", startDate: futureDate(10), endDate: null };
      actAs(posterId, "candidate");
      const saved = await patch(manualLane, competitionId, { stages: [inFront, ...STAGES] });
      expect(saved.status).toBe(200);
      await seedStaff(tx);

      const refused = await removeContact(request.requestId, {
        stages: [{ ...seenStage(0, STAGES[0]!), remove: true }],
      });

      expect(refusalOf(refused)).toEqual({
        status: 400,
        message: OUTDATED_PAGE_MESSAGE,
        fields: ["stages"],
      });
      expect(await loadRepostStages(tx, competitionId)).toEqual([inFront, ...STAGES]);
    });
  });

  it("a stage correction whose days differ from the stored ones is refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane, lombaFields());
      const request = await requestContactRemoval(tx, competitionId);
      const [final, meeting] = [seenStage(0, STAGES[0]!), seenStage(1, STAGES[1]!)];
      const corrections: Body[] = [
        { ...final, storedStartDate: futureDate(39) },
        { ...final, storedEndDate: futureDate(43) },
        { ...final, storedEndDate: null },
        { ...meeting, storedEndDate: futureDate(25) },
      ];

      for (const correction of corrections) {
        const refused = await removeContact(request.requestId, {
          stages: [{ ...correction, remove: true }],
        });
        expect(refusalOf(refused), JSON.stringify(correction)).toEqual({
          status: 400,
          message: OUTDATED_PAGE_MESSAGE,
          fields: ["stages"],
        });
      }
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  const firstFinal = { title: "Final", startDate: futureDate(40), endDate: null };
  const secondFinal = { title: "Final", startDate: futureDate(50), endDate: null };

  it.each([
    {
      name: "two stages of one title that changed places",
      seen: [firstFinal, secondFinal],
      saved: [secondFinal, firstFinal],
    },
    {
      name: "a new stage of the same title in front",
      seen: [firstFinal],
      saved: [secondFinal, firstFinal],
    },
  ])("a stage correction is not applied to $name", async ({ seen, saved }) => {
    await inRollback(async (tx) => {
      const posterId = await seedPoster(tx);
      const competitionId = await createPublished(manualLane, lombaFields());
      expect((await patch(manualLane, competitionId, { stages: seen })).status).toBe(200);
      const request = await requestContactRemoval(tx, competitionId);
      actAs(posterId, "candidate");
      expect((await patch(manualLane, competitionId, { stages: saved })).status).toBe(200);
      await seedStaff(tx);

      const refused = await removeContact(request.requestId, {
        stages: [{ ...seenStage(0, firstFinal), remove: true }],
      });

      expect(refusalOf(refused)).toEqual({
        status: 400,
        message: OUTDATED_PAGE_MESSAGE,
        fields: ["stages"],
      });
      expect(await loadRepostStages(tx, competitionId)).toEqual(saved);
    });
  });

  it("a stage named twice, a place before the list and the shape without a title are refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createPublished(staffLane, lombaFields());
      const request = await requestContactRemoval(tx, competitionId);
      const final = seenStage(0, STAGES[0]!);
      const corrections: [Body[], string][] = [
        [
          [
            { ...final, remove: true },
            { ...final, title: "Final daring" },
          ],
          OUTDATED_PAGE_MESSAGE,
        ],
        [[{ ...seenStage(-1, STAGES[0]!), remove: true }], OUTDATED_PAGE_MESSAGE],
        [[{ position: 0, remove: true }], INVALID_CORRECTION_MESSAGE],
        [[{ position: 0, title: "Final daring" }], INVALID_CORRECTION_MESSAGE],
      ];

      for (const [stages, message] of corrections) {
        const refused = await removeContact(request.requestId, { stages });
        expect(refusalOf(refused)).toEqual({ status: 400, message, fields: ["stages"] });
      }
      expect(await loadRepostStages(tx, competitionId)).toEqual(STAGES);
    });
  });

  it("a stage title is stored without the characters nobody sees, and one made of them is refused", async () => {
    await inRollback(async (tx) => {
      await seedStaff(tx);
      const competitionId = await createDraft(staffLane, lombaFields());

      const refused = await patch(staffLane, competitionId, {
        stages: [{ ...STAGES[0], title: "\u200B\u3164" }],
      });
      expect(refusalOf(refused)).toEqual({
        status: 400,
        message: "Isi nama jadwal.",
        fields: ["stages.0.title"],
      });
      const saved = await patch(staffLane, competitionId, {
        stages: [{ ...STAGES[0], title: "Fi\u200Bnal \u3164" }],
      });

      expect(saved.status).toBe(200);
      expect(await loadRepostStages(tx, competitionId)).toEqual([STAGES[0]]);
    });
  });

  // A named price that ends on a day, a named one without a last day, and the price without a name.
  const namedPrices = (): Body[] => [
    { name: "Pelajar", amount: 25_000, endsOn: futureDate(10) },
    { name: "Umum", amount: 40_000, endsOn: null },
    { name: null, amount: 50_000, endsOn: null },
  ];

  const createPublishedWithPrices = async (tx: Database, feeWaves: Body[]) => {
    await seedStaff(tx);
    const fields = lombaFields({ categories: [{ ...cabangFields(), feeWaves }] });
    const competitionId = await createPublished(staffLane, fields);
    const request = await requestContactRemoval(tx, competitionId);
    const [category] = await tx
      .select({ id: schema.competitionCategories.id })
      .from(schema.competitionCategories)
      .where(eq(schema.competitionCategories.competitionId, competitionId));
    if (!category) throw new Error("No cabang row");
    const renamePrices = (feeWaveNames: unknown[]) =>
      removeContact(request.requestId, { categories: { [category.id]: { feeWaveNames } } });
    return { competitionId, renamePrices };
  };

  const priceNamesOf = async (tx: Database, competitionId: string) => {
    const [cabang] = await loadRepostCategories(tx, competitionId);
    return cabang!.feeWaves.map((wave) => wave.name);
  };

  it("emptying the name of a price that cannot stand without one is refused on that name", async () => {
    await inRollback(async (tx) => {
      const { competitionId, renamePrices } = await createPublishedWithPrices(tx, namedPrices());
      const corrections: [unknown[], number][] = [
        [["Pelajar", "", null], 1],
        [["", "", null], 1],
        [["Pelajar", "\u200B\u3164", null], 1],
      ];

      for (const [names, wave] of corrections) {
        const refused = await renamePrices(names);
        expect(refusalOf(refused), JSON.stringify(names)).toEqual({
          status: 400,
          message: "Harga ini perlu nama. Ketik nama lain.",
          fields: [`categories.0.feeWaves.${wave}.name`],
        });
      }
      expect(await priceNamesOf(tx, competitionId)).toEqual(["Pelajar", "Umum", null]);
    });
  });

  it("a price with a last day after the price without a name keeps its name", async () => {
    await inRollback(async (tx) => {
      const [dated, , unnamed] = namedPrices();
      const { competitionId, renamePrices } = await createPublishedWithPrices(tx, [
        unnamed!,
        dated!,
      ]);

      const refused = await renamePrices([null, ""]);

      expect(refusalOf(refused)).toEqual({
        status: 400,
        message: "Harga ini perlu nama. Ketik nama lain.",
        fields: ["categories.0.feeWaves.1.name"],
      });
      expect(await priceNamesOf(tx, competitionId)).toEqual([null, "Pelajar"]);
    });
  });

  it("an emptied price that needs its name is refused when another price takes the name", async () => {
    await inRollback(async (tx) => {
      const [dated, everyone, unnamed] = namedPrices();
      const { competitionId, renamePrices } = await createPublishedWithPrices(tx, [
        { ...dated, endsOn: null },
        everyone!,
        unnamed!,
      ]);

      const refused = await renamePrices(["", "Pelajar", null]);

      expect(refusalOf(refused)).toEqual({
        status: 400,
        message: "Harga ini perlu nama. Ketik nama lain.",
        fields: ["categories.0.feeWaves.0.name"],
      });
      expect(await priceNamesOf(tx, competitionId)).toEqual(["Pelajar", "Umum", null]);
    });
  });

  it("a name that can be emptied is emptied", async () => {
    await inRollback(async (tx) => {
      const { competitionId, renamePrices } = await createPublishedWithPrices(tx, namedPrices());

      const decided = await renamePrices(["", "Umum", null]);

      expect(decided.status).toBe(200);
      expect(await priceNamesOf(tx, competitionId)).toEqual([null, "Umum", null]);
    });
  });

  it("a refusal for another fault is not moved to an emptied name", async () => {
    await inRollback(async (tx) => {
      const { renamePrices } = await createPublishedWithPrices(tx, namedPrices());

      const refused = await renamePrices(["x".repeat(81), "", null]);

      expect(refusalOf(refused)).toEqual({
        status: 400,
        message: "Nama harga terlalu panjang. Maksimal 80 karakter.",
        fields: ["categories.0.feeWaves.0.name"],
      });
    });
  });
});
