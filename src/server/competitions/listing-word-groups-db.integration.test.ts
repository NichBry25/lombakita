// @vitest-environment node
//
// A search by a word of the other language, against real rows. The site's search is read through
// listPublicCompetitions and the search for programs through the open route's GET. Competitions are
// made through the production routes. Rows are planted directly for a value no route can store
// and for the many rows of the cost test. Every test runs in a transaction that is rolled back.

import { TransactionRollbackError, eq, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readSearchTerms, splitSearchWords } from "@/lib/competitions/search-word-groups";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
}));

const searchServer = vi.hoisted(() => ({ search: vi.fn() }));

vi.mock("@/server/search/availability", () => ({ isMeilisearchAvailable: () => true }));

vi.mock("@/server/search/client", () => ({
  getMeilisearchClient: () => ({ index: () => ({ search: searchServer.search }) }),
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
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  deleteObject: async () => undefined,
}));

// after() needs the request scope of the framework. Its tasks are held here and run once the route
// has answered, as the framework runs them.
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

vi.mock("@/server/redis/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/redis/rate-limit")>()),
  checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
}));

vi.mock("@/server/auth/session", async (importOriginal) => {
  const stagedSession = (): AuthenticatedSession => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    return {
      user: {
        id: routeState.actorUserId,
        role: routeState.actorRole,
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
  };
  return {
    ...(await importOriginal<typeof import("@/server/auth/session")>()),
    requireAuthenticatedSession: async () => stagedSession(),
    requireSessionRole: async (allowedRoles: readonly AppRole[]) =>
      assertSessionRole(stagedSession(), allowedRoles),
  };
});

import { GET as searchGET } from "@/app/api/open/v1/competitions/route";
import { POST as takedownStaffRepostRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as reportRoute } from "@/app/api/v1/competitions/[competitionId]/reports/route";
import { POST as freezeRoute } from "@/app/api/platform-ops/competitions/[competitionId]/freeze/route";
import { listPublicCompetitions } from "@/server/competitions/competition-public-service";
import { updateCompetitionDraft } from "@/server/competitions/competition-service";
import {
  type Body,
  type Host,
  actAs,
  bindRouteState,
  closeFixtureDatabase,
  competitionRowOf,
  createHostedDraft,
  freshLetters,
  freshPart,
  hostedCabang,
  inRollback,
  institutionSlugOf,
  jsonRequest,
  paramsOf,
  publishHosted,
  publishedStaffRepost,
  reply,
  repostCabang,
  repostFields,
  seedHost,
  seedUser,
  stageStaff,
} from "@/server/testing/open-competition-fixtures";
import { plantUnmovedRepost } from "@/server/testing/repost-cabang-seed";

bindRouteState(routeState);
afterAll(closeFixtureDatabase);

beforeEach(() => {
  vi.clearAllMocks();
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.actorRole = "platform_ops";
  routeState.storedObjects.clear();
  routeState.scheduled.length = 0;
});

const publishedTitled = async (
  tx: Database,
  host: Host,
  title: string,
  cabangTitle = "Umum",
): Promise<string> => {
  const competitionId = await createHostedDraft(tx, host, undefined, null, title);
  await publishHosted(tx, host, competitionId, [hostedCabang(cabangTitle)]);
  return competitionId;
};

const publishedRepost = (tx: Database, lomba: Body = {}, cabang: Body = {}): Promise<string> =>
  publishedStaffRepost(
    tx,
    repostFields({
      title: `Ajang ${freshLetters()}`,
      categories: [repostCabang("Cabang Utama", cabang)],
      ...lomba,
    }),
  );

const siteFoundIds = async (tx: Database, institutionSlug: string, q: string) => {
  const result = await listPublicCompetitions({ q, institutionSlug, limit: 50 }, tx);
  expect(result.meta.searchEngine).toBe("db");
  return result.data.map((item) => item.id).sort();
};

const programFoundSlugs = async (institutionSlug: string, q: string): Promise<string[]> => {
  const query = new URLSearchParams({ q, institutionSlug, limit: "50" });
  const address = `http://localhost/api/open/v1/competitions?${query}`;
  const answer = await reply(await searchGET(new Request(address)));
  expect(answer.status).toBe(200);
  return answer.body.data.map((item: { slug: string }) => item.slug);
};

// Whether each of the two searches lists the competition for the query.
const foundBy = async (tx: Database, competitionId: string, q: string) => {
  const institutionSlug = await institutionSlugOf(tx, competitionId);
  const { slug } = await competitionRowOf(tx, competitionId);
  const siteIds = await siteFoundIds(tx, institutionSlug, q);
  const programSlugs = await programFoundSlugs(institutionSlug, q);
  return { site: siteIds.includes(competitionId), program: programSlugs.includes(slug) };
};

const FOUND_BY_BOTH = { site: true, program: true };
const FOUND_BY_NEITHER = { site: false, program: false };

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("a search by a word of the other language", () => {
  it("finds the titles of both languages on the site without asking the search server", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const lombaDebat = await publishedTitled(tx, host, `Lomba Debat ${mark}`);
      const debatNasional = await publishedTitled(tx, host, `Debat Nasional ${mark}`);
      const nationalDebate = await publishedTitled(tx, host, `National Debate ${mark}`);
      const esaiNasional = await publishedTitled(tx, host, `Lomba Esai Nasional ${mark}`);
      await publishedTitled(tx, host, `Lomba Esai Daerah ${mark}`);
      const lombaHukum = await publishedTitled(tx, host, `Lomba Hukum ${mark}`);
      const lawan = await publishedTitled(tx, host, `Lawan Tanding ${mark}`);
      const seniDigital = await publishedTitled(tx, host, `Seni Digital ${mark}`);
      const byCabang = await publishedTitled(tx, host, `Ajang ${mark}`, "Debat");
      const found = (q: string) => siteFoundIds(tx, host.institutionSlug, q);
      const debates = [lombaDebat, debatNasional, nationalDebate, byCabang].sort();

      expect(await found("debate")).toEqual(debates);
      expect(await found("debate,")).toEqual(debates);
      expect(await found("debate competition")).toEqual(debates);
      expect(await found("debat")).toEqual(debates);
      expect(await found("national essay")).toEqual([esaiNasional]);
      expect(await found("law")).toEqual([lombaHukum, lawan].sort());
      expect(await found("hukum")).toEqual([lombaHukum]);
      expect(await found("digital art")).toEqual([seniDigital]);
      expect(searchServer.search).not.toHaveBeenCalled();
    });
  });

  it("finds a repost by the organiser it names", async () => {
    await inRollback(async (tx) => {
      const organizerDisplayName = `Himpunan Debat ${freshLetters()}`;
      const competitionId = await publishedRepost(tx, { organizerDisplayName });

      expect(await foundBy(tx, competitionId, "debate")).toEqual(FOUND_BY_BOTH);
    });
  });

  it("finds neither a frozen nor a taken-down competition", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const frozenId = await publishedTitled(tx, host, `Lomba Debat ${freshLetters()}`);
      const takenDownId = await publishedRepost(tx, { title: `Lomba Debat ${freshLetters()}` });
      for (const competitionId of [frozenId, takenDownId]) {
        expect(await foundBy(tx, competitionId, "debate")).toEqual(FOUND_BY_BOTH);
      }

      const reporterId = await seedUser(tx, "reporter", "candidate");
      actAs(reporterId, "candidate");
      const report = await reply(
        await reportRoute(
          jsonRequest("POST", { reason: "penipuan", note: "Panitia minta transfer pribadi." }),
          paramsOf(frozenId),
        ),
      );
      expect(report.status).toBe(201);
      await stageStaff(tx);
      const freeze = {
        reportIds: [report.body.report.id],
        guidelineItem: "tanpa-kata-sandi",
        note: "Diminta transfer di luar rekening yang tertulis.",
      };
      const frozen = await reply(
        await freezeRoute(jsonRequest("POST", freeze), paramsOf(frozenId)),
      );
      expect(frozen.status).toBe(200);
      const takedown = await reply(
        await takedownStaffRepostRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(takenDownId),
        ),
      );
      expect(takedown.status).toBe(200);

      for (const competitionId of [frozenId, takenDownId]) {
        for (const q of ["debate", "debat", "debate competition"]) {
          expect(await foundBy(tx, competitionId, q), q).toEqual(FOUND_BY_NEITHER);
        }
      }
    });
  });

  it("finds a title of the other language for a program", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await publishedTitled(tx, host, `Lomba Debat ${freshLetters()}`);
      const { slug } = await competitionRowOf(tx, competitionId);

      expect(await programFoundSlugs(host.institutionSlug, "debate")).toEqual([slug]);
    });
  });

  it("finds a title where the two words of a listed term stand apart", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const title = `Plan for a Business ${freshLetters()}`;
      const competitionId = await publishedTitled(tx, host, title);
      const { slug } = await competitionRowOf(tx, competitionId);

      expect(await programFoundSlugs(host.institutionSlug, "business plan")).toEqual([slug]);
    });
  });

  it("answers a program no part of a word of a repost's hidden description", async () => {
    await inRollback(async (tx) => {
      const description = "Hubungi debate panitia sekarang.";
      const onRowId = await publishedRepost(tx);
      await plantUnmovedRepost(tx, onRowId, {
        registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
        description,
      });
      const onCabangId = await publishedRepost(tx, {}, { description });

      for (const competitionId of [onRowId, onCabangId]) {
        const institutionSlug = await institutionSlugOf(tx, competitionId);
        const { slug } = await competitionRowOf(tx, competitionId);

        expect(await programFoundSlugs(institutionSlug, "debate panitia")).toContain(slug);
        expect(await programFoundSlugs(institutionSlug, "debate panit")).not.toContain(slug);
      }
    });
  });

  it("reads the description on a repost's row only while its values stand there", async () => {
    await inRollback(async (tx) => {
      const onRowId = await publishedRepost(tx);
      await plantUnmovedRepost(tx, onRowId, {
        registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
        description: "Ajang matematika.",
      });
      const onCabangId = await publishedRepost(tx, {}, { description: "Kumpulkan karya fisika." });
      // Planted directly: a save leaves this text on the row once the values stand on the cabang.
      await tx
        .update(schema.competitions)
        .set({ description: "Ajang kimia." })
        .where(eq(schema.competitions.id, onCabangId));

      expect(await foundBy(tx, onRowId, "math")).toEqual(FOUND_BY_BOTH);
      expect(await foundBy(tx, onCabangId, "physics")).toEqual(FOUND_BY_BOTH);
      expect(await foundBy(tx, onCabangId, "chemistry")).toEqual(FOUND_BY_NEITHER);
    });
  });
});

