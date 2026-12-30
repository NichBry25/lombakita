// @vitest-environment node
//
// A SAVE ASKS BEFORE IT REPLACES A COLLEAGUE'S CHANGE, THROUGH THE REAL ROUTES AND A REAL POSTGRES.
//
// Every draft is created through createCompetitionDraft and every part is read and saved through its
// route, inside a transaction that is always rolled back. The part rows the seeding itself writes are
// deleted again, so a fixture starts as a competition nobody has edited.
//
// Rows written directly: the paid cabang of the payment window cases, and a deactivated colleague.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitionContacts,
  competitionPartEdits,
  competitionPrizes,
  competitionRequiredDocuments,
  competitionRounds,
  competitions,
  financeFeeRules,
  institutionMemberships,
  institutionPaymentInstructions,
  institutions,
  userProfiles,
  users,
  type CompetitionPart,
} from "@/server/db/schema";
import {
  TEST_DATABASE_URL,
  TEST_DDL_DATABASE_URL,
  skipWithoutDatabase,
} from "@/server/testing/database-url";
import { clearEditorOfPart } from "@/server/competitions/competition-part-edits";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";
import type { Database } from "@/server/db/client";

const DATABASE_URL = TEST_DATABASE_URL;
const client = DATABASE_URL ? postgres(DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

// The application role may not create a trigger, so the test that makes the part row write fail runs
// its whole rolled-back transaction as the owner of the tables.
const ownerClient = TEST_DDL_DATABASE_URL ? postgres(TEST_DDL_DATABASE_URL, { max: 1 }) : null;
const ownerDb = ownerClient ? drizzle(ownerClient, { schema }) : null;

afterAll(async () => {
  await client?.end();
  await ownerClient?.end();
});

const inRollback = async (
  body: (tx: Database) => Promise<void>,
  database: typeof db = db,
): Promise<void> => {
  if (!database) throw new Error("no database");
  try {
    await database.transaction(async (tx) => {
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

// Runs a colleague's save once, between a route's read of the time and its read of the content.
const contentRead = vi.hoisted(() => {
  const state = { before: null as (() => Promise<void>) | null };
  const hooked =
    <Args extends unknown[], Result>(read: (...args: Args) => Promise<Result>) =>
    async (...args: Args): Promise<Result> => {
      const before = state.before;
      state.before = null;
      await before?.();
      return read(...args);
    };
  return { state, hooked };
});

vi.mock("@/server/competitions/competition-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/competitions/competition-service")>();
  return {
    ...actual,
    getCompetitionForReader: contentRead.hooked(actual.getCompetitionForReader),
    loadCompetitionPricing: contentRead.hooked(actual.loadCompetitionPricing),
  };
});

vi.mock("@/server/competitions/competition-eligibility-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/competition-eligibility-service")>();
  return {
    ...actual,
    getCompetitionEligibilityForEditor: contentRead.hooked(
      actual.getCompetitionEligibilityForEditor,
    ),
  };
});

vi.mock("@/server/competitions/hosted-cabang-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/hosted-cabang-service")>();
  return {
    ...actual,
    getHostedCategoriesForEditor: contentRead.hooked(actual.getHostedCategoriesForEditor),
  };
});

vi.mock("@/server/competitions/competition-contacts-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/competition-contacts-service")>();
  return {
    ...actual,
    getCompetitionContactsForEditor: contentRead.hooked(actual.getCompetitionContactsForEditor),
  };
});

vi.mock("@/server/competitions/competition-prizes-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/competition-prizes-service")>();
  return {
    ...actual,
    getCompetitionPrizesForEditor: contentRead.hooked(actual.getCompetitionPrizesForEditor),
  };
});

vi.mock("@/server/competitions/competition-rounds-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/competitions/competition-rounds-service")>();
  return {
    ...actual,
    getCompetitionRoundsForEditor: contentRead.hooked(actual.getCompetitionRoundsForEditor),
  };
});

vi.mock("@/server/competitions/competition-required-documents-service", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/server/competitions/competition-required-documents-service")
    >();
  return {
    ...actual,
    getCompetitionRequiredDocumentsForEditor: contentRead.hooked(
      actual.getCompetitionRequiredDocumentsForEditor,
    ),
  };
});

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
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

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  },
}));

