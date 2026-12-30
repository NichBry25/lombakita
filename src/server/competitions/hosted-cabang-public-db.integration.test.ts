// @vitest-environment node
//
// THE PUBLIC READS OF A HOSTED COMPETITION THROUGH ITS CABANG, AGAINST A REAL POSTGRES.
//
// Every competition is created through createCompetitionDraft, every cabang is written through the
// categories route, every prize through the prize route and a competition is published through the
// publish route. The listing, the detail, the search document and the saved list are then read
// through the services the pages call. Every test runs inside a transaction that is always rolled
// back, so nothing it seeds survives it.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  users,
} from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";
import type { PublicListingFilters } from "@/server/competitions/competition-public-service";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// Hoisted because the auth adapter calls `getDb()` while this file's own imports are still being
// evaluated, before any module-scope `let` is assigned.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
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
  return {
    ...actual,
    getDb: () => {
      if (routeState.transaction) return routeState.transaction;
      if (!routeState.testRunStarted) return actual.getDb();
      throw new Error("a route read the database outside a test");
    },
  };
});

vi.mock("@/server/auth/session", async (importOriginal) => {
  const stagedUserId = (): string => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return routeState.actorUserId;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () =>
      ({ user: { id: stagedUserId(), role: "recruiter" } }) as unknown as AuthenticatedSession,
    requireSessionRole: async () =>
      ({ user: { id: stagedUserId(), role: "candidate" } }) as unknown as AuthenticatedSession,
  };
});

import { GET as searchCompetitionsRoute } from "@/app/api/v1/competitions/route";
import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { PUT as putPrizesRoute } from "@/app/api/v1/competitions/[competitionId]/prizes/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
} from "@/server/competitions/competition-public-service";
import { cancelCabangForInsufficientParticipation } from "@/server/competitions/competition-participation-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import {
  COMPETITION_INDEX_COLUMNS,
  toCompetitionIndexDocument,
} from "@/server/search/competition-index-documents";
import {
  listSavedCompetitions,
  saveCompetition,
} from "@/server/saved-competitions/saved-competition-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  vi.clearAllMocks();
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Dates ────────────────────────────────────────────────────────────────────────────────────
// Every date is counted from one WIB day 90 days ahead, so the suite never runs past its own dates.
// The one exception is D3, three WIB days after the run's clock, because the "closing" status
// reads the database's own clock.

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);
const D3 = new Date(Date.now() + 3 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Host = {
  ownerId: string;
  institutionId: string;
  institutionSlug: string;
};

const seedHostUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `hostedpublic_${label}_${id}@example.test`,
      username: `hostedpublic_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

// A verified institution with published payment instructions and a fee rule in force.
const seedHost = async (tx: Database): Promise<Host> => {
  const id = uniqueSuffix();
  const ownerId = await seedHostUser(tx, "owner");
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `hostedpublic-inst-${id}`,
      institutionType: "company",
      displayName: `Baca Publik ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: ownerId,
    membershipRole: "institution_owner",
    status: "active",
  });
  await tx.insert(institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
  return { ownerId, institutionId: institution!.id, institutionSlug: institution!.slug };
};

type Candidate = { id: string; email: string };

// A candidate no workspace holds.
const seedCandidate = async (tx: Database, label: string): Promise<Candidate> => {
  const id = uniqueSuffix();
  const email = `hostedpublic_${label}_${id}@example.test`.toLowerCase();
  const [user] = await tx
    .insert(users)
    .values({
      email,
      username: `hostedpublic_${label}_${id}`.toLowerCase(),
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  return { id: user!.id, email };
};

// ── Routes ───────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

const stageActor = (tx: Database, actorUserId: string): void => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
};

type CabangRequest = Record<string, unknown>;
type StoredCabang = CabangRequest & { id: string; title: string };

const putCategories = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categories: CabangRequest[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putCategoriesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/categories`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ categories }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

const putPrizes = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categoryId: string | null,
  prizes: unknown[],
): Promise<Answer> => {
  stageActor(tx, actorUserId);
  const response = await putPrizesRoute(
    new Request(`https://lombakita.test/api/v1/competitions/${competitionId}/prizes`, {
      method: "PUT",
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      body: JSON.stringify({ ...(categoryId === null ? {} : { categoryId }), prizes }),
    }),
    { params: Promise.resolve({ competitionId }) },
  );
  return answerOf(response);
};

