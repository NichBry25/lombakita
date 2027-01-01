// @vitest-environment node
//
// What /api/open/v1 answers, against real rows. Competitions, cabang, reposts, claims, freezes,
// cancels, takedowns and suspensions are made through the production routes, and every answer is
// read through the open route's GET. A row is planted directly only where no route can store the
// value, and each such place says so. Every test runs in a transaction that is rolled back.

import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { resolveSiteOrigin } from "@/config/site-url";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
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
  // Every stored object here is a PNG by its first bytes.
  readObjectHead: async () =>
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]),
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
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
import { GET as singleGET } from "@/app/api/open/v1/competitions/[institutionSlug]/[slug]/route";
import { GET as siteListGET } from "@/app/api/v1/competitions/route";
import { POST as takedownStaffRepostRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as staffImageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as staffAttachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { POST as createManualRepostRoute } from "@/app/api/v1/reposts/route";
import { POST as publishManualRepostRoute } from "@/app/api/v1/reposts/[competitionId]/publish/route";
import { POST as manualImageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as manualAttachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { POST as reportRoute } from "@/app/api/v1/competitions/[competitionId]/reports/route";
import { POST as freezeRoute } from "@/app/api/platform-ops/competitions/[competitionId]/freeze/route";
import { POST as suspendRoute } from "@/app/api/platform-ops/institutions/[institutionId]/suspend/route";
import {
  cancelCabangForInsufficientParticipation,
  cancelCompetitionForInsufficientParticipation,
} from "@/server/competitions/competition-participation-service";
import {
  type Body,
  type Host,
  type Reply,
  actAs,
  attachPoster,
  bindRouteState,
  categoryRowsOf,
  closeFixtureDatabase,
  competitionRowOf,
  dateAfter,
  createHostedDraft,
  createStaffRepostDraft,
  expectAbsent,
  freshLetters,
  freshPart,
  hiddenRepostBody,
  hiddenTexts,
  hostedCabang,
  inRollback,
  institutionSlugOf,
  jsonRequest,
  moveIntoWorkspace,
  paidCabang,
  paramsOf,
  plantMinimumEntries,
  prizeRowsOfAmounts,
  publishHosted,
  publishStaffRepost,
  publishedHosted,
  publishedStaffRepost,
  reply,
  repostCabang,
  repostFields,
  saveRoundsAndPrizes,
  seedHost,
  seedOrganizer,
  seedUser,
  stageStaff,
  storedDatesOf,
  wibInstantOf,
  writeWorkspaceProfile,
  notStatedFeeCabang,
} from "@/server/testing/open-competition-fixtures";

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

// ── Planted rows ─────────────────────────────────────────────────────────────────────────────

const houseWorkspaceOf = async (tx: Database) => {
  const [row] = await tx
    .select({ id: schema.institutions.id, slug: schema.institutions.slug })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row;
};

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

const openSearch = async (query: Record<string, string>, origin = "http://localhost") => {
  const address = `${origin}/api/open/v1/competitions?${new URLSearchParams(query)}`;
  return reply(await searchGET(new Request(address)));
};

const openRead = async (institutionSlug: string, slug: string, origin = "http://localhost") => {
  const address = `${origin}/api/open/v1/competitions/${institutionSlug}/${slug}`;
  return reply(
    await singleGET(new Request(address), {
      params: Promise.resolve({ institutionSlug, slug }),
    }),
  );
};

const openReadOf = async (tx: Database, competitionId: string) => {
  const institutionSlug = await institutionSlugOf(tx, competitionId);
  const { slug } = await competitionRowOf(tx, competitionId);
  return openRead(institutionSlug, slug);
};

// The search of one workspace, over every registration phase, so other rows in the database do not
// take part.
const openSearchOfWorkspaceOf = async (
  tx: Database,
  competitionId: string,
  query: Record<string, string> = {},
) => {
  const institutionSlug = await institutionSlugOf(tx, competitionId);
  return openSearch({ institutionSlug, status: "all", limit: "50", ...query });
};

const searchItemOf = async (tx: Database, competitionId: string) => {
  const { slug, title } = await competitionRowOf(tx, competitionId);
  const answer = await openSearchOfWorkspaceOf(tx, competitionId, { q: title });
  expect(answer.status).toBe(200);
  return answer.body.data.find((item: { slug: string }) => item.slug === slug);
};

const sortedKeys = (value: object): string[] => Object.keys(value).sort();

const slugsOf = (answer: Reply): string[] =>
  answer.body.data.map((item: { slug: string }) => item.slug);

const slugsFoundFor = async (tx: Database, competitionId: string, q: string) => {
  const answer = await openSearchOfWorkspaceOf(tx, competitionId, { q });
  expect(answer.status).toBe(200);
  return slugsOf(answer);
};

const SEARCH_ITEM_KEYS = [
  "url",
  "institutionSlug",
  "slug",
  "channel",
  "title",
  "organizerName",
  "location",
  "registrationStartAt",
  "registrationEndAt",
  "registrationEndHasTime",
  "eventStartAt",
  "eventEndAt",
  "phase",
  "cancelledAt",
  "cabangCount",
  "mode",
  "primaryTopic",
  "price",
  "description",
  "descriptionNeedsSignIn",
].sort();

const COMPETITION_PRICE_KEYS = [
  "state",
  "lowestAmount",
  "currency",
  "samePriceInEveryCabang",
].sort();

// Each cabang holds a sign-up link of its own. "poster" stands only in the second cabang.
const movedRepostWithContactInCabang = (): Body =>
  repostFields(
    {
      title: `Lomba Uji Tersembunyi ${freshLetters()}`,
      categories: [
        repostCabang("Cabang Rencana Bisnis", {
          registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
          description: "Hubungi panitia di 081234567890 atau bit.ly/rahasiaabc sekarang.",
        }),
        repostCabang("Cabang Desain", {
          registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
          description: "Kumpulkan poster tepat waktu.",
        }),
      ],
    },
    { location: undefined },
  );

const paidTeamCabang = (title: string): Body =>
  paidCabang(title, { mode: "team", minTeamSize: 3, maxTeamSize: 4 });

// One round, one prize in the first cabang and one social link on the institution.
const addRoundPrizeAndSocialLink = async (
  tx: Database,
  host: Host,
  competitionId: string,
): Promise<void> => {
  const rounds = [{ title: "Babak penyisihan" }];
  const prizes = [
    { rankLabel: "Juara 1", title: "Piala", cashAmount: "1000000", isCertificate: false },
  ];
  await saveRoundsAndPrizes(tx, host, competitionId, rounds, prizes);
  await writeWorkspaceProfile(
    { userId: host.ownerId, workspaceSlug: host.institutionSlug },
    { socialLinks: [{ platform: "instagram", url: "https://instagram.com/penyelenggarauji" }] },
  );
};

const FREEZE_REASON = "Diminta transfer di luar rekening yang tertulis.";

const freezeThroughRoutes = async (tx: Database, competitionId: string): Promise<void> => {
  const reporterId = await seedUser(tx, "reporter", "candidate");
  actAs(reporterId, "candidate");
  const report = await reply(
    await reportRoute(
      jsonRequest("POST", { reason: "penipuan", note: "Panitia minta transfer pribadi." }),
      paramsOf(competitionId),
    ),
  );
  expect(report.status).toBe(201);
  await stageStaff(tx);
  const freeze = {
    reportIds: [report.body.report.id],
    guidelineItem: "tanpa-kata-sandi",
    note: FREEZE_REASON,
  };
  const frozen = await reply(
    await freezeRoute(jsonRequest("POST", freeze), paramsOf(competitionId)),
  );
  expect(frozen.status).toBe(200);
};

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the open search and single read of a repost", () => {
  it("a repost in the search holds exactly the listed fields", async () => {
    await inRollback(async (tx) => {
      const competitionId = await publishedStaffRepost(
        tx,
        repostFields({}, { description: "Deskripsi yang hanya untuk pembaca yang masuk." }),
      );

      const item = await searchItemOf(tx, competitionId);

      expect(sortedKeys(item)).toEqual(SEARCH_ITEM_KEYS);
      expect(item.descriptionNeedsSignIn).toBe(true);
      expect(item.description).toBeNull();
    });
  });

  it("the search says whether the close of a competition states an hour", async () => {
    await inRollback(async (tx) => {
      const date = dateAfter(20);
      const closeAt = (time: string | null): Body =>
        repostFields({
          categories: [repostCabang("Cabang Desain", { registrationEnd: { date, time } })],
        });
      const withHourId = await publishedStaffRepost(tx, closeAt("23:59"));
      const dateOnlyId = await publishedStaffRepost(tx, closeAt(null));
      const hosted = await publishedHosted(tx, [hostedCabang("Esai")]);

      const withHour = await searchItemOf(tx, withHourId);
      const dateOnly = await searchItemOf(tx, dateOnlyId);
      const hostedItem = await searchItemOf(tx, hosted.competitionId);

      expect(withHour.registrationEndHasTime).toBe(true);
      expect(dateOnly.registrationEndHasTime).toBe(false);
      expect(hostedItem.registrationEndHasTime).toBeNull();
    });
  });

  it("a repost is found by a word that stands only in its description", async () => {
    await inRollback(async (tx) => {
      const word = `kataunik${freshLetters()}`;
      const competitionId = await publishedStaffRepost(
        tx,
        repostFields({}, { description: `Deskripsi dengan ${word} di dalamnya.` }),
      );

      const answer = await openSearchOfWorkspaceOf(tx, competitionId, { q: word });

      expect(answer.status).toBe(200);
      expect(answer.body.data).toHaveLength(1);
      expect(JSON.stringify(answer.body)).not.toContain(word);
    });
  });

  const repostWithContactInDescription = (): Body =>
    repostFields(
      { title: `Lomba Uji Tersembunyi ${freshLetters()}` },
      { description: "Hubungi panitia di 081234567890 atau bit.ly/rahasiaabc sekarang." },
    );

  it("a repost's hidden description answers no digit and no part of a word", async () => {
    await inRollback(async (tx) => {
      const competitionId = await publishedStaffRepost(tx, repostWithContactInDescription());
      const { slug } = await competitionRowOf(tx, competitionId);

      const unanswered = ["0812", "081234567890", "panit", "panitia081", "rahasia"];
      for (const q of [...unanswered, "bit.ly/rahasia"]) {
        expect(await slugsFoundFor(tx, competitionId, q), q).toEqual([]);
      }
      for (const q of ["panitia", "panitia,"]) {
        expect(await slugsFoundFor(tx, competitionId, q), q).toEqual([slug]);
      }
    });
  });

  it("a NUL in a search text is read as a space", async () => {
    await inRollback(async (tx) => {
      const competitionId = await publishedStaffRepost(tx);
      const { slug, title } = await competitionRowOf(tx, competitionId);

      const found = await slugsFoundFor(tx, competitionId, title.replace(" ", "\u0000"));

      expect(found).toEqual([slug]);
    });
  });

  it("the site's own search still finds that repost by part of its description", async () => {
    await inRollback(async (tx) => {
      const competitionId = await publishedStaffRepost(tx, repostWithContactInDescription());
      const { slug } = await competitionRowOf(tx, competitionId);
      const institutionSlug = await institutionSlugOf(tx, competitionId);
      const query = new URLSearchParams({ q: "panit", status: "all", institutionSlug });

      const answer = await reply(
        await siteListGET(new Request(`http://localhost/api/v1/competitions?${query}`)),
      );

      expect(answer.status).toBe(200);
      expect(slugsOf(answer)).toEqual([slug]);
    });
  });

  it("each word of a search matches on its own", async () => {
    await inRollback(async (tx) => {
      const repostId = await publishedStaffRepost(
        tx,
        repostFields({ title: `Debat Antar Kampus Nasional ${freshLetters()}` }),
      );
      const host = await seedHost(tx);
      const hostedTitle = `Debat Bahasa Tingkat Nasional ${freshLetters()}`;
      const hostedId = await createHostedDraft(tx, host, undefined, null, hostedTitle);
      await publishHosted(tx, host, hostedId, [hostedCabang("Esai")]);

      for (const competitionId of [repostId, hostedId]) {
        const { slug } = await competitionRowOf(tx, competitionId);

        expect(await slugsFoundFor(tx, competitionId, "nasional debat")).toEqual([slug]);
        expect(await slugsFoundFor(tx, competitionId, "nasional debat tidakada")).toEqual([]);
      }
    });
  });

  it("the single read of a repost holds exactly the listed fields, and none of its hidden values", async () => {
    await inRollback(async (tx) => {
      const houseNumbers = {
        offDayFee: 43_217,
        firstPrize: 1_234_567,
        minTeamSize: 937,
        maxTeamSize: 953,
        minimumEntries: 8_887,
      };
      const movedNumbers = {
        offDayFee: 43_219,
        firstPrize: 1_234_569,
        minTeamSize: 941,
        maxTeamSize: 967,
        minimumEntries: 8_893,
      };
      const houseTexts = hiddenTexts("rumah");
      const movedTexts = hiddenTexts("ruang");

      const houseId = await createStaffRepostDraft(
        tx,
        hiddenRepostBody(
          houseTexts,
          houseNumbers,
          { submissionDeadline: 53, resultDate: 61 },
          "081377700011",
        ),
      );
      const housePosterKey = await attachPoster(houseId, {
        upload: staffImageUploadRoute,
        attach: staffAttachImageRoute,
      });
      await publishStaffRepost(houseId);
      await plantMinimumEntries(tx, houseId, houseNumbers.minimumEntries);

      const posterId = await seedUser(tx, "poster", "candidate");
      actAs(posterId, "candidate");
      const created = await reply(
        await createManualRepostRoute(
          jsonRequest(
            "POST",
            hiddenRepostBody(
              movedTexts,
              movedNumbers,
              { submissionDeadline: 57, resultDate: 71 },
              "081377700022",
            ),
          ),
        ),
      );
      expect(created.status).toBe(201);
      const movedId: string = created.body.repost.id;
      const movedPosterKey = await attachPoster(movedId, {
        upload: manualImageUploadRoute,
        attach: manualAttachImageRoute,
      });
      const published = await reply(
        await publishManualRepostRoute(jsonRequest("POST"), paramsOf(movedId)),
      );
      expect(published.status).toBe(200);
      await plantMinimumEntries(tx, movedId, movedNumbers.minimumEntries);

      const workspaceName = `Himpunan Resmi ${freshPart()}`;
      const organizer = await seedOrganizer(tx, workspaceName);
      await moveIntoWorkspace(tx, movedId, organizer);
      const workspaceProfile = {
        about: `Tentang rahasia ${freshPart()}`,
        websiteUrl: `https://ruang.example/rahasia-${freshPart()}`,
        socialLinks: [
          { platform: "instagram", url: `https://instagram.com/rahasia${freshPart()}` },
        ],
      };
      await writeWorkspaceProfile(organizer, workspaceProfile);

      const house = await openReadOf(tx, houseId);
      const moved = await openReadOf(tx, movedId);
      const houseWorkspace = await houseWorkspaceOf(tx);
      expect(house.body.institutionSlug).toBe(houseWorkspace.slug);
      expect(moved.body.institutionSlug).not.toBe(houseWorkspace.slug);

      for (const answer of [house, moved]) {
        expect(answer.status).toBe(200);
        expect(sortedKeys(answer.body)).toEqual(
          [
            "url",
            "institutionSlug",
            "slug",
            "channel",
            "title",
            "organizerName",
            "location",
            "city",
            "registrationStartAt",
            "registrationEndAt",
            "eventStartAt",
            "eventEndAt",
            "phase",
            "cancelledAt",
            "price",
            "description",
            "descriptionNeedsSignIn",
            "cabang",
            "stages",
          ].sort(),
        );
        expect(sortedKeys(answer.body.cabang[0])).toEqual(
          [
            "title",
            "registrationEndAt",
            "registrationEndHasTime",
            "audience",
            "mode",
            "price",
            "prizeTotalAmount",
            "topics",
            "prizes",
          ].sort(),
        );
        expect(answer.body.cabang[0].prizeTotalAmount).toBeNull();
        expect(sortedKeys(answer.body.cabang[0].price)).toEqual(
          ["state", "basis", "amountToday", "hasOtherPricesToday", "currency"].sort(),
        );
        expect(sortedKeys(answer.body.price)).toEqual(COMPETITION_PRICE_KEYS);
      }
      expect(moved.body.institutionSlug).toBe(organizer.workspaceSlug);
      expect(house.body.cabang[0].prizes).toEqual(prizeRowsOfAmounts(houseNumbers.firstPrize));
      expect(moved.body.cabang[0].prizes).toEqual(prizeRowsOfAmounts(movedNumbers.firstPrize));
      const housePrivate = [
        ...Object.values(houseTexts),
        ...(await storedDatesOf(tx, houseId)),
        "1377700011",
        housePosterKey,
      ];
      expectAbsent(house.body, housePrivate, Object.values(houseNumbers));
      const movedPrivate = [
        ...Object.values(movedTexts),
        ...(await storedDatesOf(tx, movedId)),
        "1377700022",
        movedPosterKey,
        workspaceName,
        workspaceProfile.websiteUrl,
        workspaceProfile.about,
        workspaceProfile.socialLinks[0]!.url,
      ];
      expectAbsent(moved.body, movedPrivate, Object.values(movedNumbers));
    });
  });

  it("the open reads of a moved repost find words of a cabang text and no part of them", async () => {
    await inRollback(async (tx) => {
      const competitionId = await publishedStaffRepost(tx, movedRepostWithContactInCabang());
      const { slug } = await competitionRowOf(tx, competitionId);

      for (const q of ["0812", "panit", "rahasia"]) {
        expect(await slugsFoundFor(tx, competitionId, q), q).toEqual([]);
      }
      expect(await slugsFoundFor(tx, competitionId, "panitia")).toEqual([slug]);
      expect(await slugsFoundFor(tx, competitionId, "panitia.poster")).toEqual([]);
    });
  });

  it("a repost with no stored organiser name names its source account as the organiser", async () => {
    await inRollback(async (tx) => {
      const sourceAccount = `@sumber${freshPart()}`;
      const competitionId = await publishedStaffRepost(
        tx,
        repostFields({ organizerDisplayName: null, sourceAccount }),
      );

      const answer = await openReadOf(tx, competitionId);
      const item = await searchItemOf(tx, competitionId);

      expect(answer.body.organizerName).toBe(sourceAccount);
      expect(item.organizerName).toBe(sourceAccount);
    });
  });
});

