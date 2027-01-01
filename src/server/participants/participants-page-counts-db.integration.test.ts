// @vitest-environment node
//
// ONE COMPETITION, READ IN FIVE WAYS, AGAINST A REAL POSTGRES.
//
// The participants page's service, its filters, the card of the cabang, the two exports and the
// participant list of a connected app read the same competition. Registrations, teams, removals,
// document requests and submissions are made by the product's own routes and services. Accounts,
// display names and the host are inserted directly. The test runs in a transaction that is rolled
// back.

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "candidate" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
}));

const { redisState } = vi.hoisted(() => ({ redisState: { counts: new Map<string, number>() } }));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const spiedEnqueues = Object.fromEntries(
    Object.keys(actual)
      .filter((name) => name.startsWith("enqueue"))
      .map((name) => [name, vi.fn(async () => ({}))]),
  );
  return { ...actual, ...spiedEnqueues };
});

// Object storage has no bucket here. Every stored file answers as a PDF of 1024 bytes.
vi.mock("@/server/storage/r2.client", () => ({
  isR2Available: () => true,
  listObjects: async () => [],
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  readObjectHead: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
  headObject: async () => ({ sizeBytes: 1024, lastModified: new Date() }),
  deleteObject: async () => undefined,
}));

// after() needs the request scope of the framework.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    routeState.scheduled.push(task);
  },
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    assertRuntimeEnv: vi.fn(),
    serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" },
  };
});

vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({
    status: "ready",
    incr: async (key: string) => {
      const count = (redisState.counts.get(key) ?? 0) + 1;
      redisState.counts.set(key, count);
      return count;
    },
    expire: async () => 1,
    ttl: async () => 60,
    get: async () => null,
    set: async () => "OK",
  }),
}));

// The session the person holds in the browser. Null when nobody is signed in.
vi.mock("next-auth", () => ({
  getServerSession: async () =>
    routeState.actorUserId === null
      ? null
      : {
          user: {
            id: routeState.actorUserId,
            role: routeState.actorRole,
            verifiedRoles: [],
            mfaStatus: "satisfied",
            signedInAtMs: Date.now(),
          },
        },
}));

import { GET as registrantsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/registrants/route";
import { GET as submissionsExportRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/export/submissions/route";
import { POST as allowPOST } from "@/app/api/v1/me/connected-apps/route";
import { POST as mcpPOST } from "@/app/mcp/route";
import { POST as tokenPOST } from "@/app/oauth/token/route";
import { storedTextsShownHolding } from "@/lib/accounts/shown-stored-text";
import { logger } from "@/lib/logger";
import { DEIDENTIFIED_DISPLAY_NAME } from "@/server/accounts/deidentified-identity";
import { listCabangDashboardCards } from "@/server/competitions/cabang-dashboard-service";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import { removeParticipant } from "@/server/participants/participant-removal-service";
import {
  listCompetitionParticipants,
  type ParticipantListFilters,
} from "@/server/participants/participant-service";
import { createDocumentRequestsForRegistrations } from "@/server/registration-documents/registration-document-service";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import {
  createOrReplaceSubmission,
  generateSubmissionUploadUrl,
} from "@/server/submissions/submission-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";
import {
  acceptTeamInvitationForUser,
  createTeam,
  inviteTeamMember,
} from "@/server/teams/team-service";
import {
  actAs,
  bindRouteState,
  categoryRowsOf,
  closeFixtureDatabase,
  createHostedDraft,
  DAY_MS,
  hostedCabang,
  inRollback,
  publishHosted,
  seedHost,
  seedUser,
  wibInstantOf,
  type Host,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.clearAllMocks();
  routeState.actorUserId = null;
  routeState.scheduled.length = 0;
  redisState.counts.clear();
  vi.spyOn(logger, "info").mockImplementation(() => {});
  vi.spyOn(logger, "warn").mockImplementation(() => {});
  vi.spyOn(logger, "error").mockImplementation(() => {});
});

const CLIENT = CONNECTED_APP_CLIENTS[0]!;
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

// The access token of the app the host connects through the allow route and the token endpoint.
const connectApp = async (userId: string): Promise<string> => {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT.clientId,
    redirect_uri: CLIENT.redirectUri,
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    state: "state",
  });
  actAs(userId, "recruiter");
  const allowed = await allowPOST(
    new Request("http://localhost/api/v1/me/connected-apps", {
      method: "POST",
      headers: { "content-type": "application/json", "x-expected-user-id": userId },
      body: JSON.stringify({
        query: query.toString(),
        scopes: ["repost_details", "competitions_view"],
      }),
    }),
  );
  expect(allowed.status).toBe(200);
  const { redirectTo } = (await allowed.json()) as { redirectTo: string };
  routeState.actorUserId = null;
  const exchanged = await tokenPOST(
    new Request("http://localhost/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: CLIENT.clientId,
        code: new URL(redirectTo).searchParams.get("code")!,
        redirect_uri: CLIENT.redirectUri,
        code_verifier: VERIFIER,
      }).toString(),
    }),
  );
  expect(exchanged.status).toBe(200);
  const tokens = (await exchanged.json()) as { access_token: string };
  return tokens.access_token;
};