// The owner publishes and acknowledges the fee disclosure of every paid cabang in the same request.
const publishAs = async (tx: Database, host: Host, competitionId: string): Promise<Answer> => {
  stageActor(tx, host.ownerId);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${host.institutionSlug}/competitions/${competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": host.ownerId },
        body: JSON.stringify({ feeDisclosureAcknowledged: true, ...shownTerms }),
      },
    ),
    { params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }) },
  );
  return answerOf(response);
};

// ── Competitions ─────────────────────────────────────────────────────────────────────────────

// A cabang request that passes every rule of a draft and of the publish checklist. Every cabang is
// free unless its overrides say otherwise, with a submission deadline on day 24 and a result
// announcement on day 27.
const newCabang = (title: string, overrides: CabangRequest = {}): CabangRequest => ({
  title,
  registrationEnd: { date: dateAfter(15), time: null },
  submissionDeadline: { date: dateAfter(24), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(27), time: null },
  ...overrides,
});

// A team competition draft that passes the competition's own part of the publish checklist,
// created through the production path. Its own topics are essay.
const createDraft = async (
  tx: Database,
  host: Host,
  title: string = "Olimpiade Sains Nasional",
): Promise<string> => {
  const draft = await createCompetitionDraft(
    host.ownerId,
    {
      institutionSlug: host.institutionSlug,
      title,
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

const firstCabangIdOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [first] = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId));
  return first!.id;
};

const saveCabang = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categories: CabangRequest[],
): Promise<StoredCabang[]> => {
  const answer = await putCategories(tx, host.ownerId, competitionId, categories);
  expect(answer.status).toBe(200);
  return answer.body.categories as StoredCabang[];
};

const putPrizesOk = async (
  tx: Database,
  host: Host,
  competitionId: string,
  categoryId: string,
  prizes: unknown[],
): Promise<void> => {
  const answer = await putPrizes(tx, host.ownerId, competitionId, categoryId, prizes);
  expect(answer.status).toBe(200);
};

const publishOk = async (tx: Database, host: Host, competitionId: string): Promise<void> => {
  const answer = await publishAs(tx, host, competitionId);
  expect(answer.status).toBe(200);
};

type PublishedPair = {
  host: Host;
  competitionId: string;
  oneCabangId: string;
  biologi: string;
  fisika: string;
  kimia: string;
  esai: string;
};