describeDb("the open single read of a hosted competition", () => {
  it("the single read of a hosted competition holds exactly the listed fields", async () => {
    await inRollback(async (tx) => {
      const one = await publishedHosted(tx, [hostedCabang("Esai")]);
      const two = await publishedHosted(tx, [hostedCabang("Esai"), paidTeamCabang("Debat")]);
      await addRoundPrizeAndSocialLink(tx, two.host, two.competitionId);

      for (const { competitionId } of [one, two]) {
        const answer = await openReadOf(tx, competitionId);

        expect(answer.status).toBe(200);
        expect(sortedKeys(answer.body)).toEqual(
          [
            "url",
            "institutionSlug",
            "slug",
            "channel",
            "title",
            "organizerName",
            "location",
            "city",
            "registrationStartAt",
            "registrationEndAt",
            "eventStartAt",
            "eventEndAt",
            "phase",
            "cancelledAt",
            "price",
            "description",
            "descriptionNeedsSignIn",
            "cabang",
            "resultAnnouncementAt",
            "guidebookUrl",
            "eligibilityNote",
            "registrationState",
            "underReview",
            "registrationPaused",
            "organizer",
            "rounds",
          ].sort(),
        );
        for (const cabang of answer.body.cabang) {
          expect(sortedKeys(cabang)).toEqual(
            [
              "title",
              "registrationEndAt",
              "registrationEndHasTime",
              "audience",
              "mode",
              "price",
              "prizeTotalAmount",
              "topics",
              "submissionDeadlineAt",
              "submissionDeadlineHasTime",
              "minTeamSize",
              "maxTeamSize",
              "prizeFirstAmount",
              "prizes",
              "description",
              "minimumParticipantEntries",
              "resultAnnouncementAt",
              "cancelledAt",
            ].sort(),
          );
          expect(sortedKeys(cabang.price)).toEqual(
            ["state", "basis", "amountToday", "currency", "waves"].sort(),
          );
        }
      }

      const { body } = await openReadOf(tx, two.competitionId);
      const [freeCabang, debateCabang] = body.cabang;
      expect(sortedKeys(body.organizer)).toEqual(
        ["slug", "about", "websiteUrl", "socialLinks"].sort(),
      );
      expect(sortedKeys(body.organizer.socialLinks[0])).toEqual(["platform", "url"].sort());
      expect(sortedKeys(body.rounds[0])).toEqual(
        ["title", "description", "startsAt", "endsAt", "platformLabel"].sort(),
      );
      expect(sortedKeys(freeCabang.prizes[0])).toEqual(
        ["rankLabel", "title", "description", "cashAmount", "isCertificate"].sort(),
      );
      expect(sortedKeys(debateCabang.price.waves[0])).toEqual(
        ["amount", "endsOn", "isCurrent"].sort(),
      );
      expect(sortedKeys(body.price)).toEqual(COMPETITION_PRICE_KEYS);
    });
  });

  it("the search answers a hosted competition with exactly the listed fields", async () => {
    await inRollback(async (tx) => {
      const one = await publishedHosted(tx, [hostedCabang("Esai")]);
      const two = await publishedHosted(tx, [hostedCabang("Esai"), paidTeamCabang("Debat")]);

      for (const { competitionId } of [one, two]) {
        const answer = await openSearchOfWorkspaceOf(tx, competitionId);

        expect(answer.status).toBe(200);
        expect(answer.body.data).toHaveLength(1);
        expect(sortedKeys(answer.body.data[0])).toEqual(SEARCH_ITEM_KEYS);
        expect(sortedKeys(answer.body.data[0].price)).toEqual(COMPETITION_PRICE_KEYS);
        expect(sortedKeys(answer.body.meta)).toEqual(
          ["total", "page", "limit", "totalPages"].sort(),
        );
      }
    });
  });

  it("the search tells a paid, a free and a not-stated price apart", async () => {
    await inRollback(async (tx) => {
      const paid = await publishedHosted(tx, [paidTeamCabang("Debat")]);
      const free = await publishedHosted(tx, [hostedCabang("Esai")]);
      const repostId = await publishedStaffRepost(
        tx,
        repostFields({ categories: [notStatedFeeCabang()] }),
      );

      const paidItem = await searchItemOf(tx, paid.competitionId);
      const freeItem = await searchItemOf(tx, free.competitionId);
      const repostItem = await searchItemOf(tx, repostId);

      expect(paidItem.price).toMatchObject({ state: "stated", lowestAmount: 50000 });
      expect(freeItem.price).toMatchObject({ state: "free", lowestAmount: 0 });
      expect(repostItem.price).toMatchObject({ state: "not_stated", lowestAmount: null });
    });
  });

  it("a search word keeps its punctuation in the visible fields", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const publishedTitled = async (title: string): Promise<string> => {
        const competitionId = await createHostedDraft(tx, host, undefined, null, title);
        await publishHosted(tx, host, competitionId, [hostedCabang("Esai")]);
        return competitionId;
      };
      const plusPlusId = await publishedTitled(`Lomba C++ ${freshLetters()}`);
      await publishedTitled(`Lomba Cerdas ${freshLetters()}`);
      const { slug } = await competitionRowOf(tx, plusPlusId);

      const found = await slugsFoundFor(tx, plusPlusId, "C++");

      expect(found).toEqual([slug]);
    });
  });

  it("a competition with a free and a paid cabang does not say free", async () => {
    await inRollback(async (tx) => {
      const cabang = [hostedCabang("Esai"), paidTeamCabang("Debat")];
      const { competitionId } = await publishedHosted(tx, cabang);

      const item = await searchItemOf(tx, competitionId);
      const answer = await openReadOf(tx, competitionId);

      const mixedPrice = { state: "stated", lowestAmount: 0, samePriceInEveryCabang: false };
      expect(item.price).toMatchObject(mixedPrice);
      expect(answer.body.price).toMatchObject(mixedPrice);
    });
  });

  it("the price of a competition with a cancelled cabang is the one of the open cabang", async () => {
    await inRollback(async (tx) => {
      const { host, competitionId } = await publishedHosted(tx, [
        hostedCabang("Gratis", {
          registrationEnd: { date: dateAfter(10), time: null },
          minimumParticipantEntries: 3,
        }),
        paidCabang("Berbayar", { feeWaves: [{ amount: 100_000, endsOn: null }] }),
      ]);
      const [freeCabang] = await categoryRowsOf(tx, competitionId);
      await cancelCabangForInsufficientParticipation(
        host.ownerId,
        competitionId,
        freeCabang!.id,
        tx,
        wibInstantOf(11, "10:00"),
      );

      const item = await searchItemOf(tx, competitionId);
      const answer = await openReadOf(tx, competitionId);

      const openPrice = { state: "stated", lowestAmount: 100000, samePriceInEveryCabang: true };
      expect(item.price).toMatchObject(openPrice);
      expect(answer.body.price).toMatchObject(openPrice);
    });
  });

  it("a hosted competition gives no contact person and no entry count", async () => {
    await inRollback(async (tx) => {
      const contact = { name: `Kontak Rahasia ${freshPart()}`, phone: "081377712345" };
      const { competitionId } = await publishedHosted(tx, [hostedCabang("Esai")], contact);

      const answer = await openReadOf(tx, competitionId);

      expect(answer.status).toBe(200);
      expectAbsent(answer.body, [contact.name, "1377712345"], []);
      for (const key of [
        "contacts",
        "registrantCount",
        "participantEntryCount",
        "participationState",
      ]) {
        expect(answer.body).not.toHaveProperty(key);
      }
    });
  });

  it("a paid, a free and a not-stated price are told apart", async () => {
    await inRollback(async (tx) => {
      const paid = await publishedHosted(tx, [
        paidTeamCabang("Debat"),
        paidCabang("Esai", { mode: "individual" }),
        paidCabang("Poster", { mode: "both", minTeamSize: 1, maxTeamSize: 3 }),
      ]);
      const free = await publishedHosted(tx, [hostedCabang("Esai")]);
      const repostId = await publishedStaffRepost(
        tx,
        repostFields({ categories: [notStatedFeeCabang()] }),
      );

      const paidAnswer = await openReadOf(tx, paid.competitionId);
      const freeAnswer = await openReadOf(tx, free.competitionId);
      const repostAnswer = await openReadOf(tx, repostId);

      const [team, individual, both] = paidAnswer.body.cabang;
      const stated = { state: "stated", amountToday: 50000 };
      expect(team.price).toMatchObject({ ...stated, basis: "per_team" });
      expect(individual.price).toMatchObject({ ...stated, basis: "per_person" });
      expect(both.price).toMatchObject({ ...stated, basis: "per_entry" });
      expect(paidAnswer.body.price).toMatchObject({ state: "stated", lowestAmount: 50000 });
      expect(freeAnswer.body.cabang[0].price).toMatchObject({
        state: "free",
        amountToday: 0,
        basis: null,
      });
      expect(freeAnswer.body.price).toMatchObject({ state: "free", lowestAmount: 0 });
      expect(repostAnswer.body.cabang[0].price).toMatchObject({
        state: "not_stated",
        amountToday: null,
      });
      expect(repostAnswer.body.price).toMatchObject({ state: "not_stated", lowestAmount: null });
    });
  });
});