// The title of the reposts below holds no part of these, and neither does their cabang or organiser.
const CONTACT_DESCRIPTION =
  "Tanya budi@example.com, daftar di https://portal.example.org/formulir, ikuti @debat.resmi. " +
  "Bawa laptop.";

const CONTACT_PARTS = ["budi", "example", "com", "https", "portal", "org", "formulir", "resmi"];

const renameInstitution = async (
  tx: Database,
  institutionId: string,
  displayName: string,
): Promise<void> => {
  await tx
    .update(schema.institutions)
    .set({ displayName })
    .where(eq(schema.institutions.id, institutionId));
};

describeDb("what a search with a listed word reads", () => {
  it("finds no part of a contact in a repost's hidden description", async () => {
    await inRollback(async (tx) => {
      // Without a "c", the letters of a title never spell "com".
      const title = () => `Lomba Esai Terbuka ${freshLetters().replaceAll("c", "q")}`;
      const onRowId = await publishedRepost(tx, { title: title() });
      await plantUnmovedRepost(tx, onRowId, {
        registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
        description: CONTACT_DESCRIPTION,
      });
      const onCabangId = await publishedRepost(
        tx,
        { title: title() },
        { description: CONTACT_DESCRIPTION },
      );

      for (const competitionId of [onRowId, onCabangId]) {
        expect(await foundBy(tx, competitionId, "essay laptop")).toEqual(FOUND_BY_BOTH);
        for (const part of CONTACT_PARTS) {
          const q = `essay ${part}`;
          expect(await foundBy(tx, competitionId, q), q).toEqual(FOUND_BY_NEITHER);
        }
        expect(await foundBy(tx, competitionId, "debate")).toEqual(FOUND_BY_NEITHER);
      }
    });
  });

  it("finds a hosted competition by the name of its institution", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      await renameInstitution(tx, host.institutionId, `Universitas Nusantara ${freshLetters()}`);
      const competitionId = await publishedTitled(tx, host, `Ajang ${freshLetters()}`);

      expect(await foundBy(tx, competitionId, "universitas nusantara")).toEqual(FOUND_BY_BOTH);
      expect(await foundBy(tx, competitionId, "university nusantara")).toEqual(FOUND_BY_BOTH);
    });
  });

  it("does not find a repost by the name of the institution on its row", async () => {
    await inRollback(async (tx) => {
      const competitionId = await publishedRepost(tx);
      const { institutionId } = await competitionRowOf(tx, competitionId);
      await renameInstitution(tx, institutionId, "Universitas Nusantara");

      expect(await foundBy(tx, competitionId, "himpunan")).toEqual(FOUND_BY_BOTH);
      expect(await foundBy(tx, competitionId, "universitas nusantara")).toEqual(FOUND_BY_NEITHER);
      expect(await foundBy(tx, competitionId, "university nusantara")).toEqual(FOUND_BY_NEITHER);
    });
  });

  it("answers a listed word followed by a NUL character", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await publishedTitled(tx, host, `Lomba Debat ${freshLetters()}`);

      expect(await siteFoundIds(tx, host.institutionSlug, "debate\u0000")).toEqual([competitionId]);
    });
  });

  it("finds the words of every group of a term", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const mahasiswa = await publishedTitled(tx, host, `Lomba Mahasiswa ${mark}`);
      const siswa = await publishedTitled(tx, host, `Lomba Siswa ${mark}`);
      const english = await publishedTitled(tx, host, `Lomba Debat Bahasa Inggris ${mark}`);
      const found = (q: string) => siteFoundIds(tx, host.institutionSlug, q);

      expect(await found("student")).toEqual([mahasiswa, siswa].sort());
      expect(await found("siswa")).toEqual([siswa]);
      expect(await found("english debate")).toEqual([english]);
    });
  });
});