type AppAnswer = {
  total: number;
  counts: Record<string, number>;
  entries: Array<{
    name: { listingText: string };
    status: string;
    removedByHost: boolean;
    submission: boolean;
    documentsMissing: boolean;
    manageUrl: string;
  }>;
};

const askApp = async (token: string, competitionId: string): Promise<AppAnswer> => {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const params = { name: "list_participants", arguments: { competitionId }, _meta: meta };
  const response = await mcpPOST(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "x-forwarded-for": "160.79.104.1",
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": "list_participants",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
    }),
  );
  expect(response.status).toBe(200);
  const { result } = (await response.json()) as {
    result: { isError: boolean; structuredContent: AppAnswer };
  };
  expect(result.isError ?? false).toBe(false);
  return result.structuredContent;
};

// ── The competition ──────────────────────────────────────────────────────────────────────────

type Person = { id: string; username: string };

const seedPerson = async (tx: Database, displayName: string): Promise<Person> => {
  const id = await seedUser(tx, "counts", "candidate");
  await tx.insert(schema.userProfiles).values({ userId: id, displayName });
  const [row] = await tx.select().from(schema.users).where(eq(schema.users.id, id));
  return { id, username: row!.username! };
};

const registrationIdOfRows = async (tx: Database, competitionId: string, userId: string) => {
  const rows = await tx
    .select()
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.studentId, userId));
  const live = rows.filter(
    (row) => row.competitionId === competitionId && row.status !== "cancelled",
  );
  expect(live).toHaveLength(1);
  return live[0]!.id;
};

type Team = { teamId: string; captain: Person; members: Person[] };

const submitTeamOfThree = async (
  tx: Database,
  competitionId: string,
  name: string,
): Promise<Team> => {
  const captain = await seedPerson(tx, `${name} Kapten`);
  const members = [await seedPerson(tx, `${name} Satu`), await seedPerson(tx, `${name} Dua`)];
  const team = await createTeam(captain.id, competitionId, { name }, tx);
  for (const member of members) {
    const invited = { invitedIdentifier: member.username };
    const invitation = await inviteTeamMember(captain.id, team.id, invited, tx);
    await acceptTeamInvitationForUser(invitation.id, member.id, tx);
  }
  await submitTeamRegistration(captain.id, competitionId, team.id, tx);
  return { teamId: team.id, captain, members };
};

const sendFile = async (tx: Database, competitionId: string, sender: Person): Promise<void> => {
  const registrationId = await registrationIdOfRows(tx, competitionId, sender.id);
  // The instant the submission window is open.
  const sentAt = wibInstantOf(20, "11:00");
  const grant = await generateSubmissionUploadUrl(
    competitionId,
    registrationId,
    sender.id,
    { fileName: "karya.pdf", sizeBytes: 1024 },
    tx,
    sentAt,
  );
  await createOrReplaceSubmission(
    competitionId,
    registrationId,
    sender.id,
    { fileKey: grant.fileKey, fileName: "karya.pdf", fileSizeBytes: null },
    tx,
    sentAt,
  );
};

