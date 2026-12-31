// Test-only. Rows made through the production routes, for the database tests of the public reads.
// The test file that imports this mocks the session, storage, queue and database modules, and hands
// over the state its mocks read with bindRouteState. Every test runs in a transaction that is
// rolled back.

import { randomInt, randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect } from "vitest";
import { PATCH as workspaceProfileRoute } from "@/app/api/v1/institutions/[institutionSlug]/profile/route";
import { POST as publishHostedRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { PUT as putCategoriesRoute } from "@/app/api/v1/competitions/[competitionId]/categories/route";
import { PUT as putPrizesRoute } from "@/app/api/v1/competitions/[competitionId]/prizes/route";
import { PUT as putRoundsRoute } from "@/app/api/v1/competitions/[competitionId]/rounds/route";
import { POST as claimRoute } from "@/app/api/v1/reposts/[competitionId]/claims/route";
import { POST as decideClaimRoute } from "@/app/api/platform-ops/reposts/claims/[claimId]/route";
import { POST as createStaffRepostRoute } from "@/app/api/platform-ops/reposts/route";
import { POST as publishStaffRepostRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import type { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import type { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import type { AppRole } from "@/lib/access/roles";
import { formatRupiah } from "@/lib/finance/payment-display";
import { setCompetitionEligibilityForEditor } from "@/server/competitions/competition-eligibility-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import {
  createCompetitionDraft,
  updateCompetitionDraft,
} from "@/server/competitions/competition-service";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";
import { shownFeeTermsOf } from "@/server/testing/shown-fee-terms";

export type RouteState = {
  transaction: Database | null;
  actorUserId: string | null;
  actorRole: string;
  storedObjects: Map<string, { sizeBytes: number; contentType: string | null }>;
  scheduled: Array<() => unknown>;
};

let routeState: RouteState;

export const bindRouteState = (state: RouteState): void => {
  routeState = state;
};

export const closeFixtureDatabase = async (): Promise<void> => {
  await client?.end();
};

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export const inRollback = async (test: (tx: Database) => Promise<void>): Promise<void> => {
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

export const freshPart = (): string => randomUUID().slice(0, 8);

// A unique part with no digit, for a word that a repost's hidden description can be searched by and
// for a title that no digit search can hit by chance.
export const freshLetters = (): string =>
  freshPart().replace(/\d/g, (digit) => "ghijklmnop".charAt(Number(digit)));

export const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

export const yesterdayInWib = (): string =>
  new Date(Date.now() + WIB_OFFSET_MS - DAY_MS).toISOString().slice(0, 10);

export type Body = Record<string, unknown>;

// Planted directly: no sign-up path creates these accounts here.
export const seedUser = async (tx: Database, label: string, role: AppRole): Promise<string> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `openapi_${label}_${suffix}@example.test`,
      username: `openapi_${label}_${suffix}`,
      role,
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
      ...(role === "recruiter"
        ? { recruiterVerifiedAt: new Date(), recruiterVerificationTier: "elevated" as const }
        : {}),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

export const actAs = (userId: string, role: AppRole): void => {
  routeState.actorUserId = userId;
  routeState.actorRole = role;
};

export const competitionRowOf = async (tx: Database, competitionId: string) => {
  const [row] = await tx
    .select()
    .from(schema.competitions)
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No competition row");
  return row;
};

export const categoryRowsOf = (tx: Database, competitionId: string) =>
  tx
    .select()
    .from(schema.competitionCategories)
    .where(eq(schema.competitionCategories.competitionId, competitionId))
    .orderBy(asc(schema.competitionCategories.position));

export const institutionSlugOf = async (tx: Database, competitionId: string): Promise<string> => {
  const [row] = await tx
    .select({ slug: schema.institutions.slug })
    .from(schema.competitions)
    .innerJoin(schema.institutions, eq(schema.institutions.id, schema.competitions.institutionId))
    .where(eq(schema.competitions.id, competitionId));
  if (!row) throw new Error("No institution row");
  return row.slug;
};

export type Reply = {
  status: number;
  body: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export const reply = async (response: Response): Promise<Reply> => {
  for (const task of routeState.scheduled.splice(0)) await task();
  const body = (await response.json()) as Reply["body"];
  return { status: response.status, body };
};

export const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/v1/competitions", {
    method,
    headers: {
      "content-type": "application/json",
      "x-expected-user-id": routeState.actorUserId ?? "",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

export const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

export const repostCabang = (title: string, overrides: Body = {}): Body => ({
  title,
  registrationEnd: { date: futureDate(20), time: null },
  audience: ["mahasiswa"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 4,
  feeState: "stated",
  feeBasis: "per_team",
  feeWaves: [{ amount: 75000, endsOn: null }],
  topics: ["business"],
  ...overrides,
});

export const notStatedFeeCabang = (): Body => ({
  title: "Cabang Terbuka",
  registrationEnd: { date: futureDate(3), time: null },
  audience: ["umum"],
  feeState: "not_stated",
  topics: ["olympiad"],
});

// The values of `onEachCabang` stand on every cabang, and a value a cabang holds itself is kept.
export const repostFields = (overrides: Body = {}, onEachCabang: Body = {}): Body => {
  const { categories = [repostCabang("Cabang Rencana Bisnis"), notStatedFeeCabang()], ...lomba } =
    overrides;
  const shared = {
    registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
    location: "online",
    ...onEachCabang,
  };
  return {
    title: `Lomba Uji API ${freshPart()}`,
    organizerDisplayName: "Himpunan Uji",
    sourcePlatform: "instagram",
    sourceAccount: "@himpunanuji",
    originalPostUrl: `https://instagram.com/p/${freshPart()}`,
    ...lomba,
    categories: (categories as Body[]).map((cabang) => ({ ...shared, ...cabang })),
  };
};

export const stageStaff = async (tx: Database): Promise<string> => {
  const staffId = await seedUser(tx, "staff", "platform_ops");
  actAs(staffId, "platform_ops");
  return staffId;
};

export const createStaffRepostDraft = async (tx: Database, body: Body): Promise<string> => {
  await stageStaff(tx);
  const request = jsonRequest("POST", asSentByRepostForm(body));
  const created = await reply(await createStaffRepostRoute(request));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

export const publishStaffRepost = async (competitionId: string): Promise<void> => {
  const published = await reply(
    await publishStaffRepostRoute(jsonRequest("POST"), paramsOf(competitionId)),
  );
  expect(published.status).toBe(200);
};

export const publishedStaffRepost = async (tx: Database, body: Body = repostFields()) => {
  const competitionId = await createStaffRepostDraft(tx, body);
  await publishStaffRepost(competitionId);
  return competitionId;
};

export type ImageRoutes = {
  upload: typeof staffImageUploadRoute;
  attach: typeof staffAttachImageRoute;
};

// Grants, stores and attaches one poster through the routes, and returns its storage key.
export const attachPoster = async (competitionId: string, routes: ImageRoutes): Promise<string> => {
  const upload = { mimeType: "image/png", sizeBytes: 2000 };
  const grant = await reply(
    await routes.upload(jsonRequest("POST", upload), paramsOf(competitionId)),
  );
  expect(grant.status).toBe(201);
  routeState.storedObjects.set(grant.body.fileKey, { sizeBytes: 2000, contentType: "image/png" });
  const attached = await reply(
    await routes.attach(
      jsonRequest("POST", { fileKey: grant.body.fileKey }),
      paramsOf(competitionId),
    ),
  );
  expect(attached.status).toBe(201);
  return grant.body.fileKey;
};

export type HiddenNumbers = {
  offDayFee: number;
  firstPrize: number;
  minTeamSize: number;
  maxTeamSize: number;
  minimumEntries: number;
};

export type HiddenDays = { submissionDeadline: number; resultDate: number };

const HIDDEN_BODY_PRIZE_TOTAL = 9_876_543;

// The two prize rows the open read makes from the amounts of the first hidden cabang.
export const prizeRowsOfAmounts = (firstPrize: number) =>
  [
    { title: "Juara 1", amount: firstPrize },
    { title: "Total hadiah", amount: HIDDEN_BODY_PRIZE_TOTAL },
  ].map(({ title, amount }) => ({
    rankLabel: null,
    title,
    description: formatRupiah(amount, "IDR"),
    cashAmount: null,
    isCertificate: false,
  }));

export const hiddenTexts = (label: string) => {
  const part = `${label}${freshPart()}`;
  // Without its leading 0, so that the +62 spelling of the number holds it too.
  const howToRegisterNumber = `81388${String(randomInt(1_000_000)).padStart(6, "0")}`;
  return {
    description: `rahasiadeskripsi${part}`,
    cabangDescription: `rahasiacabang${part}`,
    registrationUrl: `https://lomba.example/daftar/rahasia-${part}`,
    howToRegister: `Cara mendaftar rahasia ${part}: hubungi 0${howToRegisterNumber}`,
    howToRegisterNumber,
    organizerWebsiteUrl: `https://situs.example/rahasia-${part}`,
    originalPostUrl: `https://instagram.com/p/rahasia-${part}`,
    guidebookName: `Panduan rahasia ${part}`,
    guidebookUrl: `https://panduan.example/rahasia-${part}`,
    contactName: `Kontak Rahasia ${part}`,
    sourceAccount: `@akun${part}`,
  };
};

export const hiddenRepostBody = (
  texts: ReturnType<typeof hiddenTexts>,
  numbers: HiddenNumbers,
  days: HiddenDays,
  contactPhone: string,
): Body =>
  repostFields(
    {
      organizerWebsiteUrl: texts.organizerWebsiteUrl,
      originalPostUrl: texts.originalPostUrl,
      sourceAccount: texts.sourceAccount,
      contacts: [{ name: texts.contactName, phone: contactPhone, roleLabel: "Ketua" }],
      guidebooks: [{ name: texts.guidebookName, url: texts.guidebookUrl, fileId: null }],
      stages: [],
      categories: [
        repostCabang("Cabang Rahasia", {
          description: texts.cabangDescription,
          registrationInstructions: texts.howToRegister,
          submissionDeadline: { date: futureDate(days.submissionDeadline), time: null },
          minTeamSize: numbers.minTeamSize,
          maxTeamSize: numbers.maxTeamSize,
          feeWaves: [
            { amount: numbers.offDayFee, endsOn: yesterdayInWib(), name: null },
            { amount: 75000, endsOn: null, name: null },
          ],
          prizes: [
            { title: "Juara 1", description: formatRupiah(numbers.firstPrize, "IDR") },
            { title: "Total hadiah", description: formatRupiah(HIDDEN_BODY_PRIZE_TOTAL, "IDR") },
          ],
        }),
        notStatedFeeCabang(),
      ],
    },
    {
      description: texts.description,
      registrationUrl: texts.registrationUrl,
      resultAnnouncementDate: futureDate(days.resultDate),
    },
  );

// Planted directly: no repost route stores a minimum of entries. A repost holds no prize title at
// all, because the database refuses a prize row on one.
export const plantMinimumEntries = async (
  tx: Database,
  competitionId: string,
  minimumEntries: number,
): Promise<void> => {
  const [first] = await categoryRowsOf(tx, competitionId);
  await tx
    .update(schema.competitionCategories)
    .set({ minimumParticipantEntries: minimumEntries })
    .where(eq(schema.competitionCategories.id, first!.id));
};

export const storedDatesOf = async (tx: Database, competitionId: string): Promise<string[]> => {
  const row = await competitionRowOf(tx, competitionId);
  const [first] = await categoryRowsOf(tx, competitionId);
  return [row.resultAnnouncementAt!.toISOString(), first!.submissionDeadlineAt!.toISOString()];
};

export const expectAbsent = (body: object, texts: string[], numbers: number[]): void => {
  const json = JSON.stringify(body);
  for (const text of texts) expect(json).not.toContain(text);
  for (const value of numbers) expect(json).not.toMatch(new RegExp(`[:\\[,]${value}[,}\\]]`));
};

// Planted directly: an organiser account with a confirmed organisation email and the workspace it
// owns.
export const seedOrganizer = async (tx: Database, workspaceName: string) => {
  const userId = await seedUser(tx, "organizer", "candidate");
  await tx.insert(schema.hostOrganizationEmails).values({
    userId,
    email: `pengurus_${freshPart()}@himpunan.example`,
    domain: "himpunan.example",
    confirmedAt: new Date(),
  });
  const [workspace] = await tx
    .insert(schema.institutions)
    .values({
      displayName: workspaceName,
      slug: `ruang-${freshPart()}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id, slug: schema.institutions.slug });
  await tx
    .insert(schema.institutionMemberships)
    .values({ institutionId: workspace!.id, userId, membershipRole: "institution_owner" });
  return { userId, workspaceId: workspace!.id, workspaceSlug: workspace!.slug };
};

export const moveIntoWorkspace = async (
  tx: Database,
  competitionId: string,
  organizer: { userId: string; workspaceId: string },
): Promise<void> => {
  actAs(organizer.userId, "candidate");
  const claim = {
    method: "staff_check",
    claimAction: "move",
    targetInstitutionId: organizer.workspaceId,
  };
  const filed = await reply(await claimRoute(jsonRequest("POST", claim), paramsOf(competitionId)));
  expect(filed.body.outcome).toBe("pending");
  await stageStaff(tx);
  const decided = await reply(
    await decideClaimRoute(jsonRequest("POST", { action: "approve", note: null }), {
      params: Promise.resolve({ claimId: filed.body.claimId }),
    }),
  );
  expect(decided.status).toBe(200);
};

export const writeWorkspaceProfile = async (
  organizer: { userId: string; workspaceSlug: string },
  profile: Body,
): Promise<void> => {
  actAs(organizer.userId, "candidate");
  const saved = await reply(
    await workspaceProfileRoute(jsonRequest("PATCH", profile), {
      params: Promise.resolve({ institutionSlug: organizer.workspaceSlug }),
    }),
  );
  expect(saved.status).toBe(200);
};

// Every date of a hosted competition is counted from one day 90 days ahead.
export const BASE_DATE = new Date(Date.now() + 90 * DAY_MS + WIB_OFFSET_MS)
  .toISOString()
  .slice(0, 10);

export const dateAfter = (days: number): string =>
  new Date(new Date(`${BASE_DATE}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

export const wibInstantOf = (days: number, time: string): Date =>
  new Date(`${dateAfter(days)}T${time}:00+07:00`);

export type Host = { ownerId: string; institutionId: string; institutionSlug: string };

// Planted directly: a verified institution with payment instructions and a fee rule in force.
export const seedHost = async (tx: Database): Promise<Host> => {
  const id = freshPart();
  const ownerId = await seedUser(tx, "owner", "recruiter");
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `openapi-inst-${id}`,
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
  await tx.insert(schema.institutionPaymentInstructions).values({
    institutionId: institution!.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
  await tx.insert(schema.financeFeeRules).values({
    institutionId: institution!.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
  return { ownerId, institutionId: institution!.id, institutionSlug: institution!.slug };
};

export const hostedCabang = (title: string, overrides: Body = {}): Body => ({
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

export const paidCabang = (title: string, overrides: Body = {}): Body =>
  hostedCabang(title, {
    feeState: "stated",
    feeWaves: [{ amount: 50_000, endsOn: null }],
    ...overrides,
  });

export type HostedContact = { name: string; phone: string };

export const createHostedDraft = async (
  tx: Database,
  host: Host,
  contact: HostedContact = { name: "Panitia Uji", phone: "081234567890" },
  minimumParticipantEntries: number | null = null,
  title: string = `Olimpiade Uji API ${freshPart()}`,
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
      minimumParticipantEntries,
    },
    tx,
  );
  await updateCompetitionDraft(host.ownerId, draft.id, { location: "online" }, tx);
  await setCompetitionEligibilityForEditor(host.ownerId, draft.id, { audience: ["umum"] }, tx);
  await replaceCompetitionContactsForEditor(
    host.ownerId,
    draft.id,
    { contacts: [{ ...contact, roleLabel: "Panitia" }] },
    tx,
  );
  return draft.id;
};

// Saves the cabang over the one a draft starts with, then publishes.
export const publishHosted = async (
  tx: Database,
  host: Host,
  competitionId: string,
  cabang: Body[],
): Promise<void> => {
  const [first] = await categoryRowsOf(tx, competitionId);
  const [head, ...rest] = cabang;
  actAs(host.ownerId, "recruiter");
  const categories = [{ id: first!.id, ...head }, ...rest];
  const saved = await reply(
    await putCategoriesRoute(jsonRequest("PUT", { categories }), paramsOf(competitionId)),
  );
  expect(saved.status).toBe(200);
  const shownTerms = await shownFeeTermsOf(tx, host.institutionId, competitionId);
  const published = await reply(
    await publishHostedRoute(
      jsonRequest("POST", { feeDisclosureAcknowledged: true, ...shownTerms }),
      {
        params: Promise.resolve({ institutionSlug: host.institutionSlug, competitionId }),
      },
    ),
  );
  expect(published.status).toBe(200);
};

// Saves the rounds of a hosted competition and the prizes of its first cabang through the routes.
export const saveRoundsAndPrizes = async (
  tx: Database,
  host: Host,
  competitionId: string,
  rounds: Body[],
  prizes: Body[],
): Promise<void> => {
  actAs(host.ownerId, "recruiter");
  const savedRounds = await reply(
    await putRoundsRoute(jsonRequest("PUT", { rounds }), paramsOf(competitionId)),
  );
  expect(savedRounds.status).toBe(200);
  const [first] = await categoryRowsOf(tx, competitionId);
  const savedPrizes = await reply(
    await putPrizesRoute(
      jsonRequest("PUT", { categoryId: first!.id, prizes }),
      paramsOf(competitionId),
    ),
  );
  expect(savedPrizes.status).toBe(200);
};

export const publishedHosted = async (
  tx: Database,
  cabang: Body[] = [hostedCabang("Esai")],
  contact?: HostedContact,
) => {
  const host = await seedHost(tx);
  const competitionId = await createHostedDraft(tx, host, contact);
  await publishHosted(tx, host, competitionId, cabang);
  return { host, competitionId };
};