const publishedDescribed = async (
  tx: Database,
  host: Host,
  description: string,
): Promise<string> => {
  const title = `Ajang ${freshLetters()}`;
  const competitionId = await createHostedDraft(tx, host, undefined, null, title);
  await updateCompetitionDraft(host.ownerId, competitionId, { description }, tx);
  await publishHosted(tx, host, competitionId, [hostedCabang("Umum")]);
  return competitionId;
};

// Both searches list exactly these competitions of the institution for the query.
const expectBothToFind = async (
  tx: Database,
  institutionSlug: string,
  q: string,
  competitionIds: string[],
): Promise<void> => {
  const slugs: string[] = [];
  for (const competitionId of competitionIds) {
    const { slug } = await competitionRowOf(tx, competitionId);
    slugs.push(slug);
  }
  const siteIds = await siteFoundIds(tx, institutionSlug, q);
  const programSlugs = await programFoundSlugs(institutionSlug, q);
  expect(siteIds, q).toEqual([...competitionIds].sort());
  expect(programSlugs.sort(), q).toEqual(slugs.sort());
};

describeDb("where in a text a listed word is found", () => {
  it("finds a listed word from the start of a word, in a title and a description", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const kti = await publishedTitled(tx, host, `Lomba KTI ${mark}`);
      const karyaTulis = await publishedTitled(tx, host, `Karya Tulis Ilmiah ${mark}`);
      await publishedTitled(tx, host, `Lomba Aktif ${mark}`);
      const describedKti = await publishedDescribed(tx, host, "Kirim KTI kamu.");
      const describedKaryaTulis = await publishedDescribed(tx, host, "Kirim karya tulis ilmiah.");
      await publishedDescribed(tx, host, "Peserta harus aktif.");

      await expectBothToFind(tx, host.institutionSlug, "kti", [
        kti,
        karyaTulis,
        describedKti,
        describedKaryaTulis,
      ]);
    });
  });

  it("finds a listed word that begins a longer word, and none that only holds it", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const seni = await publishedTitled(tx, host, `Lomba Seni ${mark}`);
      const artwork = await publishedTitled(tx, host, `Artwork ${mark}`);
      await publishedTitled(tx, host, `Smart ${mark}`);
      const siswa = await publishedTitled(tx, host, `Lomba Siswa ${mark}`);
      const mahasiswa = await publishedTitled(tx, host, `Lomba Mahasiswa ${mark}`);
      const debater = await publishedTitled(tx, host, `Debater ${mark}`);

      await expectBothToFind(tx, host.institutionSlug, "art", [seni, artwork]);
      await expectBothToFind(tx, host.institutionSlug, "siswa", [siswa]);
      await expectBothToFind(tx, host.institutionSlug, "student", [siswa, mahasiswa]);
      await expectBothToFind(tx, host.institutionSlug, "debat", [debater]);
    });
  });

  it("finds the words of a listed term where they stand apart", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const apart = await publishedTitled(tx, host, `Plan for a Business ${mark}`);
      await publishedTitled(tx, host, `Business Case ${mark}`);

      await expectBothToFind(tx, host.institutionSlug, "business plan", [apart]);
    });
  });

  it("finds a word that is not listed inside a word, beside a listed one", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const debatRobot = await publishedTitled(tx, host, `Lomba Debat Robot ${mark}`);
      await publishedTitled(tx, host, `Lomba Debat ${mark}`);

      await expectBothToFind(tx, host.institutionSlug, "debat bot", [debatRobot]);
    });
  });

  it("finds the same with a comma or a NUL character after a listed word", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const lombaDebat = await publishedTitled(tx, host, `Lomba Debat ${mark}`);
      const nationalDebate = await publishedTitled(tx, host, `National Debate ${mark}`);
      await publishedTitled(tx, host, `Lomba Esai ${mark}`);

      for (const q of ["debate", "debate,", "debate\u0000"]) {
        await expectBothToFind(tx, host.institutionSlug, q, [lombaDebat, nationalDebate]);
      }
    });
  });

  it("finds no listed word that only begins a word of a hidden description", async () => {
    await inRollback(async (tx) => {
      const description = "Undangan bagi para debaters.";
      const competitionId = await publishedRepost(tx, {}, { description });

      expect(await foundBy(tx, competitionId, "debaters")).toEqual(FOUND_BY_BOTH);
      expect(await foundBy(tx, competitionId, "debate")).toEqual(FOUND_BY_NEITHER);
    });
  });
});