const askDocument = async (
  tx: Database,
  host: Host,
  competitionId: string,
  asked: Person,
): Promise<void> => {
  const registrationId = await registrationIdOfRows(tx, competitionId, asked.id);
  const answer = await createDocumentRequestsForRegistrations(
    host.institutionId,
    competitionId,
    host.ownerId,
    [registrationId],
    { title: "Kartu pelajar", instructions: null, dueAt: new Date(Date.now() + 10 * DAY_MS) },
    tx,
  );
  expect(answer.created).toHaveLength(1);
};

const removeAsHost = async (
  tx: Database,
  host: Host,
  competitionId: string,
  person: Person,
): Promise<void> => {
  const registrationId = await registrationIdOfRows(tx, competitionId, person.id);
  await removeParticipant(
    {
      actorUserId: host.ownerId,
      institutionId: host.institutionId,
      competitionId,
      registrationId,
      reason: "Data tidak sesuai ketentuan lomba.",
      confirmWholeTeam: false,
      newCaptainUserId: null,
      now: new Date(),
    },
    tx,
  );
};

type Scene = { host: Host; competitionId: string; categoryId: string };

// Seven entries: a person who registered again, a cancelled team, a team with a member removed, a
// team whose member sent the file, a removed person, a team that registered again over an open
// request, and a person with an open request.
const buildCompetition = async (tx: Database): Promise<Scene> => {
  const host = await seedHost(tx);
  const competitionId = await createHostedDraft(tx, host);
  await publishHosted(tx, host, competitionId, [
    hostedCabang("Esai", { mode: "both", minTeamSize: null, maxTeamSize: 3 }),
  ]);
  const [cabang] = await categoryRowsOf(tx, competitionId);

  const rina = await seedPerson(tx, "Rina Ulang");
  const first = await createIndividualRegistration(rina.id, competitionId, tx);
  await cancelRegistration(rina.id, competitionId, first.id, "uji", tx);
  await createIndividualRegistration(rina.id, competitionId, tx);
  await sendFile(tx, competitionId, rina);

  const dropped = await submitTeamOfThree(tx, competitionId, "Tim Batal");
  await cancelTeamRegistration(dropped.captain.id, competitionId, dropped.teamId, "uji", tx);

  const shrunk = await submitTeamOfThree(tx, competitionId, "Tim Kurang");
  await removeAsHost(tx, host, competitionId, shrunk.members[0]!);

  const worked = await submitTeamOfThree(tx, competitionId, "Tim Karya");
  await sendFile(tx, competitionId, worked.members[0]!);

  const removed = await seedPerson(tx, "Dikeluarkan");
  await createIndividualRegistration(removed.id, competitionId, tx);
  await removeAsHost(tx, host, competitionId, removed);

  const again = await submitTeamOfThree(tx, competitionId, "Tim Ulang");
  await askDocument(tx, host, competitionId, again.members[0]!);
  await cancelTeamRegistration(again.captain.id, competitionId, again.teamId, "uji", tx);
  await submitTeamRegistration(again.captain.id, competitionId, again.teamId, tx);

  const waiting = await seedPerson(tx, "Menunggu Berkas");
  await createIndividualRegistration(waiting.id, competitionId, tx);
  await askDocument(tx, host, competitionId, waiting);

  return { host, competitionId, categoryId: cabang!.id };
};

// ── Readers ──────────────────────────────────────────────────────────────────────────────────

const listOnSite = (tx: Database, scene: Scene, filters: ParticipantListFilters) =>
  listCompetitionParticipants(
    scene.host.institutionId,
    scene.host.ownerId,
    scene.competitionId,
    filters,
    tx,
  );

