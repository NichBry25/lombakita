// @vitest-environment node
//
// The city and the guidebook link of a hosted competition, against a real Postgres, through the real
// routes: the competition PATCH and the publish route. Rows are planted with raw SQL inserts, and the
// one cabang a publishable competition needs goes through the cabang store. Every test runs inside a
// transaction that is always rolled back, so nothing it plants survives.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SQL, TransactionRollbackError, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { AuthenticatedSession } from "@/server/auth/access-core";
import * as schema from "@/server/db/schema";
import { competitions } from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import type { Database } from "@/server/db/client";
import { getCompetitionFieldLabel } from "@/lib/competitions/fields";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Row = Record<string, unknown>;

const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

// In `vi.hoisted` because the routes reach `auth.config.ts`, which calls `getDb()` while this file
// is still initialising.
const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  testRunStarted: false,
}));

const enqueueSpies = vi.hoisted(() => ({
  enqueueCompetitionEdited: vi.fn(),
  enqueueCompetitionCancelled: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  return { ...actual, ...enqueueSpies };
});

const batchSpies = vi.hoisted(() => ({
  recordCabangEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
  recordCompetitionWideEditNotices: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock("@/server/competitions/cabang-edit-notice-batch", () => batchSpies);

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
  const stagedSession = (): AuthenticatedSession => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: { id: routeState.actorUserId, role: "recruiter" },
    } as unknown as AuthenticatedSession;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () => stagedSession(),
    requireSessionRole: async () => stagedSession(),
  };
});

import { PATCH as patchCompetitionRoute } from "@/app/api/v1/competitions/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/publish/route";
import { insertHostedCategory } from "@/server/competitions/hosted-cabang-store";
import { dateAndTimeOf } from "@/server/reposts/repost-category-store";

beforeAll(() => {
  routeState.testRunStarted = true;
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
  for (const spy of Object.values(batchSpies)) {
    spy.mockClear();
  }
});

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

const DAY_MS = 24 * 60 * 60 * 1000;

const rowsOf = async (tx: Tx, query: SQL): Promise<Row[]> =>
  (await tx.execute(query)) as unknown as Row[];

const insertRow = async (tx: Tx, table: string, row: Row): Promise<Row> => {
  const columns = Object.keys(row);
  const columnList = sql.join(
    columns.map((column) => sql.identifier(column)),
    sql`, `,
  );
  const valueList = sql.join(
    columns.map((column) => sql`${row[column]}`),
    sql`, `,
  );
  const rows = await rowsOf(
    tx,
    sql`insert into ${sql.identifier(table)} (${columnList}) values (${valueList}) returning *`,
  );
  return rows[0]!;
};

const isoFromNow = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

type Location = "online" | "offline" | "hybrid";

type SeedOptions = {
  status: "draft" | "published";
  location: Location;
  city: string | null;
};

type Seed = {
  institutionId: string;
  institutionSlug: string;
  ownerId: string;
  competitionId: string;
};

const plantOwnedInstitution = async (
  tx: Tx,
): Promise<{ institutionId: string; institutionSlug: string; ownerId: string }> => {
  const suffix = uniqueSuffix();
  const institution = await insertRow(tx, "institutions", {
    slug: `hosted-location-${suffix}`,
    institution_type: "company",
    display_name: `Hosted Location ${suffix}`,
    verification_status: "verified",
  });
  const owner = await insertRow(tx, "users", {
    email: `hosted_location_${suffix}@example.test`,
    username: `hosted_location_${suffix}`,
    role: "recruiter",
    candidate_verified_at: new Date().toISOString(),
    recruiter_verified_at: new Date().toISOString(),
    recruiter_verification_tier: "elevated",
  });
  await insertRow(tx, "institution_memberships", {
    institution_id: institution.id,
    user_id: owner.id,
    membership_role: "institution_owner",
    status: "active",
  });
  return {
    institutionId: String(institution.id),
    institutionSlug: String(institution.slug),
    ownerId: String(owner.id),
  };
};