describeDb("the states of a competition in the open routes", () => {
  it("a frozen and a date-waiting competition are left out of the search and answered by the single read as closed", async () => {
    await inRollback(async (tx) => {
      const frozen = await publishedHosted(tx);
      const waiting = await publishedHosted(tx);
      await freezeThroughRoutes(tx, frozen.competitionId);
      // Planted directly: only the lift of a freeze that outlasted a close sets it, and a test
      // cannot wait for a close to pass.
      await tx
        .update(schema.competitions)
        .set({ dateCheckRequiredAt: new Date() })
        .where(eq(schema.competitions.id, waiting.competitionId));

      const frozenSearch = await openSearchOfWorkspaceOf(tx, frozen.competitionId);
      const waitingSearch = await openSearchOfWorkspaceOf(tx, waiting.competitionId);
      const frozenRead = await openReadOf(tx, frozen.competitionId);
      const waitingRead = await openReadOf(tx, waiting.competitionId);

      expect(frozenSearch.body.data).toEqual([]);
      expect(waitingSearch.body.data).toEqual([]);
      expect(frozenRead.body).toMatchObject({ registrationState: "closed", underReview: true });
      expect(waitingRead.body).toMatchObject({
        registrationState: "closed",
        registrationPaused: true,
      });
      expect(JSON.stringify(frozenRead.body)).not.toContain(FREEZE_REASON);
    });
  });

  it("a cancelled competition says so", async () => {
    await inRollback(async (tx) => {
      const host = await seedHost(tx);
      const competitionId = await createHostedDraft(tx, host, undefined, 5);
      await publishHosted(tx, host, competitionId, [hostedCabang("Esai")]);
      // The organiser's cancel for too few entries opens once registration has closed, so it is
      // called with a moment between that close and the event.
      await cancelCompetitionForInsufficientParticipation(
        host.ownerId,
        competitionId,
        tx,
        wibInstantOf(17, "10:00"),
      );

      const item = await searchItemOf(tx, competitionId);
      const answer = await openReadOf(tx, competitionId);

      expect(item.phase).toBe("cancelled");
      expect(item.cancelledAt).not.toBeNull();
      expect(answer.body.phase).toBe("cancelled");
      expect(answer.body.cancelledAt).not.toBeNull();
    });
  });

  it("a draft, a deleted, a taken-down one and one of a suspended institution answer 404 and are not in the search", async () => {
    await inRollback(async (tx) => {
      const draftHost = await seedHost(tx);
      const draftId = await createHostedDraft(tx, draftHost);

      const deleted = await publishedHosted(tx);
      // Planted directly: no route deletes a published competition.
      await tx
        .update(schema.competitions)
        .set({ deletedAt: new Date() })
        .where(eq(schema.competitions.id, deleted.competitionId));

      const takenDownId = await publishedStaffRepost(tx);
      const takedown = await reply(
        await takedownStaffRepostRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(takenDownId),
        ),
      );
      expect(takedown.status).toBe(200);

      const suspended = await publishedHosted(tx);
      await stageStaff(tx);
      const suspension = await reply(
        await suspendRoute(jsonRequest("POST", { reason: "Laporan penipuan." }), {
          params: Promise.resolve({ institutionId: suspended.host.institutionId }),
        }),
      );
      expect(suspension.status).toBe(200);

      const hidden = [draftId, deleted.competitionId, takenDownId, suspended.competitionId];
      for (const competitionId of hidden) {
        const { slug, title } = await competitionRowOf(tx, competitionId);

        const answer = await openReadOf(tx, competitionId);
        const search = await openSearchOfWorkspaceOf(tx, competitionId, { q: title });

        expect(answer.status).toBe(404);
        expect(answer.body.error.code).toBe("competition_not_found");
        const listed = search.body.data.map((item: { slug: string }) => item.slug);
        expect(listed).not.toContain(slug);
      }
    });
  });

  it("the address of a result is the site's own and not the request's", async () => {
    await inRollback(async (tx) => {
      const competitionId = await publishedStaffRepost(tx);
      const { slug, title } = await competitionRowOf(tx, competitionId);
      const institutionSlug = await institutionSlugOf(tx, competitionId);
      const elsewhere = "https://bukan-lombakita.example";

      const search = await openSearch({ institutionSlug, status: "all", q: title }, elsewhere);
      const answer = await openRead(institutionSlug, slug, elsewhere);

      const siteOrigin = resolveSiteOrigin();
      expect(search.body.data[0].url.startsWith(siteOrigin)).toBe(true);
      expect(answer.body.url.startsWith(siteOrigin)).toBe(true);
    });
  });
});