type ListedRows = Awaited<ReturnType<typeof listOnSite>>["participants"];

const namesOfRows = (rows: ListedRows): string[] =>
  rows.map((row) => row.team?.teamName ?? row.candidate?.displayName ?? "").sort();

// Each line of an export as one cell for each header.
const exportLines = async (
  scene: Scene,
  route: typeof registrantsExportRoute,
): Promise<Array<Record<string, string>>> => {
  actAs(scene.host.ownerId, "recruiter");
  const params = {
    institutionSlug: scene.host.institutionSlug,
    competitionId: scene.competitionId,
  };
  const response = await route(new Request("http://localhost/export"), {
    params: Promise.resolve(params),
  });
  expect(response.status).toBe(200);
  const [header, ...lines] = (await response.text()).replace(/^\uFEFF/, "").split("\n");
  const columns = header!.split(",");
  return lines.map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(columns.map((column, index) => [column, cells[index]!]));
  });
};

// The entries that are confirmed, with what each reader says of their file and their documents.
const CONFIRMED_ENTRIES = [
  { name: "Menunggu Berkas", submission: false, documentStatus: "missing" },
  { name: "Rina Ulang", submission: true, documentStatus: "none" },
  { name: "Tim Karya", submission: true, documentStatus: "none" },
  { name: "Tim Kurang", submission: false, documentStatus: "none" },
  { name: "Tim Ulang", submission: false, documentStatus: "none" },
];

describe.skipIf(skipWithoutDatabase)("the numbers of one competition", () => {
  it("the page, the filter, the card, the export and Claude agree on one competition", async () => {
    await inRollback(async (tx) => {
      const scene = await buildCompetition(tx);
      const token = await connectApp(scene.host.ownerId);

      const page = await listOnSite(tx, scene, {});
      const confirmed = await listOnSite(tx, scene, { status: "confirmed" });
      const cancelled = await listOnSite(tx, scene, { status: "cancelled" });
      const missing = await listOnSite(tx, scene, { documents: "missing" });
      const [card] = await listCabangDashboardCards(scene.competitionId, tx);
      const registrants = await exportLines(scene, registrantsExportRoute);
      const submissions = await exportLines(scene, submissionsExportRoute);
      routeState.actorUserId = null;
      const app = await askApp(token, scene.competitionId);

      // All, confirmed, cancelled and removed.
      expect(page.counts).toMatchObject({ total: 7, confirmed: 5, cancelled: 1, removed: 1 });
      expect(page.pagination.totalCount).toBe(7);
      expect(confirmed.pagination.totalCount).toBe(5);
      expect(namesOfRows(cancelled.participants)).toEqual(["Dikeluarkan", "Tim Batal"]);
      expect(app.total).toBe(7);
      expect(app.counts).toEqual({ confirmed: 5, cancelled: 1, removed: 1 });

      // With a submission.
      expect(page.counts.withSubmissions).toBe(2);
      const rowsWithWork = page.participants.filter((row) => row.submission !== null);
      expect(namesOfRows(rowsWithWork)).toEqual(["Rina Ulang", "Tim Karya"]);
      const appWithWork = app.entries.filter((entry) => entry.submission);
      expect(appWithWork.map((entry) => entry.name.listingText).sort()).toEqual([
        "Rina Ulang",
        "Tim Karya",
      ]);
      expect(submissions.map((line) => line.participant_name).sort()).toEqual([
        "Rina Ulang",
        "Tim Karya Kapten",
      ]);

      // Confirmed and missing files on the card.
      expect(card!.entrantCount).toBe(5);
      expect(card!.missingDocumentCount).toBe(1);

      // Missing files in the filter and in Claude.
      expect(namesOfRows(missing.participants)).toEqual(["Menunggu Berkas"]);
      const appMissing = app.entries.filter((entry) => entry.documentsMissing);
      expect(appMissing.map((entry) => entry.name.listingText)).toEqual(["Menunggu Berkas"]);

      // Each confirmed entry, on the captain's or the person's line of the registrants export.
      const appConfirmed = app.entries.filter((entry) => entry.status === "confirmed");
      expect(appConfirmed.map((entry) => entry.name.listingText).sort()).toEqual(
        CONFIRMED_ENTRIES.map((entry) => entry.name),
      );
      for (const expected of CONFIRMED_ENTRIES) {
        const entry = appConfirmed.find((each) => each.name.listingText === expected.name)!;
        const registrationId = entry.manageUrl.split("/").pop();
        const line = registrants.find((each) => each.registration_id === registrationId);
        expect([line?.has_submission, line?.document_status], expected.name).toEqual([
          String(expected.submission),
          expected.documentStatus,
        ]);
        expect([entry.submission, entry.documentsMissing], expected.name).toEqual([
          expected.submission,
          expected.documentStatus === "missing",
        ]);
      }
    });
  });
});