const plantCompetitionRow = async (
  tx: Tx,
  institutionId: string,
  options: SeedOptions,
): Promise<string> => {
  const suffix = uniqueSuffix();
  const row = await insertRow(tx, "competitions", {
    institution_id: institutionId,
    slug: `hosted-location-comp-${suffix}`,
    title: `Hosted Location ${suffix}`,
    description: "Deskripsi kompetisi untuk pengujian.",
    mode: "individual",
    location: options.location,
    location_city: options.city,
    audience: sql`'{umum}'::competition_audience[]`,
    status: options.status,
    published_at: options.status === "published" ? new Date().toISOString() : null,
    registration_start_at: isoFromNow(-7 * DAY_MS),
    registration_end_at: isoFromNow(14 * DAY_MS),
    event_start_at: isoFromNow(30 * DAY_MS),
    event_end_at: isoFromNow(31 * DAY_MS),
    result_announcement_at: isoFromNow(40 * DAY_MS),
  });
  return String(row.id);
};

const plantTopicAndContact = async (tx: Tx, competitionId: string): Promise<void> => {
  await insertRow(tx, "competition_topics", {
    competition_id: competitionId,
    topic: "hackathon",
    position: 0,
  });
  await insertRow(tx, "competition_contacts", {
    competition_id: competitionId,
    name: "Budi Santoso",
    phone: "6281234567890",
    role_label: "Ketua panitia",
    sort_order: 0,
  });
};

// The one free cabang a publishable hosted competition holds, built from the planted row.
const plantFirstCabang = async (tx: Tx, competitionId: string): Promise<string> => {
  const [competition] = await tx
    .select()
    .from(competitions)
    .where(eq(competitions.id, competitionId));
  return insertHostedCategory(
    tx,
    competitionId,
    {
      id: null,
      title: competition!.title,
      registrationEnd: dateAndTimeOf(competition!.registrationEndAt, true),
      submissionDeadline: dateAndTimeOf(competition!.eventEndAt, true),
      audience: competition!.audience ?? [],
      mode: competition!.mode,
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: ["hackathon"],
      description: null,
      minimumParticipantEntries: competition!.minimumParticipantEntries,
      groupLink: null,
      resultAnnouncement: dateAndTimeOf(competition!.resultAnnouncementAt, true),
    },
    0,
  );
};

const plantHostedCompetition = async (tx: Tx, options: SeedOptions): Promise<Seed> => {
  const host = await plantOwnedInstitution(tx);
  const competitionId = await plantCompetitionRow(tx, host.institutionId, options);
  await plantTopicAndContact(tx, competitionId);
  await plantFirstCabang(tx, competitionId);
  return { ...host, competitionId };
};

const plantConfirmedRegistration = async (tx: Tx, competitionId: string): Promise<void> => {
  const suffix = uniqueSuffix();
  const candidate = await insertRow(tx, "users", {
    email: `hosted_location_candidate_${suffix}@example.test`,
    username: `hosted_location_candidate_${suffix}`,
    role: "candidate",
    candidate_verified_at: new Date().toISOString(),
  });
  const [cabang] = await rowsOf(
    tx,
    sql`select id from competition_categories where competition_id = ${competitionId} limit 1`,
  );
  await insertRow(tx, "competition_registrations", {
    competition_id: competitionId,
    student_id: candidate.id,
    category_id: cabang!.id,
    registration_type: "individual",
    status: "confirmed",
  });
};

type Answer = { status: number; body: Record<string, unknown> };

const answerOf = async (response: Response): Promise<Answer> => ({
  status: response.status,
  body: (await response.json()) as Record<string, unknown>,
});

const stage = (tx: Tx, actorUserId: string): void => {
  routeState.transaction = tx as unknown as Database;
  routeState.actorUserId = actorUserId;
};