import {
  GET as getMain,
  PATCH as patchMain,
} from "@/app/api/v1/competitions/[competitionId]/route";
import {
  GET as getEligibility,
  PUT as putEligibility,
} from "@/app/api/v1/competitions/[competitionId]/eligibility/route";
import {
  GET as getFee,
  PATCH as patchFee,
  PUT as putFee,
} from "@/app/api/v1/competitions/[competitionId]/fee/route";
import {
  GET as getCategories,
  PUT as putCategories,
} from "@/app/api/v1/competitions/[competitionId]/categories/route";
import {
  GET as getContacts,
  PUT as putContacts,
} from "@/app/api/v1/competitions/[competitionId]/contacts/route";
import {
  GET as getPrizes,
  PUT as putPrizes,
} from "@/app/api/v1/competitions/[competitionId]/prizes/route";
import {
  GET as getRounds,
  PUT as putRounds,
} from "@/app/api/v1/competitions/[competitionId]/rounds/route";
import {
  GET as getDocuments,
  PUT as putDocuments,
} from "@/app/api/v1/competitions/[competitionId]/required-documents/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  contentRead.state.before = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS).toISOString().slice(0, 10);

const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

const wibInstantOf = (days: number): Date => new Date(`${dateAfter(days)}T10:00:00+07:00`);

// ── Seeds ────────────────────────────────────────────────────────────────────────────────────

type Fixture = {
  competitionId: string;
  cabangId: string;
  institutionId: string;
  institutionSlug: string;
  // The person whose saves the tests judge, the institution owner.
  me: string;
  colleague: string;
  colleagueName: string;
};

const seedUser = async (tx: Database, label: string): Promise<string> => {
  const id = uniqueSuffix();
  const [user] = await tx
    .insert(users)
    .values({
      email: `partedit_${label}_${id}@example.test`,
      username: `partedit_${label}_${id}`,
      emailVerified: new Date(),
      role: "recruiter",
      candidateVerifiedAt: new Date(),
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "elevated",
    })
    .returning({ id: users.id });
  return user!.id;
};