describeDb("filler words and terms broken over lines", () => {
  it("lists every national essay competition for a phrase with a filler word", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const mark = freshLetters();
      const nasional = await publishedTitled(tx, host, `Lomba Esai Nasional ${mark}`);
      const tingkatNasional = await publishedTitled(
        tx,
        host,
        `Lomba Esai Tingkat Nasional ${mark}`,
      );
      await publishedTitled(tx, host, `Lomba Esai Daerah ${mark}`);

      await expectBothToFind(tx, host.institutionSlug, "lomba essay tingkat nasional", [
        nasional,
        tingkatNasional,
      ]);
    });
  });

  it("does not ask a competition to hold an English filler word", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const debatSiswa = await publishedTitled(tx, host, `Lomba Debat Siswa ${freshLetters()}`);

      await expectBothToFind(tx, host.institutionSlug, "debate for students", [debatSiswa]);
    });
  });

  it("finds a term of several words across lines in a hosted description", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await publishedDescribed(tx, host, "Kirim karya tulis\nilmiah.");

      await expectBothToFind(tx, host.institutionSlug, "kti", [competitionId]);
    });
  });

  it("finds a term of several words across lines in a repost's hidden description", async () => {
    await inRollback(async (tx) => {
      const description = "Kumpulkan karya\ntulis peserta.";
      const competitionId = await publishedRepost(tx, {}, { description });

      expect(await foundBy(tx, competitionId, "kti")).toEqual(FOUND_BY_BOTH);
    });
  });
});