// The three-cabang competition with prizes on two of them, and a second competition of the same
// host that holds the one cabang Esai. Both are published.
const publishedPair = async (tx: Database): Promise<PublishedPair> => {
  const host = await seedHost(tx);

  const competitionId = await createDraft(tx, host);
  const firstId = await firstCabangIdOf(tx, competitionId);
  const saved = await saveCabang(tx, host, competitionId, [
    {
      id: firstId,
      ...newCabang("Biologi", {
        audience: ["sma_smk"],
        topics: ["olympiad"],
        registrationEnd: { date: dateAfter(10), time: null },
        minimumParticipantEntries: 5,
      }),
    },
    newCabang("Fisika", {
      mode: "team",
      minTeamSize: 3,
      maxTeamSize: 4,
      audience: ["mahasiswa"],
      topics: ["research", "olympiad"],
      registrationEnd: { date: dateAfter(15), time: "15:00" },
      feeState: "stated",
      feeWaves: [
        { amount: 50_000, endsOn: dateAfter(8) },
        { amount: 75_000, endsOn: null },
      ],
    }),
    newCabang("Kimia", {
      audience: ["sma_smk"],
      topics: ["olympiad"],
      registrationEnd: { date: D3, time: null },
    }),
  ]);
  const idOf = (title: string): string => saved.find((cabang) => cabang.title === title)!.id;
  await putPrizesOk(tx, host, competitionId, idOf("Biologi"), [
    { rankLabel: "Juara 1", title: "Medali emas", cashAmount: "3000000", isCertificate: false },
    { rankLabel: "Juara 2", title: "Medali perak", cashAmount: "2000000", isCertificate: false },
  ]);
  await putPrizesOk(tx, host, competitionId, idOf("Fisika"), [
    { rankLabel: "Juara 1", title: "Piala", cashAmount: "5000000", isCertificate: false },
    { rankLabel: null, title: "Sertifikat peserta", cashAmount: null, isCertificate: true },
  ]);
  await publishOk(tx, host, competitionId);

  const oneCabangId = await createDraft(tx, host, "Lomba Esai Nasional");
  const esaiFirstId = await firstCabangIdOf(tx, oneCabangId);
  await saveCabang(tx, host, oneCabangId, [
    {
      id: esaiFirstId,
      ...newCabang("Esai", { registrationEnd: { date: dateAfter(15), time: null } }),
    },
  ]);
  await publishOk(tx, host, oneCabangId);

  return {
    host,
    competitionId,
    oneCabangId,
    biologi: idOf("Biologi"),
    fisika: idOf("Fisika"),
    kimia: idOf("Kimia"),
    esai: esaiFirstId,
  };
};

const listedIds = async (
  tx: Database,
  pair: PublishedPair,
  filters: PublicListingFilters,
): Promise<string[]> => {
  const result = await listPublicCompetitions(
    { ...filters, institutionSlug: pair.host.institutionSlug, limit: 50 },
    tx,
  );
  return result.data.map((item) => item.id);
};

const slugOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [row] = await tx
    .select({ slug: competitions.slug })
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return row!.slug;
};