const seedInstitution = async (tx: Database) => {
  const id = uniqueSuffix();
  const me = await seedUser(tx, "owner");
  const colleague = await seedUser(tx, "staff");
  const colleagueName = `Rekan ${id}`;
  await tx.insert(userProfiles).values({ userId: colleague, displayName: colleagueName });
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: `partedit-inst-${id}`,
      institutionType: "company",
      displayName: `Bagian ${id}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id, slug: institutions.slug });
  await tx.insert(institutionMemberships).values([
    {
      institutionId: institution!.id,
      userId: me,
      membershipRole: "institution_owner",
      status: "active",
    },
    {
      institutionId: institution!.id,
      userId: colleague,
      membershipRole: "institution_staff",
      status: "active",
    },
  ]);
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
  return {
    institutionId: institution!.id,
    institutionSlug: institution!.slug,
    me,
    colleague,
    colleagueName,
  };
};

// ── Requests ─────────────────────────────────────────────────────────────────────────────────

type Answer = { status: number; body: Record<string, unknown> };

type ErrorBody = {
  code?: string;
  details?: { editorName?: string; editedAt?: string; part?: string };
};

const errorOf = (answer: Answer): ErrorBody => (answer.body.error as ErrorBody | undefined) ?? {};

type RouteHandler = (
  request: Request,
  context: { params: Promise<{ competitionId: string }> },
) => Promise<Response>;

type RouteCall = {
  handler: RouteHandler;
  method: "GET" | "PUT" | "PATCH";
  path: string;
  body?: object;
};

const callRoute = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  { handler, method, path, body }: RouteCall,
): Promise<Answer> => {
  routeState.transaction = tx;
  routeState.actorUserId = actorUserId;
  const request = new Request(
    `https://lombakita.test/api/v1/competitions/${competitionId}${path}`,
    {
      method,
      headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  );
  const response = await handler(request, { params: Promise.resolve({ competitionId }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

// Undefined sends no seenEditedAt at all, as a page that does not ask does.
const withSeen = (body: object, seen: string | null | undefined): object =>
  seen === undefined ? body : { ...body, seenEditedAt: seen };

const editedAtOf = (answer: Answer): string | null => answer.body.editedAt as string | null;

// ── Fixtures ─────────────────────────────────────────────────────────────────────────────────

type CabangBody = Record<string, unknown> & { id: string };

const completeCabang = {
  title: "Umum",
  registrationEnd: { date: dateAfter(3), time: null },
  submissionDeadline: { date: dateAfter(6), time: null },
  audience: ["umum"],
  mode: "individual",
  feeState: "free",
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: { date: dateAfter(10), time: null },
};

const readCabangList = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
): Promise<CabangBody[]> => {
  const answer = await callRoute(tx, actorUserId, competitionId, {
    handler: getCategories,
    method: "GET",
    path: "/categories",
  });
  return answer.body.categories as CabangBody[];
};

// A complete hosted draft with one cabang and one contact, which nobody has edited yet.
const seedDraft = async (tx: Database): Promise<Fixture> => {
  const host = await seedInstitution(tx);
  const draft = await createCompetitionDraft(
    host.me,
    {
      institutionSlug: host.institutionSlug,
      title: "Olimpiade Sains Nasional",
      description: "Deskripsi lomba untuk pengujian.",
      slug: null,
      topics: ["essay", "debate"],
      mode: "individual",
      registrationStartAt: new Date(Date.now() + DAY_MS),
      registrationEndAt: wibInstantOf(3),
      eventStartAt: wibInstantOf(5),
      eventEndAt: wibInstantOf(7),
      resultAnnouncementAt: wibInstantOf(9),
    },
    tx,
  );
  await updateCompetitionDraft(host.me, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.me, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.me,
    draft.id,
    { contacts: [{ name: "Panitia Uji", phone: "081234567890", roleLabel: "Panitia" }] },
    tx,
  );
  const [first] = await readCabangList(tx, host.me, draft.id);
  const completed = await callRoute(tx, host.me, draft.id, {
    handler: putCategories,
    method: "PUT",
    path: "/categories",
    body: { categories: [{ ...first!, ...completeCabang }] },
  });
  expect(completed.status).toBe(200);
  await tx.delete(competitionPartEdits).where(eq(competitionPartEdits.competitionId, draft.id));
  return { ...host, competitionId: draft.id, cabangId: first!.id };
};

const seedPublished = async (tx: Database): Promise<Fixture> => {
  const fixture = await seedDraft(tx);
  routeState.transaction = tx;
  routeState.actorUserId = fixture.me;
  const shownTerms = await shownFeeTermsOf(tx, fixture.institutionId, fixture.competitionId);
  const response = await publishRoute(
    new Request(
      `https://lombakita.test/api/v1/institutions/${fixture.institutionSlug}/competitions/${fixture.competitionId}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "X-Expected-User-Id": fixture.me },
        body: JSON.stringify({ feeDisclosureAcknowledged: false, ...shownTerms }),
      },
    ),
    {
      params: Promise.resolve({
        institutionSlug: fixture.institutionSlug,
        competitionId: fixture.competitionId,
      }),
    },
  );
  expect(response.status).toBe(200);
  await tx
    .delete(competitionPartEdits)
    .where(eq(competitionPartEdits.competitionId, fixture.competitionId));
  return fixture;
};

// The payment window can only be moved while a cabang charges.
const makeCabangPaid = async (tx: Database, fixture: Fixture): Promise<void> => {
  await tx
    .update(competitionCategories)
    .set({ feeState: "stated" })
    .where(eq(competitionCategories.id, fixture.cabangId));
  await tx
    .insert(competitionCategoryFeeWaves)
    .values({ categoryId: fixture.cabangId, position: 0, amount: 50_000, endsOn: null });
};

// ── The eight parts ──────────────────────────────────────────────────────────────────────────

// Three different values of one part, so a test can tell whose save is stored.
type Variant = "A" | "B" | "C";

type PartCase = {
  part: CompetitionPart;
  arrange?: (tx: Database, fixture: Fixture) => Promise<void>;
  scopeOf: (fixture: Fixture) => string;
  read: (tx: Database, actorUserId: string, fixture: Fixture) => Promise<Answer>;
  save: (
    tx: Database,
    actorUserId: string,
    fixture: Fixture,
    variant: Variant,
    seen?: string | null,
  ) => Promise<Answer>;
  stored: (tx: Database, fixture: Fixture) => Promise<unknown>;
  contentOf: (variant: Variant) => unknown;
};

const competitionScope = (fixture: Fixture): string => fixture.competitionId;

const textOf = (variant: Variant): string => `Isi ${variant}`;

const WINDOW_DAYS: Record<Variant, number> = { A: 3, B: 5, C: 7 };

const readThrough =
  (handler: RouteHandler, path: string) =>
  (tx: Database, actorUserId: string, fixture: Fixture): Promise<Answer> =>
    callRoute(tx, actorUserId, fixture.competitionId, { handler, method: "GET", path });

const storedCompetition = async (tx: Database, fixture: Fixture) => {
  const [row] = await tx
    .select({
      title: competitions.title,
      description: competitions.description,
      eventStartAt: competitions.eventStartAt,
      eligibilityNote: competitions.eligibilityNote,
      paymentWindowDays: competitions.paymentWindowDays,
    })
    .from(competitions)
    .where(eq(competitions.id, fixture.competitionId));
  return row!;
};

const saveTitle: PartCase["save"] = (tx, actorUserId, fixture, variant, seen) =>
  callRoute(tx, actorUserId, fixture.competitionId, {
    handler: patchMain,
    method: "PATCH",
    path: "",
    body: withSeen({ title: textOf(variant) }, seen),
  });

const saveWindow: PartCase["save"] = (tx, actorUserId, fixture, variant, seen) =>
  callRoute(tx, actorUserId, fixture.competitionId, {
    handler: patchFee,
    method: "PATCH",
    path: "/fee",
    body: withSeen({ paymentWindowDays: WINDOW_DAYS[variant] }, seen),
  });

const PART_CASES: PartCase[] = [
  {
    part: "main_fields",
    scopeOf: competitionScope,
    read: readThrough(getMain, ""),
    save: saveTitle,
    stored: async (tx, fixture) => (await storedCompetition(tx, fixture)).title,
    contentOf: textOf,
  },
  {
    part: "eligibility",
    scopeOf: competitionScope,
    read: readThrough(getEligibility, "/eligibility"),
    save: (tx, actorUserId, fixture, variant, seen) =>
      callRoute(tx, actorUserId, fixture.competitionId, {
        handler: putEligibility,
        method: "PUT",
        path: "/eligibility",
        body: withSeen({ eligibilityNote: textOf(variant) }, seen),
      }),
    stored: async (tx, fixture) => (await storedCompetition(tx, fixture)).eligibilityNote,
    contentOf: textOf,
  },
  {
    part: "payment_window",
    arrange: makeCabangPaid,
    scopeOf: competitionScope,
    read: readThrough(getFee, "/fee"),
    save: saveWindow,
    stored: async (tx, fixture) => (await storedCompetition(tx, fixture)).paymentWindowDays,
    contentOf: (variant) => WINDOW_DAYS[variant],
  },
  {
    part: "cabang",
    scopeOf: competitionScope,
    read: readThrough(getCategories, "/categories"),
    save: async (tx, actorUserId, fixture, variant, seen) => {
      const [first] = await readCabangList(tx, actorUserId, fixture.competitionId);
      return callRoute(tx, actorUserId, fixture.competitionId, {
        handler: putCategories,
        method: "PUT",
        path: "/categories",
        body: withSeen({ categories: [{ ...first!, title: textOf(variant) }] }, seen),
      });
    },
    stored: async (tx, fixture) => {
      const [row] = await tx
        .select({ title: competitionCategories.title })
        .from(competitionCategories)
        .where(eq(competitionCategories.id, fixture.cabangId));
      return row!.title;
    },
    contentOf: textOf,
  },
  {
    part: "contacts",
    scopeOf: competitionScope,
    read: readThrough(getContacts, "/contacts"),
    save: (tx, actorUserId, fixture, variant, seen) =>
      callRoute(tx, actorUserId, fixture.competitionId, {
        handler: putContacts,
        method: "PUT",
        path: "/contacts",
        body: withSeen(
          { contacts: [{ name: textOf(variant), phone: "081234567890", roleLabel: "Panitia" }] },
          seen,
        ),
      }),
    stored: async (tx, fixture) => {
      const [row] = await tx
        .select({ name: competitionContacts.name })
        .from(competitionContacts)
        .where(eq(competitionContacts.competitionId, fixture.competitionId));
      return row!.name;
    },
    contentOf: textOf,
  },
  {
    part: "prizes",
    scopeOf: (fixture) => fixture.cabangId,
    read: (tx, actorUserId, fixture) =>
      callRoute(tx, actorUserId, fixture.competitionId, {
        handler: getPrizes,
        method: "GET",
        path: `/prizes?categoryId=${fixture.cabangId}`,
      }),
    save: (tx, actorUserId, fixture, variant, seen) =>
      callRoute(tx, actorUserId, fixture.competitionId, {
        handler: putPrizes,
        method: "PUT",
        path: "/prizes",
        body: withSeen(
          {
            categoryId: fixture.cabangId,
            prizes: [
              {
                rankLabel: null,
                title: textOf(variant),
                cashAmount: null,
                isCertificate: true,
                description: null,
              },
            ],
          },
          seen,
        ),
      }),
    stored: async (tx, fixture) => {
      const [row] = await tx
        .select({ title: competitionPrizes.title })
        .from(competitionPrizes)
        .where(eq(competitionPrizes.categoryId, fixture.cabangId));
      return row?.title ?? null;
    },
    contentOf: textOf,
  },
  {
    part: "stages",
    scopeOf: competitionScope,
    read: readThrough(getRounds, "/rounds"),
    save: (tx, actorUserId, fixture, variant, seen) =>
      callRoute(tx, actorUserId, fixture.competitionId, {
        handler: putRounds,
        method: "PUT",
        path: "/rounds",
        body: withSeen({ rounds: [{ title: textOf(variant) }] }, seen),
      }),
    stored: async (tx, fixture) => {
      const [row] = await tx
        .select({ title: competitionRounds.title })
        .from(competitionRounds)
        .where(eq(competitionRounds.competitionId, fixture.competitionId));
      return row?.title ?? null;
    },
    contentOf: textOf,
  },
  {
    part: "required_documents",
    scopeOf: competitionScope,
    read: readThrough(getDocuments, "/required-documents"),
    // The stored row keeps its id, as the page sends it back.
    save: async (tx, actorUserId, fixture, variant, seen) => {
      const [stored] = await tx
        .select({ id: competitionRequiredDocuments.id })
        .from(competitionRequiredDocuments)
        .where(eq(competitionRequiredDocuments.competitionId, fixture.competitionId));
      const document = {
        id: stored?.id ?? null,
        title: textOf(variant),
        note: null,
        scope: "each_member",
      };
      return callRoute(tx, actorUserId, fixture.competitionId, {
        handler: putDocuments,
        method: "PUT",
        path: "/required-documents",
        body: withSeen({ documents: [document] }, seen),
      });
    },
    stored: async (tx, fixture) => {
      const [row] = await tx
        .select({ title: competitionRequiredDocuments.title })
        .from(competitionRequiredDocuments)
        .where(eq(competitionRequiredDocuments.competitionId, fixture.competitionId))
        .orderBy(asc(competitionRequiredDocuments.position));
      return row?.title ?? null;
    },
    contentOf: textOf,
  },
];

const seedPart = async (tx: Database, partCase: PartCase): Promise<Fixture> => {
  const fixture = await seedDraft(tx);
  await partCase.arrange?.(tx, fixture);
  return fixture;
};

const partRowOf = async (tx: Database, fixture: Fixture, partCase: PartCase) => {
  const [row] = await tx
    .select({
      editorUserId: competitionPartEdits.editorUserId,
      editedAt: competitionPartEdits.editedAt,
    })
    .from(competitionPartEdits)
    .where(
      and(
        eq(competitionPartEdits.competitionId, fixture.competitionId),
        eq(competitionPartEdits.part, partCase.part),
        eq(competitionPartEdits.scopeId, partCase.scopeOf(fixture)),
      ),
    );
  return row ?? null;
};

// What a refused save answers and what is stored after it, in one value, so a removed or a moved
// question shows both.
const outcomeOf = async (tx: Database, fixture: Fixture, partCase: PartCase, answer: Answer) => ({
  status: answer.status,
  code: errorOf(answer).code,
  stored: await partCase.stored(tx, fixture),
});

const refusedWith = (partCase: PartCase, colleagueVariant: Variant) => ({
  status: 409,
  code: "competition_changed_by_other",
  stored: partCase.contentOf(colleagueVariant),
});

// ── Every part ───────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase).each(PART_CASES)("the $part part", (partCase) => {
  it("asks before it replaces a colleague's change, and saves once the change is seen", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedPart(tx, partCase);
      const opened = await partCase.read(tx, fixture.me, fixture);
      expect(editedAtOf(opened)).toBeNull();
      const colleagueSave = await partCase.save(tx, fixture.colleague, fixture, "B", null);
      expect(colleagueSave.status).toBe(200);

      const refused = await partCase.save(tx, fixture.me, fixture, "C", editedAtOf(opened));
      expect(await outcomeOf(tx, fixture, partCase, refused)).toEqual(refusedWith(partCase, "B"));

      const reopened = await partCase.read(tx, fixture.me, fixture);
      expect(errorOf(refused).details).toEqual({
        editorName: fixture.colleagueName,
        editedAt: editedAtOf(reopened),
        part: partCase.part,
      });

      const confirmed = await partCase.save(tx, fixture.me, fixture, "C", editedAtOf(reopened));
      expect(confirmed.status).toBe(200);
      expect(await partCase.stored(tx, fixture)).toEqual(partCase.contentOf("C"));
    });
  });

  it("goes on for a save that sends no seenEditedAt", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedPart(tx, partCase);
      await partCase.save(tx, fixture.colleague, fixture, "B");

      const saved = await partCase.save(tx, fixture.me, fixture, "C");

      expect(saved.status).toBe(200);
      expect(await partCase.stored(tx, fixture)).toEqual(partCase.contentOf("C"));
    });
  });

  it("never asks one person, also when the answer to a save was lost", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedPart(tx, partCase);
      const first = await partCase.save(tx, fixture.me, fixture, "B", null);
      const again = await partCase.save(tx, fixture.me, fixture, "B", null);
      const next = await partCase.save(tx, fixture.me, fixture, "C", null);

      expect([first.status, again.status, next.status]).toEqual([200, 200, 200]);
    });
  });

  it("writes no row for a save that changes nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedPart(tx, partCase);
      await partCase.save(tx, fixture.me, fixture, "B", null);
      const before = await partRowOf(tx, fixture, partCase);
      expect(before?.editorUserId).toBe(fixture.me);

      const unchanged = await partCase.save(tx, fixture.colleague, fixture, "B");

      expect(unchanged.status).toBe(200);
      expect(await partRowOf(tx, fixture, partCase)).toEqual(before);
    });
  });

  it("changes nothing when the part row cannot be written", async () => {
    const refusedWrite = async (tx: Database) => {
      const fixture = await seedPart(tx, partCase);
      const before = await partCase.stored(tx, fixture);
      await tx.execute(sql`
        create function refuse_part_edit_write() returns trigger language plpgsql as
        $body$ begin raise exception 'the part row write is refused by this test'; end $body$`);
      await tx.execute(sql`
        create trigger refuse_part_edit_write before insert or update on competition_part_edits
        for each row execute function refuse_part_edit_write()`);
      try {
        const answer = await partCase.save(tx, fixture.me, fixture, "B", null);

        expect({ status: answer.status, stored: await partCase.stored(tx, fixture) }).toEqual({
          status: 500,
          stored: before,
        });
      } finally {
        await tx.execute(sql`drop trigger refuse_part_edit_write on competition_part_edits`);
        await tx.execute(sql`drop function refuse_part_edit_write()`);
      }
    };

    await inRollback(refusedWrite, ownerDb);
  });

  it("answers the time from before the content it answers", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedPart(tx, partCase);
      contentRead.state.before = async () => {
        await partCase.save(tx, fixture.colleague, fixture, "B", null);
      };
      const opened = await partCase.read(tx, fixture.me, fixture);
      expect(contentRead.state.before).toBeNull();

      const refused = await partCase.save(tx, fixture.me, fixture, "C", editedAtOf(opened));

      expect(await outcomeOf(tx, fixture, partCase, refused)).toEqual(refusedWith(partCase, "B"));
    });
  });
});

// ── The whole competition ────────────────────────────────────────────────────────────────────

const lastEditedAtOf = (answer: Answer): string | null => answer.body.lastEditedAt as string | null;

const readLastEditedAt = async (tx: Database, fixture: Fixture): Promise<string | null> => {
  const answer = await readThrough(getMain, "")(tx, fixture.me, fixture);
  return lastEditedAtOf(answer);
};

const partEditTimeOf = async (
  tx: Database,
  fixture: Fixture,
  part: CompetitionPart,
): Promise<string> => {
  const [row] = await tx
    .select({ editedAt: competitionPartEdits.editedAt })
    .from(competitionPartEdits)
    .where(
      and(
        eq(competitionPartEdits.competitionId, fixture.competitionId),
        eq(competitionPartEdits.part, part),
      ),
    );
  return row!.editedAt.toISOString();
};

const partCaseOf = (part: CompetitionPart): PartCase =>
  PART_CASES.find((partCase) => partCase.part === part)!;

describe.skipIf(skipWithoutDatabase)("the last change of the whole competition", () => {
  it("is null for a competition nobody has edited", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);

      expect(await readLastEditedAt(tx, fixture)).toBeNull();
    });
  });

  it("is the latest of its parts, the prizes of a cabang included", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      for (const part of ["main_fields", "contacts", "prizes"] as const) {
        const saved = await partCaseOf(part).save(tx, fixture.me, fixture, "B", null);
        expect(saved.status).toBe(200);

        expect(await readLastEditedAt(tx, fixture)).toBe(await partEditTimeOf(tx, fixture, part));
      }
    });
  });

  it("takes nothing from another competition", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      const other = await seedDraft(tx);
      await saveTitle(tx, fixture.me, fixture, "B", null);
      const own = await readLastEditedAt(tx, fixture);
      await saveTitle(tx, other.me, other, "B", null);

      expect(await readLastEditedAt(tx, fixture)).toBe(own);
      expect(await readLastEditedAt(tx, other)).not.toBe(own);
    });
  });
});

// ── The name ─────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the name in the question", () => {
  it("is left out for a deactivated colleague", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      await saveTitle(tx, fixture.colleague, fixture, "B", null);
      await tx.update(users).set({ status: "deactivated" }).where(eq(users.id, fixture.colleague));

      const refused = await saveTitle(tx, fixture.me, fixture, "C", null);

      expect(errorOf(refused).code).toBe("competition_changed_by_other");
      expect(errorOf(refused).details).not.toHaveProperty("editorName");
    });
  });
});

// ── Published prizes ─────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the prizes of a published competition", () => {
  const putPrizeList = (tx: Database, actorUserId: string, fixture: Fixture, prizes: unknown) =>
    callRoute(tx, actorUserId, fixture.competitionId, {
      handler: putPrizes,
      method: "PUT",
      path: "/prizes",
      body: { categoryId: fixture.cabangId, prizes },
    });

  it("writes no row for a save that changes nothing", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedPublished(tx);
      const addition = {
        rankLabel: null,
        title: "Isi B",
        cashAmount: null,
        isCertificate: true,
        description: null,
      };
      const added = await putPrizeList(tx, fixture.me, fixture, [addition]);
      expect(added.status).toBe(200);
      const [stored] = await tx
        .select({ id: competitionPrizes.id })
        .from(competitionPrizes)
        .where(eq(competitionPrizes.categoryId, fixture.cabangId));
      const prizesPart = PART_CASES.find((partCase) => partCase.part === "prizes")!;
      const before = await partRowOf(tx, fixture, prizesPart);
      expect(before?.editorUserId).toBe(fixture.me);

      const unchanged = await putPrizeList(tx, fixture.colleague, fixture, [
        { ...addition, id: stored!.id },
      ]);

      expect(unchanged.status).toBe(200);
      expect(await partRowOf(tx, fixture, prizesPart)).toEqual(before);
    });
  });
});

// ── The fee route's price save ───────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("a price save and the payment window", () => {
  const putWindow = (tx: Database, fixture: Fixture, days: number, seen: string | null) =>
    callRoute(tx, fixture.me, fixture.competitionId, {
      handler: putFee,
      method: "PUT",
      path: "/fee",
      body: { feeAmount: 0, paymentWindowDays: days, seenEditedAt: seen },
    });

  const storedWindow = async (tx: Database, fixture: Fixture): Promise<number> =>
    (await storedCompetition(tx, fixture)).paymentWindowDays;

  it("asks when it would move a window a colleague moved", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      await makeCabangPaid(tx, fixture);
      await saveWindow(tx, fixture.colleague, fixture, "B", null);

      const refused = await putWindow(tx, fixture, WINDOW_DAYS.C, null);

      expect({
        code: errorOf(refused).code,
        stored: await storedWindow(tx, fixture),
      }).toEqual({ code: "competition_changed_by_other", stored: WINDOW_DAYS.B });
    });
  });

  it("asks nothing when it leaves the window as it is", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      await makeCabangPaid(tx, fixture);
      await saveWindow(tx, fixture.colleague, fixture, "B", null);

      const saved = await putWindow(tx, fixture, WINDOW_DAYS.B, null);

      expect(saved.status).toBe(200);
    });
  });
});

// ── The main fields: a colleague commits after the early question ────────────────────────────

// A database whose first transaction is preceded by `beforeTransaction`, so a colleague's save lands
// after the reads a save makes ahead of its write transaction.
const withSaveBeforeFirstTransaction = (
  tx: Database,
  beforeTransaction: () => Promise<void>,
): Database => {
  let isPending = true;
  return new Proxy(tx, {
    get(target, property) {
      if (property === "transaction") {
        return async (body: Parameters<Database["transaction"]>[0]) => {
          if (isPending) {
            isPending = false;
            await beforeTransaction();
          }
          return target.transaction(body);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
};

type MainRace = {
  write: string;
  seed: (tx: Database) => Promise<Fixture>;
  mine: Record<string, unknown>;
  theirs: Record<string, string>;
};

const MAIN_RACES: MainRace[] = [
  { write: "a draft", seed: seedDraft, mine: { title: "Isi C" }, theirs: { title: "Isi B" } },
  {
    write: "a published competition",
    seed: seedPublished,
    mine: { description: "Isi C" },
    theirs: { description: "Isi B" },
  },
  {
    write: "a published competition with a moved event start",
    seed: seedPublished,
    mine: { description: "Isi C", eventStartAt: wibInstantOf(6).toISOString() },
    theirs: { description: "Isi B" },
  },
];

describe.skipIf(skipWithoutDatabase)("the main fields, asked again in the write", () => {
  it.each(MAIN_RACES)("asks on the write of $write", async ({ seed, mine, theirs }) => {
    await inRollback(async (tx) => {
      const fixture = await seed(tx);
      const before = await storedCompetition(tx, fixture);
      const racing = withSaveBeforeFirstTransaction(tx, async () => {
        await updateCompetitionDraft(fixture.colleague, fixture.competitionId, theirs, tx);
      });

      const refused = await callRoute(racing, fixture.me, fixture.competitionId, {
        handler: patchMain,
        method: "PATCH",
        path: "",
        body: { ...mine, seenEditedAt: null },
      });

      const after = await storedCompetition(tx, fixture);
      expect({
        code: errorOf(refused).code,
        title: after.title,
        description: after.description,
        eventStartAt: after.eventStartAt,
      }).toEqual({
        code: "competition_changed_by_other",
        title: theirs.title ?? before.title,
        description: theirs.description ?? before.description,
        eventStartAt: before.eventStartAt,
      });
    });
  });

  it("stamps a save that puts back a title a colleague changed during the wait", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      const mainFields = partCaseOf("main_fields");
      const before = await storedCompetition(tx, fixture);
      const colleagueStamps: Date[] = [];
      const racing = withSaveBeforeFirstTransaction(tx, async () => {
        await updateCompetitionDraft(
          fixture.colleague,
          fixture.competitionId,
          { title: "Judul rekan" },
          tx,
        );
        const colleagueStamp = await partRowOf(tx, fixture, mainFields);
        colleagueStamps.push(colleagueStamp!.editedAt);
      });

      const saved = await callRoute(racing, fixture.me, fixture.competitionId, {
        handler: patchMain,
        method: "PATCH",
        path: "",
        body: { title: before.title },
      });

      const stamp = await partRowOf(tx, fixture, mainFields);
      expect(saved.status).toBe(200);
      expect((await storedCompetition(tx, fixture)).title).toBe(before.title);
      expect(colleagueStamps).toHaveLength(1);
      expect(stamp?.editorUserId).toBe(fixture.me);
      expect(stamp!.editedAt.getTime()).toBeGreaterThan(colleagueStamps[0]!.getTime());
    });
  });

  it("asks before the checks that run ahead of the write", async () => {
    await inRollback(async (tx) => {
      const fixture = await seedDraft(tx);
      await saveTitle(tx, fixture.colleague, fixture, "B", null);

      // The mode belongs to the cabang, so the save would otherwise be refused for that.
      const refused = await callRoute(tx, fixture.me, fixture.competitionId, {
        handler: patchMain,
        method: "PATCH",
        path: "",
        body: { mode: "team", seenEditedAt: null },
      });

      expect(errorOf(refused).code).toBe("competition_changed_by_other");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a part whose editor was cleared", () => {
  it("asks the same person after the editor is cleared", async () => {
    await inRollback(async (tx) => {
      const cabangPart = PART_CASES.find((partCase) => partCase.part === "cabang")!;
      const fixture = await seedPart(tx, cabangPart);
      const first = await cabangPart.save(tx, fixture.me, fixture, "B", null);
      expect(first.status).toBe(200);
      await clearEditorOfPart(tx, {
        competitionId: fixture.competitionId,
        part: "cabang",
        scopeId: fixture.competitionId,
      });

      const refused = await cabangPart.save(tx, fixture.me, fixture, "C", null);

      expect(await outcomeOf(tx, fixture, cabangPart, refused)).toEqual(
        refusedWith(cabangPart, "B"),
      );
      expect(errorOf(refused).details).not.toHaveProperty("editorName");
      const reopened = await cabangPart.read(tx, fixture.me, fixture);
      expect(errorOf(refused).details?.editedAt).toBe(editedAtOf(reopened));

      const confirmed = await cabangPart.save(tx, fixture.me, fixture, "C", editedAtOf(reopened));

      expect(confirmed.status).toBe(200);
      expect((await partRowOf(tx, fixture, cabangPart))?.editorUserId).toBe(fixture.me);
    });
  });
});