type LoggedQuery = { query: string; params: unknown[] };

// The statement the listing sent, ready to be sent again behind EXPLAIN.
const toStatement = ({ query, params }: LoggedQuery): SQL => {
  const pieces = query.split(/(\$\d+)/);
  const chunks = pieces.map((piece) => {
    if (!/^\$\d+$/.test(piece)) return sql.raw(piece);
    const paramIndex = Number(piece.slice(1)) - 1;
    return sql`${sql.param(params[paramIndex])}`;
  });
  return sql.join(chunks, sql``);
};

const seedCompetitionsForCost = async (tx: Database, description: string): Promise<void> => {
  const host = await seedHost(tx);
  const mark = freshLetters();
  await tx.execute(sql`
    insert into competitions (
      institution_id, slug, title, description, status, channel, organizer_display_name,
      registration_end_at, registration_end_has_time, cabang_fields_moved_at, published_at
    )
    select
      ${host.institutionId}, ${mark} || '-' || n, 'Ajang ' || n, ${description}, 'published',
      (case when n % 2 = 0 then 'staff_repost' else 'hosted' end)::competition_channel,
      case when n % 2 = 0 then 'Penyelenggara Uji' end,
      now() + interval '30 days',
      case when n % 2 = 0 then true end,
      case when n % 2 = 0 then now() end,
      now()
    from generate_series(1, 2000) as n
  `);
  await tx.execute(sql`
    insert into competition_categories (
      competition_id, position, title, description, registration_end_at, registration_end_has_time
    )
    select
      competitions.id, cabang_position, 'Cabang ' || cabang_position,
      case when competitions.channel <> 'hosted' then ${description} end,
      now() + interval '30 days', true
    from competitions
    cross join generate_series(0, 1) as cabang_position
    where competitions.institution_id = ${host.institutionId}
      and (competitions.channel <> 'hosted' or cabang_position = 0)
  `);
};