// Two competitions of one host, each with an entry of a deleted account. The first also holds the
// entry of a person who has an account.
const buildCompetitionsWithDeletedAccounts = async (tx: Database) => {
  const host = await seedHost(tx);
  const publishCompetition = async (): Promise<string> => {
    const competitionId = await createHostedDraft(tx, host);
    await publishHosted(tx, host, competitionId, [
      hostedCabang("Esai", { mode: "individual", minTeamSize: null, maxTeamSize: null }),
    ]);
    return competitionId;
  };
  const enter = async (competitionId: string, displayName: string): Promise<string> => {
    const person = await seedPerson(tx, displayName);
    const registration = await createIndividualRegistration(person.id, competitionId, tx);
    return registration.id;
  };

  const competitionId = await publishCompetition();
  const deletedRegistrationId = await enter(competitionId, DEIDENTIFIED_DISPLAY_NAME);
  await enter(competitionId, "Rina Tetap");
  const otherCompetitionId = await publishCompetition();
  await enter(otherCompetitionId, DEIDENTIFIED_DISPLAY_NAME);

  return { scene: { host, competitionId, categoryId: "" }, deletedRegistrationId };
};

describe.skipIf(skipWithoutDatabase)("the participant search of an English page", () => {
  it("finds the entry of a deleted account in this competition only", async () => {
    await inRollback(async (tx) => {
      const { scene, deletedRegistrationId } = await buildCompetitionsWithDeletedAccounts(tx);
      const typed = "Deleted account";
      const candidateNamesNamedByText = storedTextsShownHolding(
        typed,
        [DEIDENTIFIED_DISPLAY_NAME],
        "en",
      );

      const found = await listOnSite(tx, scene, { q: typed, candidateNamesNamedByText });

      expect(found.participants.map((row) => row.registrationId)).toEqual([deletedRegistrationId]);
      expect(found.pagination.totalCount).toBe(1);
    });
  });

  it("finds the team whose captain is a deleted account", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createHostedDraft(tx, host);
      await publishHosted(tx, host, competitionId, [
        hostedCabang("Esai", { mode: "team", minTeamSize: 2, maxTeamSize: 3 }),
      ]);
      const orphaned = await submitTeamOfThree(tx, competitionId, "Tim Lama");
      await submitTeamOfThree(tx, competitionId, "Tim Tetap");
      await tx
        .update(schema.userProfiles)
        .set({ displayName: DEIDENTIFIED_DISPLAY_NAME })
        .where(eq(schema.userProfiles.userId, orphaned.captain.id));
      const typed = "Deleted account";
      const candidateNamesNamedByText = storedTextsShownHolding(
        typed,
        [DEIDENTIFIED_DISPLAY_NAME],
        "en",
      );

      const scene = { host, competitionId, categoryId: "" };
      const found = await listOnSite(tx, scene, { q: typed, candidateNamesNamedByText });

      expect(namesOfRows(found.participants)).toEqual(["Tim Lama"]);
      expect(found.pagination.totalCount).toBe(1);
    });
  });
});