const jsonRequest = (url: string, method: string, actorUserId: string, body?: unknown): Request =>
  new Request(`https://lombakita.test${url}`, {
    method,
    headers: { "content-type": "application/json", "X-Expected-User-Id": actorUserId },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const patchCompetition = async (
  tx: Tx,
  seed: Seed,
  body: Record<string, unknown>,
): Promise<Answer> => {
  stage(tx, seed.ownerId);
  const { competitionId } = seed;
  return answerOf(
    await patchCompetitionRoute(
      jsonRequest(`/api/v1/competitions/${competitionId}`, "PATCH", seed.ownerId, body),
      { params: Promise.resolve({ competitionId }) },
    ),
  );
};

const publishCompetition = async (tx: Tx, seed: Seed): Promise<Answer> => {
  stage(tx, seed.ownerId);
  const { competitionId, institutionSlug } = seed;
  return answerOf(
    await publishRoute(
      jsonRequest(
        `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/publish`,
        "POST",
        seed.ownerId,
      ),
      { params: Promise.resolve({ institutionSlug, competitionId }) },
    ),
  );
};

type ErrorEnvelope = {
  code?: string;
  message?: string;
  details?: { fields?: string[]; blockedFields?: string[]; failures?: { field: string }[] };
};

const errorOf = (answer: Answer): ErrorEnvelope => (answer.body.error ?? {}) as ErrorEnvelope;

const storedOf = async (tx: Tx, competitionId: string): Promise<Row> => {
  const [row] = await rowsOf(
    tx,
    sql`select status, description, location, location_city, guidebook_url from competitions where id = ${competitionId}`,
  );
  return row!;
};

describe.skipIf(skipWithoutDatabase)("the city and guidebook link of a hosted draft", () => {
  it("a draft saves an offline location with a city and a guidebook link", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "online",
        city: null,
      });

      const answer = await patchCompetition(tx, seed, {
        location: "offline",
        locationCity: "Bandung",
        guidebookUrl: "https://example.com/panduan.pdf",
      });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(200);
      expect(stored.location_city).toBe("Bandung");
      expect(stored.guidebook_url).toBe("https://example.com/panduan.pdf");
    });
  });

  it("an online location stores no city", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "online",
        city: null,
      });

      const answer = await patchCompetition(tx, seed, {
        location: "online",
        locationCity: "Bandung",
      });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(200);
      expect(stored.location).toBe("online");
      expect(stored.location_city).toBeNull();
    });
  });

  it("a guidebook link without http is refused", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "online",
        city: null,
      });

      const answer = await patchCompetition(tx, seed, { guidebookUrl: "example.com/panduan" });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(400);
      expect(errorOf(answer).code).toBe("competition_invalid_value");
      expect(errorOf(answer).details?.fields).toEqual(["guidebookUrl"]);
      expect(stored.guidebook_url).toBeNull();
    });
  });

  it("a guidebook link with whitespace or a control character inside it is refused", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "online",
        city: null,
      });

      for (const guidebookUrl of [
        "https://example.com/panduan.pdf\nIni teks lain",
        "https://example.com/pan duan.pdf",
      ]) {
        const answer = await patchCompetition(tx, seed, { guidebookUrl });

        const stored = await storedOf(tx, seed.competitionId);
        expect({
          status: answer.status,
          code: errorOf(answer).code,
          message: errorOf(answer).message,
          fields: errorOf(answer).details?.fields,
          guidebookUrl: stored.guidebook_url,
        }).toEqual({
          status: 400,
          code: "competition_invalid_value",
          message: "guidebookUrl must be an http or https link up to 2048 characters or null",
          fields: ["guidebookUrl"],
          guidebookUrl: null,
        });
      }
    });
  });

  it("a city over 200 characters is refused", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "offline",
        city: "Bandung",
      });

      const answer = await patchCompetition(tx, seed, { locationCity: "K".repeat(201) });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(400);
      expect(errorOf(answer).code).toBe("competition_invalid_value");
      expect(errorOf(answer).details?.fields).toEqual(["locationCity"]);
      expect(stored.location_city).toBe("Bandung");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("publishing a hosted draft by its city", () => {
  it("publishing an offline draft with no city is refused", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "offline",
        city: null,
      });

      const answer = await publishCompetition(tx, seed);

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(422);
      expect(errorOf(answer).code).toBe("competition_publish_validation_failed");
      expect(errorOf(answer).details?.failures?.map((failure) => failure.field)).toEqual([
        "locationCity",
      ]);
      expect(stored.status).toBe("draft");
    });
  });

  it("publishing a hybrid draft with a city goes through", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "hybrid",
        city: "Bandung",
      });

      const answer = await publishCompetition(tx, seed);

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(200);
      expect(stored.status).toBe("published");
    });
  });

  it("publishing an online draft with no city goes through", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "draft",
        location: "online",
        city: null,
      });

      const answer = await publishCompetition(tx, seed);

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(200);
      expect(stored.status).toBe("published");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the city of a published hosted competition", () => {
  it("clearing the city of a published offline competition is refused", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "published",
        location: "offline",
        city: "Bandung",
      });
      await plantConfirmedRegistration(tx, seed.competitionId);

      const answer = await patchCompetition(tx, seed, { locationCity: null });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(422);
      expect(errorOf(answer).code).toBe("competition_city_missing");
      expect(stored.location_city).toBe("Bandung");
    });
  });

  it("changing the city of a published offline competition with registrants is blocked", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "published",
        location: "offline",
        city: "Bandung",
      });
      await plantConfirmedRegistration(tx, seed.competitionId);

      const answer = await patchCompetition(tx, seed, { locationCity: "Jakarta" });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(422);
      expect(errorOf(answer).code).toBe("competition_post_publish_blocked");
      expect(errorOf(answer).details?.blockedFields).toEqual(["locationCity"]);
      expect(stored.location_city).toBe("Bandung");
    });
  });

  it("filling an empty city of a published offline competition notifies", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "published",
        location: "offline",
        city: null,
      });

      const answer = await patchCompetition(tx, seed, { locationCity: "Bandung" });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(200);
      expect(stored.location_city).toBe("Bandung");
      expect(batchSpies.recordCompetitionWideEditNotices).toHaveBeenCalledTimes(1);
      const fields = batchSpies.recordCompetitionWideEditNotices.mock.calls[0]![2] as string[];
      expect(fields.map(getCompetitionFieldLabel)).toEqual(["Kota"]);
    });
  });

  it("an edit that changes only the description of a published offline competition with no city is refused", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "published",
        location: "offline",
        city: null,
      });

      const answer = await patchCompetition(tx, seed, { description: "Deskripsi yang baru." });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(422);
      expect(errorOf(answer).code).toBe("competition_city_missing");
      expect(errorOf(answer).details?.fields).toEqual(["locationCity"]);
      expect(stored.description).toBe("Deskripsi kompetisi untuk pengujian.");
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a host whose trust was removed", () => {
  // Planted directly: staff remove host trust through a screen this file does not touch.
  const plantHostTrustRemoval = async (tx: Tx, userId: string): Promise<void> => {
    await tx.execute(sql`update users set host_trust_removed_at = now() where id = ${userId}`);
  };

  it("cannot change the guidebook link of a published competition", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "published",
        location: "offline",
        city: "Bandung",
      });
      await plantHostTrustRemoval(tx, seed.ownerId);

      const answer = await patchCompetition(tx, seed, {
        guidebookUrl: "https://example.com/panduan.pdf",
      });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(403);
      expect(errorOf(answer).code).toBe("competition_public_edit_blocked_trust_removed");
      expect(errorOf(answer).details?.fields).toEqual(["guidebookUrl"]);
      expect(stored.guidebook_url).toBeNull();
    });
  });

  it("cannot change the city of a published competition", async () => {
    await inRollback(async (tx) => {
      const seed = await plantHostedCompetition(tx, {
        status: "published",
        location: "offline",
        city: "Bandung",
      });
      await plantHostTrustRemoval(tx, seed.ownerId);

      const answer = await patchCompetition(tx, seed, { locationCity: "Jakarta" });

      const stored = await storedOf(tx, seed.competitionId);
      expect(answer.status).toBe(403);
      expect(errorOf(answer).code).toBe("competition_public_edit_blocked_trust_removed");
      expect(errorOf(answer).details?.fields).toEqual(["locationCity"]);
      expect(stored.location_city).toBe("Bandung");
    });
  });
});