describeDb("the cost of a search with many listed words", () => {
  it("prints the times of the listing query over 2000 more competitions", async () => {
    const loggedQueries: LoggedQuery[] = [];
    const client = postgres(TEST_DATABASE_URL!, { max: 1 });
    const loggingDb = drizzle(client, {
      schema,
      logger: { logQuery: (query, params) => loggedQueries.push({ query, params }) },
    });
    // As many words as a query is expanded for, each from a group of its own. Each row holds only
    // the last word of each group, at the end of its descriptions, so no row lets a term or a word
    // of its group be skipped.
    const q = "paper quiz storytelling dance math photography speech university";
    const filler = "Peserta mengirim naskah sesuai ketentuan panitia. ".repeat(8);
    const description = `${filler}KTI, cerdas cermat, dongeng, menari, matematika, foto, pidato, kampus.`;
    expect(splitSearchWords(q)).toHaveLength(8);
    expect(readSearchTerms(q).map((term) => term.otherWords.at(-1))).toEqual([
      "kti",
      "cerdas cermat",
      "dongeng",
      "menari",
      "matematika",
      "foto",
      "pidato",
      "kampus",
    ]);

    try {
      await loggingDb.transaction(async (transaction) => {
        const tx = transaction as unknown as Database;
        await seedCompetitionsForCost(tx, description);
        loggedQueries.length = 0;
        const result = await listPublicCompetitions({ q }, tx);
        expect(result.meta.total).toBeGreaterThanOrEqual(2000);

        const [listingQuery, countQuery] = loggedQueries.filter(({ query }) =>
          query.includes('from "competitions" inner join "institutions"'),
        );
        for (const [label, loggedQuery] of [
          ["listing", listingQuery!],
          ["count", countQuery!],
        ] as const) {
          const statement = toStatement(loggedQuery);
          const planRows = await tx.execute(sql`explain analyze ${statement}`);
          const times = Array.from(planRows as unknown as Iterable<Record<string, string>>)
            .map((row) => row["QUERY PLAN"]!)
            .filter((line) => /^(Planning|Execution) Time/.test(line))
            .join("\n");
          console.log(`TIMES OF THE ${label.toUpperCase()} QUERY\n${times}`);
        }
        transaction.rollback();
      });
    } catch (error) {
      if (!(error instanceof TransactionRollbackError)) throw error;
    } finally {
      await client.end();
    }
  }, 120_000);
});