describe.skipIf(skipWithoutDatabase)("the public reads of a hosted competition with cabang", () => {
  it("finds a hosted competition through a cabang that is closing", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const ids = await listedIds(tx, pair, { status: "closing" });

      expect(ids).toContain(pair.competitionId);
      expect(ids).not.toContain(pair.oneCabangId);
    });
  });

  it("matches the team range through the cabang and not the competition's own sizes", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const noMatch = await listedIds(tx, pair, { teamMin: "2", teamMax: "2" });
      const fisikaRange = await listedIds(tx, pair, { teamMin: "3", teamMax: "4" });

      expect(noMatch).not.toContain(pair.competitionId);
      expect(noMatch).not.toContain(pair.oneCabangId);
      expect(fisikaRange).toContain(pair.competitionId);
      expect(fisikaRange).not.toContain(pair.oneCabangId);
    });
  });

  it("matches the fee through today's cabang price", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const atToday = await listedIds(tx, pair, { feeMin: "50000", feeMax: "50000" });
      const atLater = await listedIds(tx, pair, { feeMin: "75000", feeMax: "75000" });
      const free = await listedIds(tx, pair, { feeMax: "0" });

      expect(atToday).toContain(pair.competitionId);
      expect(atLater).not.toContain(pair.competitionId);
      expect(free).toContain(pair.competitionId);
      expect(free).toContain(pair.oneCabangId);
    });
  });

  it("leaves a cancelled cabang out of the fee filters and in the other filters", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);
      // Planted directly: the columns the minimum participants check writes when it cancels a cabang.
      await tx
        .update(competitionCategories)
        .set({
          minimumParticipantEntries: 1,
          cancelledAt: sql`${competitionCategories.registrationEndAt}`,
          cancellationReason: "insufficient_participants",
        })
        .where(inArray(competitionCategories.id, [pair.biologi, pair.kimia]));

      const free = await listedIds(tx, pair, { feeMax: "0" });
      const paid = await listedIds(tx, pair, { feeMin: "50000", feeMax: "50000" });
      const olympiad = await listedIds(tx, pair, { topics: ["olympiad"] });
      const smaSmk = await listedIds(tx, pair, { audience: "sma_smk" });

      expect(free).not.toContain(pair.competitionId);
      expect(free).toContain(pair.oneCabangId);
      expect(paid).toContain(pair.competitionId);
      expect(olympiad).toContain(pair.competitionId);
      expect(smaSmk).toContain(pair.competitionId);
    });
  });

  it("takes the price of a competition from the cabang that are not cancelled", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const firstId = await firstCabangIdOf(tx, competitionId);
      const saved = await saveCabang(tx, host, competitionId, [
        {
          id: firstId,
          ...newCabang("Gratis", {
            registrationEnd: { date: dateAfter(10), time: null },
            minimumParticipantEntries: 3,
          }),
        },
        newCabang("Berbayar", {
          feeState: "stated",
          feeWaves: [{ amount: 100_000, endsOn: null }],
        }),
      ]);
      await publishOk(tx, host, competitionId);
      const freeCabangId = saved.find((cabang) => cabang.title === "Gratis")!.id;
      const listedItem = async () => {
        const result = await listPublicCompetitions(
          { institutionSlug: host.institutionSlug, limit: 50 },
          tx,
        );
        return result.data.find((item) => item.id === competitionId);
      };
      const listedIdsFor = async (filters: PublicListingFilters) => {
        const result = await listPublicCompetitions(
          { ...filters, institutionSlug: host.institutionSlug, limit: 50 },
          tx,
        );
        return result.data.map((item) => item.id);
      };

      expect(await listedItem()).toMatchObject({ repostLowestPriceToday: 0 });

      await cancelCabangForInsufficientParticipation(
        host.ownerId,
        competitionId,
        freeCabangId,
        tx,
        wibInstantOf(11, "10:00"),
      );

      expect(await listedItem()).toMatchObject({
        repostLowestPriceToday: 100000,
        repostEveryCabangStatesPrice: true,
        repostStatedPricesAllEqual: true,
      });
      expect(await listedIdsFor({ feeMax: "0" })).not.toContain(competitionId);
      expect(await listedIdsFor({ feeMin: "100000", feeMax: "100000" })).toContain(competitionId);
      const detail = await getPublicCompetitionDetail(
        host.institutionSlug,
        await slugOf(tx, competitionId),
        tx,
      );
      expect(detail!.cabangFeeFacts).toEqual({
        lowestPriceToday: 100000,
        everyCabangStatesPrice: true,
        statedPricesAllEqual: true,
      });
    });
  });

  it("matches the audience through the cabang", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const mahasiswa = await listedIds(tx, pair, { audience: "mahasiswa" });
      const smp = await listedIds(tx, pair, { audience: "smp" });

      expect(mahasiswa).toContain(pair.competitionId);
      expect(mahasiswa).toContain(pair.oneCabangId);
      expect(smp).toContain(pair.oneCabangId);
      expect(smp).not.toContain(pair.competitionId);
    });
  });

  it("matches a topic through the cabang and not the competition's own topics", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const research = await listedIds(tx, pair, { topics: ["research"] });
      const essay = await listedIds(tx, pair, { topics: ["essay"] });

      expect(research).toContain(pair.competitionId);
      expect(research).not.toContain(pair.oneCabangId);
      expect(essay).toContain(pair.oneCabangId);
      expect(essay).not.toContain(pair.competitionId);
    });
  });

  it("finds a hosted competition by the title of a cabang", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const byFisika = await listedIds(tx, pair, { q: "Fisika" });
      const byEsai = await listedIds(tx, pair, { q: "Esai" });

      expect(byFisika).toContain(pair.competitionId);
      expect(byFisika).not.toContain(pair.oneCabangId);
      expect(byEsai).toContain(pair.oneCabangId);
    });
  });

  it("lists a hosted competition with its cabang facts", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const result = await listPublicCompetitions(
        { institutionSlug: pair.host.institutionSlug, limit: 50 },
        tx,
      );
      const manyCabang = result.data.find((item) => item.id === pair.competitionId);
      const oneCabang = result.data.find((item) => item.id === pair.oneCabangId);

      expect(manyCabang).toMatchObject({
        categoryCount: 3,
        primaryTopic: "olympiad",
        mode: null,
        minTeamSize: null,
        maxTeamSize: null,
        feeAmount: null,
        feeCurrency: null,
        repostLowestPriceToday: 0,
        repostEveryCabangStatesPrice: true,
        repostStatedPricesAllEqual: false,
      });
      expect(oneCabang).toMatchObject({
        categoryCount: 1,
        primaryTopic: "essay",
        mode: "individual",
        minTeamSize: null,
        maxTeamSize: null,
        repostLowestPriceToday: 0,
        repostEveryCabangStatesPrice: true,
        repostStatedPricesAllEqual: true,
      });
    });
  });

  it("a hosted list item carries neither cabang dates nor prize rows", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const result = await listPublicCompetitions(
        { institutionSlug: pair.host.institutionSlug, limit: 50 },
        tx,
      );
      const item = result.data.find((entry) => entry.id === pair.competitionId);
      const [row] = await tx
        .select()
        .from(competitions)
        .where(eq(competitions.id, pair.competitionId));

      expect(item).toBeDefined();
      expect(item).not.toHaveProperty("cabangDates");
      expect(item).not.toHaveProperty("prizeRows");
      expect(item).toMatchObject({
        registrationStartAt: row!.registrationStartAt,
        eventStartAt: row!.eventStartAt,
        eventEndAt: row!.eventEndAt,
        resultAnnouncementAt: row!.resultAnnouncementAt,
        location: row!.location,
      });
    });
  });

  it("reads every cabang of a hosted competition with its own prize list", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const detail = await getPublicCompetitionDetail(
        pair.host.institutionSlug,
        await slugOf(tx, pair.competitionId),
        tx,
      );
      const oneCabangDetail = await getPublicCompetitionDetail(
        pair.host.institutionSlug,
        await slugOf(tx, pair.oneCabangId),
        tx,
      );

      expect(detail).not.toBeNull();
      expect(detail!.topics).toEqual(["olympiad", "research"]);
      expect(detail!.mode).toBeNull();
      expect(detail!.cabangFeeFacts).toEqual({
        lowestPriceToday: 0,
        everyCabangStatesPrice: true,
        statedPricesAllEqual: false,
      });
      expect(detail!.prizePoolTotal).toBe(10000000);
      expect(detail!.cabang.map((cabang) => cabang.title)).toEqual(["Biologi", "Fisika", "Kimia"]);

      const [biologi, fisika, kimia] = detail!.cabang;
      expect(biologi).toMatchObject({
        id: pair.biologi,
        minimumParticipantEntries: 5,
        cancelledAt: null,
        prizeTotalAmount: 5000000,
        prizeFirstAmount: 3000000,
        todayPrice: 0,
      });
      expect(biologi!.prizes.map((prize) => prize.title)).toEqual(["Medali emas", "Medali perak"]);
      expect(fisika).toMatchObject({
        prizeTotalAmount: 5000000,
        prizeFirstAmount: 5000000,
        feeWaves: [
          { amount: 50000, endsOn: dateAfter(8), isCurrent: true },
          { amount: 75000, endsOn: null, isCurrent: false },
        ],
        todayPrice: 50000,
      });
      expect(fisika!.prizes.map((prize) => prize.title)).toEqual(["Piala", "Sertifikat peserta"]);
      expect(kimia).toMatchObject({ prizes: [], prizeTotalAmount: null, prizeFirstAmount: null });

      expect(oneCabangDetail!.cabang).toHaveLength(1);
      expect(oneCabangDetail!.cabang[0]!.title).toBe("Esai");
    });
  });

  it("a hosted lomba keeps its description and guidebook link in the shared detail read", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createDraft(tx, host);
      const guidebookUrl = "https://panduan.example/lomba-hosted.pdf";
      await updateCompetitionDraft(host.ownerId, competitionId, { guidebookUrl }, tx);
      const firstId = await firstCabangIdOf(tx, competitionId);
      await saveCabang(tx, host, competitionId, [{ id: firstId, ...newCabang("Esai") }]);
      await publishOk(tx, host, competitionId);

      const detail = await getPublicCompetitionDetail(
        host.institutionSlug,
        await slugOf(tx, competitionId),
        tx,
      );

      expect(detail).toMatchObject({
        description: "Deskripsi lomba untuk pengujian.",
        guidebookUrl,
      });
    });
  });

  it("reads no competition-level audience, team sizes or fee for a competition with cabang", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const detail = await getPublicCompetitionDetail(
        pair.host.institutionSlug,
        await slugOf(tx, pair.competitionId),
        tx,
      );
      const oneCabangDetail = await getPublicCompetitionDetail(
        pair.host.institutionSlug,
        await slugOf(tx, pair.oneCabangId),
        tx,
      );

      const legacyColumns = {
        audience: null,
        minTeamSize: null,
        maxTeamSize: null,
        feeAmount: null,
        feeCurrency: null,
      };
      expect(detail).toMatchObject(legacyColumns);
      expect(oneCabangDetail).toMatchObject(legacyColumns);
    });
  });

  it("builds the search document of a hosted competition from its cabang", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const [row] = await tx
        .select(COMPETITION_INDEX_COLUMNS)
        .from(competitions)
        .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
        .where(eq(competitions.id, pair.competitionId));
      const document = toCompetitionIndexDocument(row!);

      expect(document.topics).toEqual(["olympiad", "research"]);
      expect(document.mode).toBeNull();
      expect(document.categoryTitles).toEqual(["Biologi", "Fisika", "Kimia"]);
    });
  });

  it("lists a saved hosted competition with its cabang topics", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);
      const candidate = await seedCandidate(tx, "saver");
      await saveCompetition(candidate.id, pair.competitionId, tx);

      const saved = await listSavedCompetitions(candidate.id, { limit: 50 }, tx);
      const item = saved.data.find((entry) => entry.competitionId === pair.competitionId);

      expect(item).toMatchObject({ topics: ["olympiad", "research"], mode: null });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a public search that holds a control character", () => {
  const searchRoute = async (query: Record<string, string>): Promise<Response> => {
    const search = new URLSearchParams(query);
    return searchCompetitionsRoute(new Request(`http://localhost/api/v1/competitions?${search}`));
  };

  it.each([
    ["a q with a NUL inside a word", { q: "Na\u0000sional" }],
    ["a q of a NUL alone", { q: "\u0000" }],
    ["a location with a NUL", { location: "onl\u0000ine" }],
  ])("answers %s on the route and in the service", async (_case, filters) => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);
      routeState.transaction = tx;

      const response = await searchRoute(filters);

      expect(response.status).toBe(200);
      await expect(listPublicCompetitions(filters, tx)).resolves.toHaveProperty("data");
    });
  });

  it("lists for a q of a NUL alone what an empty q lists", async () => {
    await inRollback(async (tx) => {
      const pair = await publishedPair(tx);

      const nulSearch = await listedIds(tx, pair, { q: "\u0000" });
      const emptySearch = await listedIds(tx, pair, { q: "" });

      expect(nulSearch).toEqual(emptySearch);
    });
  });
});
