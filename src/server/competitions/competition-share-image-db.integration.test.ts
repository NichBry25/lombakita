// @vitest-environment node

// The share-image route through its real handler, against real rows. Every repost is built through
// the staff routes (draft, image grant and attach, publish, takedown, delete) and every hosted
// poster through the hosted routes, so the rows under test are the rows production writes. The rows
// planted directly are the accounts, the workspace and the published hosted competition, which no
// create path here reaches. Storage is replaced at its own module and holds real images built with
// sharp. Every test runs in a transaction that is rolled back.
//
// The poster route is tested here too, on the same rows. Its tests also plant what no route in
// this file reaches (a hosted status, deletion or freeze, and a workspace suspension), each where
// it is planted.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/server/db/schema";
import { findPublicRepostPosterAt } from "@/server/competitions/competition-poster-view";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { buildContentDisposition } from "@/lib/recruiter-verification/verification-document";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { asSentByRepostForm } from "@/server/testing/repost-cabang-seed";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  objectBytes: new Map<string, Uint8Array>(),
  viewerSession: null as unknown,
  sessionReads: 0,
  r2Available: true,
  storageFails: false,
  headReadLengths: [] as number[],
  presignGet: vi.fn(async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`),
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
  isR2Available: () => routeState.r2Available,
  generatePresignedPutUrl: async (fileKey: string) => `https://r2.test/${fileKey}?signed=1`,
  generatePresignedGetUrl: routeState.presignGet,
  headObject: async (fileKey: string) => {
    if (routeState.storageFails) throw new Error("storage unavailable");
    return routeState.storedObjects.get(fileKey) ?? null;
  },
  readObjectHead: async (fileKey: string, maxBytes: number) => {
    routeState.headReadLengths.push(maxBytes);
    return routeState.objectBytes.get(fileKey) ?? new Uint8Array(0);
  },
  deleteObject: async () => undefined,
}));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => routeState.transaction ?? actual.getDb() };
});

vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  getCurrentSession: async () => {
    routeState.sessionReads += 1;
    return routeState.viewerSession;
  },
  requireSessionRole: async (allowedRoles: readonly AppRole[]) => {
    if (!routeState.actorUserId) throw new Error("a route ran with no session staged");
    const session = {
      user: {
        id: routeState.actorUserId,
        role: "platform_ops",
        verifiedRoles: [],
        mfaStatus: "satisfied",
      },
    } as unknown as AuthenticatedSession;
    return assertSessionRole(session, allowedRoles);
  },
}));

import { POST as createRoute } from "@/app/api/platform-ops/reposts/route";
import { DELETE as deleteRoute } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as publishRoute } from "@/app/api/platform-ops/reposts/[competitionId]/publish/route";
import { POST as takedownRoute } from "@/app/api/platform-ops/reposts/[competitionId]/takedown/route";
import { POST as imageUploadRoute } from "@/app/api/platform-ops/reposts/[competitionId]/image-upload-url/route";
import { POST as attachImageRoute } from "@/app/api/platform-ops/reposts/[competitionId]/images/route";
import { POST as hostedImageUploadRoute } from "@/app/api/v1/competitions/[competitionId]/image-upload-url/route";
import { POST as hostedAttachImageRoute } from "@/app/api/v1/competitions/[competitionId]/images/route";
import { DELETE as hostedRemoveImageRoute } from "@/app/api/v1/competitions/[competitionId]/images/[imageId]/route";
import { GET as shareImageRoute } from "@/app/api/v1/competitions/[competitionId]/share-image/[imageId]/route";
import { GET as blurredPosterRoute } from "@/app/api/v1/competitions/[competitionId]/blurred-poster/[imageId]/route";
import { GET as posterRoute } from "@/app/api/v1/competitions/[competitionId]/poster/[imageId]/route";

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
  routeState.storedObjects.clear();
  routeState.objectBytes.clear();
  routeState.viewerSession = null;
  routeState.sessionReads = 0;
  routeState.r2Available = true;
  routeState.storageFails = false;
  routeState.headReadLengths.length = 0;
});

const freshPart = (): string => randomUUID().slice(0, 8);

// Planted directly: no sign-up path creates a platform_ops account here.
const stageStaff = async (tx: Database): Promise<void> => {
  const suffix = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `ops_share_${suffix}@example.test`,
      username: `ops_share_${suffix}`,
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  routeState.actorUserId = row.id;
};

const houseWorkspaceIdOf = async (tx: Database): Promise<string> => {
  const [row] = await tx
    .select({ id: schema.institutions.id })
    .from(schema.institutions)
    .where(eq(schema.institutions.isHouseWorkspace, true));
  if (!row) throw new Error("No house workspace row");
  return row.id;
};

// Planted directly: a published hosted competition and the owner who runs its workspace, who is
// staged as the acting account. A caller may give the competition's id, as the seed scripts do.
const stageHostedCompetition = async (tx: Database, competitionId?: string): Promise<string> => {
  const suffix = freshPart();
  const [owner] = await tx
    .insert(schema.users)
    .values({
      email: `pemilik_share_${suffix}@example.test`,
      username: `pemilik_share_${suffix}`,
      role: "candidate",
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
    })
    .returning({ id: schema.users.id });
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      displayName: `Ruang Uji ${suffix}`,
      slug: `ruang-${suffix}`,
      institutionType: "company",
    })
    .returning({ id: schema.institutions.id });
  if (!owner || !institution) throw new Error("No owner or workspace row");
  await tx.insert(schema.institutionMemberships).values({
    institutionId: institution.id,
    userId: owner.id,
    membershipRole: "institution_owner",
  });
  const [competition] = await tx
    .insert(schema.competitions)
    .values({
      ...(competitionId === undefined ? {} : { id: competitionId }),
      institutionId: institution.id,
      slug: `hosted-share-${suffix}`,
      title: "Lomba hosted",
      status: "published",
      publishedAt: new Date(),
    })
    .returning({ id: schema.competitions.id });
  if (!competition) throw new Error("No hosted competition row");
  routeState.actorUserId = owner.id;
  return competition.id;
};

// ── Calls through the real handlers ──────────────────────────────────────────────────────────

const jsonRequest = (method: string, body?: unknown): Request =>
  new Request("http://localhost/api/platform-ops/reposts", {
    method,
    headers: {
      "content-type": "application/json",
      "x-expected-user-id": routeState.actorUserId ?? "",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(asSentByRepostForm(body)) }),
  });

const paramsOf = (competitionId: string) => ({ params: Promise.resolve({ competitionId }) });

type Reply = {
  status: number;
  body: { repost: { id: string }; fileKey: string; image: { id: string } };
};

const replyOf = async (response: Response): Promise<Reply> => ({
  status: response.status,
  body: (await response.json()) as Reply["body"],
});

const futureDate = (days: number): string =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

const draftFields = (): Record<string, unknown> => ({
  title: "Lomba Uji Gambar Bagikan",
  organizerDisplayName: "Himpunan Uji",
  sourcePlatform: "instagram",
  sourceAccount: "@himpunanuji",
  originalPostUrl: `https://instagram.com/p/${freshPart()}`,
  categories: [
    {
      title: "Cabang Olimpiade",
      registrationEnd: { date: futureDate(10), time: null },
      audience: ["sma_smk"],
      mode: "individual",
      feeState: "free",
      topics: ["olympiad"],
      registrationUrl: `https://lomba.example/daftar/${freshPart()}`,
      location: "online",
    },
  ],
});

const createDraft = async (): Promise<string> => {
  const created = await replyOf(await createRoute(jsonRequest("POST", draftFields())));
  expect(created.status).toBe(201);
  return created.body.repost.id;
};

const publishRepost = async (competitionId: string): Promise<void> => {
  const published = await replyOf(await publishRoute(jsonRequest("POST"), paramsOf(competitionId)));
  expect(published.status).toBe(200);
};

const coloredPng = async (width: number, height: number): Promise<Uint8Array> => {
  const png = await sharp({
    create: { width, height, channels: 3, background: { r: 30, g: 120, b: 200 } },
  })
    .png()
    .toBuffer();
  return new Uint8Array(png);
};

type UploadRoutes = {
  upload: typeof imageUploadRoute;
  attach: typeof attachImageRoute;
};

// Grants, stores and attaches one image through the given routes, the way the form does, and
// returns the id of the image it attached.
const attachThrough = async (
  routes: UploadRoutes,
  competitionId: string,
  bytes: Uint8Array,
): Promise<string> => {
  const grant = await replyOf(
    await routes.upload(
      jsonRequest("POST", { mimeType: "image/png", sizeBytes: bytes.length }),
      paramsOf(competitionId),
    ),
  );
  expect(grant.status).toBe(201);
  const fileKey = grant.body.fileKey;
  routeState.storedObjects.set(fileKey, { sizeBytes: bytes.length, contentType: "image/png" });
  routeState.objectBytes.set(fileKey, bytes);
  const attached = await replyOf(
    await routes.attach(jsonRequest("POST", { fileKey }), paramsOf(competitionId)),
  );
  expect(attached.status).toBe(201);
  return attached.body.image.id;
};

const STAFF_ROUTES: UploadRoutes = { upload: imageUploadRoute, attach: attachImageRoute };
const HOSTED_ROUTES: UploadRoutes = {
  upload: hostedImageUploadRoute,
  attach: hostedAttachImageRoute,
};

const attachPoster = async (competitionId: string, bytes: Uint8Array): Promise<void> => {
  await attachThrough(STAFF_ROUTES, competitionId, bytes);
};

const attachHostedPoster = (competitionId: string, bytes: Uint8Array): Promise<string> =>
  attachThrough(HOSTED_ROUTES, competitionId, bytes);

// The id of the image at position 0, or an id that names no image when the competition has none.
const firstImageIdOf = async (competitionId: string): Promise<string> => {
  const [row] = await routeState
    .transaction!.select({ id: schema.competitionImages.id })
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.competitionId, competitionId))
    .orderBy(asc(schema.competitionImages.position))
    .limit(1);
  return row?.id ?? randomUUID();
};

const shareImageAddress = (competitionId: string, imageId: string): string =>
  `http://localhost/api/v1/competitions/${competitionId}/share-image/${imageId}`;

const getShareImage = async (competitionId: string, imageId?: string): Promise<Response> => {
  const id = imageId ?? (await firstImageIdOf(competitionId));
  return shareImageRoute(new Request(shareImageAddress(competitionId, id)), {
    params: Promise.resolve({ competitionId, imageId: id }),
  });
};

const getBlurredPoster = async (
  competitionId: string,
  imageId?: string,
  query = "",
): Promise<Response> => {
  const id = imageId ?? (await firstImageIdOf(competitionId));
  const address = `http://localhost/api/v1/competitions/${competitionId}/blurred-poster/${id}${query}`;
  return blurredPosterRoute(new Request(address), {
    params: Promise.resolve({ competitionId, imageId: id }),
  });
};

// A poster of black and white upright stripes, each the given number of pixels wide.
const stripedPng = async (
  width: number,
  height: number,
  stripeWidth: number,
): Promise<Uint8Array> => {
  const pixels = Buffer.alloc(width * height);
  for (let index = 0; index < pixels.length; index += 1) {
    const column = index % width;
    pixels[index] = Math.floor(column / stripeWidth) % 2 === 0 ? 0 : 255;
  }
  const png = await sharp(pixels, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
  return new Uint8Array(png);
};

// The spread between the darkest and the lightest pixel of an image, from 0 to 255.
const brightnessSpreadOf = async (jpeg: Buffer): Promise<number> => {
  const { channels } = await sharp(jpeg).greyscale().stats();
  const [grey] = channels;
  return grey!.max - grey!.min;
};

const expectNotFoundWithNoBody = async (response: Response): Promise<void> => {
  expect(response.status).toBe(404);
  expect((await response.arrayBuffer()).byteLength).toBe(0);
};

// ── The poster route ─────────────────────────────────────────────────────────────────────────

// The attach and publish routes sign preview addresses too, so the counts start at the request.
const getPoster = async (competitionId: string, imageId: string): Promise<Response> => {
  routeState.presignGet.mockClear();
  routeState.sessionReads = 0;
  routeState.headReadLengths.length = 0;
  return posterRoute(
    new Request(`http://localhost/api/v1/competitions/${competitionId}/poster/${imageId}`),
    { params: Promise.resolve({ competitionId, imageId }) },
  );
};

const r2KeyOf = async (imageId: string): Promise<string> => {
  const [row] = await routeState
    .transaction!.select({ r2Key: schema.competitionImages.r2Key })
    .from(schema.competitionImages)
    .where(eq(schema.competitionImages.id, imageId));
  if (!row) throw new Error("No image row");
  return row.r2Key;
};

// A signed-in viewer. Whether the account is suspended is all a repost poster reads.
const stageViewer = (options: { suspended: boolean }): void => {
  routeState.viewerSession = {
    user: {
      id: randomUUID(),
      role: "candidate",
      ...(options.suspended ? { suspendedAt: "2026-12-10T00:00:00.000Z" } : {}),
    },
  };
};

const expectPosterOpened = async (
  response: Response,
  imageId: string,
  expected: { contentType: string; fileName: string },
): Promise<void> => {
  const r2Key = await r2KeyOf(imageId);
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe(`https://r2.test/get/${r2Key}?signed=1`);
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  // Only the signature is read, never the whole poster.
  expect(routeState.headReadLengths).toEqual([16]);
  expect(routeState.presignGet.mock.calls).toEqual([
    [
      r2Key,
      300,
      {
        responseContentType: expected.contentType,
        responseContentDisposition: buildContentDisposition("inline", expected.fileName),
      },
    ],
  ]);
};

const expectPosterRefused = async (response: Response): Promise<void> => {
  expect(response.status).toBe(404);
  expect(response.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(await response.text()).toBe("Poster tidak ditemukan.");
  expect(routeState.presignGet).not.toHaveBeenCalled();
};

const coloredJpeg = async (width: number, height: number): Promise<Uint8Array> => {
  const jpeg = await sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 80, b: 40 } },
  })
    .jpeg()
    .toBuffer();
  return new Uint8Array(jpeg);
};

// The PDF signature, then zeros.
const PDF_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0, 0, 0, 0, 0, 0, 0,
]);

// Planted directly: no route in this file sets a hosted competition back, deletes or freezes it.
const setHostedRow = async (
  tx: Database,
  competitionId: string,
  values: Partial<typeof schema.competitions.$inferInsert>,
): Promise<void> => {
  await tx.update(schema.competitions).set(values).where(eq(schema.competitions.id, competitionId));
};

const PNG_OPENED = { contentType: "image/png", fileName: "poster-1.png" };

const describeDb = describe.skipIf(skipWithoutDatabase);

describeDb("the share image of a repost", () => {
  it("answers the first poster as a 1200 px wide JPEG with a one hour cache", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(2400, 1600));
      await attachPoster(competitionId, await coloredPng(600, 400));
      await publishRepost(competitionId);

      const answer = await getShareImage(competitionId);

      expect(answer.status).toBe(200);
      expect(answer.headers.get("Content-Type")).toBe("image/jpeg");
      expect(answer.headers.get("Cache-Control")).toBe("public, max-age=3600, s-maxage=3600");
      const metadata = await sharp(Buffer.from(await answer.arrayBuffer())).metadata();
      expect(metadata.format).toBe("jpeg");
      // The poster at position 0 is 2400 px wide. The one at position 1 would stay 600 px wide.
      expect(metadata.width).toBe(1200);
      expect(metadata.height).toBe(800);
    });
  });

  it("answers 404 when the address carries a query string", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(800, 500));
      await publishRepost(competitionId);
      const imageId = await firstImageIdOf(competitionId);
      const withQuery = await shareImageRoute(
        new Request(`${shareImageAddress(competitionId, imageId)}?n=1`),
        { params: Promise.resolve({ competitionId, imageId }) },
      );

      const plain = await getShareImage(competitionId);

      expect(plain.status).toBe(200);
      await expectNotFoundWithNoBody(withQuery);
    });
  });

  it("does not enlarge a poster narrower than 1200 px", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(800, 500));
      await publishRepost(competitionId);

      const answer = await getShareImage(competitionId);

      expect(answer.status).toBe(200);
      const metadata = await sharp(Buffer.from(await answer.arrayBuffer())).metadata();
      expect(metadata.width).toBe(800);
    });
  });

  it("answers 404 for a taken-down repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      await publishRepost(competitionId);
      const imageId = await firstImageIdOf(competitionId);
      expect((await getShareImage(competitionId, imageId)).status).toBe(200);

      const taken = await replyOf(
        await takedownRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(competitionId),
        ),
      );
      expect(taken.status).toBe(200);

      await expectNotFoundWithNoBody(await getShareImage(competitionId, imageId));
    });
  });

  it("answers 404 for a draft, a deleted repost, a hosted competition with no poster, an unknown id and a repost with no poster", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const draftId = await createDraft();
      await attachPoster(draftId, await coloredPng(1400, 900));
      const draftImageId = await firstImageIdOf(draftId);

      // Only a draft can be deleted, so the deleted repost is a draft that carried a poster.
      const deletedId = await createDraft();
      await attachPoster(deletedId, await coloredPng(1400, 900));
      const deletedImageId = await firstImageIdOf(deletedId);
      const deleted = await replyOf(await deleteRoute(jsonRequest("DELETE"), paramsOf(deletedId)));
      expect(deleted.status).toBe(200);

      const noPosterId = await createDraft();
      await publishRepost(noPosterId);

      // Planted directly: a hosted competition has no create path here. This one holds no poster, so
      // it has none to share.
      const [hosted] = await tx
        .insert(schema.competitions)
        .values({
          institutionId: await houseWorkspaceIdOf(tx),
          slug: `hosted-share-${freshPart()}`,
          title: "Lomba hosted",
          status: "published",
          publishedAt: new Date(),
        })
        .returning({ id: schema.competitions.id });
      if (!hosted) throw new Error("No hosted competition row");

      const withNoSharedImage: Array<[string, string]> = [
        [draftId, draftImageId],
        [deletedId, deletedImageId],
        [hosted.id, randomUUID()],
        [randomUUID(), randomUUID()],
        [noPosterId, randomUUID()],
      ];
      for (const [competitionId, imageId] of withNoSharedImage) {
        await expectNotFoundWithNoBody(await getShareImage(competitionId, imageId));
      }
    });
  });

  it("answers 404 for a stored PNG over the pixel limit", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(6400, 6400));
      await publishRepost(competitionId);

      await expectNotFoundWithNoBody(await getShareImage(competitionId));
    });
  });

  it("answers 404 for bytes that are not an image under a poster key", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      const svg = new TextEncoder().encode(
        '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>',
      );
      await attachPoster(competitionId, svg);
      await publishRepost(competitionId);

      await expectNotFoundWithNoBody(await getShareImage(competitionId));
    });
  });

  it("answers 404 for the repost of a suspended workspace", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      await publishRepost(competitionId);
      const imageId = await firstImageIdOf(competitionId);
      expect((await getShareImage(competitionId, imageId)).status).toBe(200);
      // Planted directly: no route in this file suspends a workspace.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, await houseWorkspaceIdOf(tx)));

      await expectNotFoundWithNoBody(await getShareImage(competitionId, imageId));
    });
  });

  it("answers 404 for a stored poster that sharp cannot decode", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      const grant = await replyOf(
        await imageUploadRoute(
          jsonRequest("POST", { mimeType: "image/png", sizeBytes: 2000 }),
          paramsOf(competitionId),
        ),
      );
      const fileKey = grant.body.fileKey;
      const undecodable = new Uint8Array(2000);
      undecodable.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "image/png" });
      routeState.objectBytes.set(fileKey, undecodable);
      await attachImageRoute(jsonRequest("POST", { fileKey }), paramsOf(competitionId));
      await publishRepost(competitionId);

      await expectNotFoundWithNoBody(await getShareImage(competitionId));
    });
  });
});

describeDb("the blurred poster of a repost", () => {
  it("answers the first poster as a 1200 px wide JPEG with a one hour cache", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(2400, 1600));
      await publishRepost(competitionId);

      const answer = await getBlurredPoster(competitionId);

      expect(answer.status).toBe(200);
      expect(answer.headers.get("Content-Type")).toBe("image/jpeg");
      expect(answer.headers.get("Cache-Control")).toBe("public, max-age=3600, s-maxage=3600");
      const metadata = await sharp(Buffer.from(await answer.arrayBuffer())).metadata();
      expect(metadata.format).toBe("jpeg");
      expect(metadata.width).toBe(1200);
      // The 12 px wide copy of a 3:2 poster is 8 px high, so the enlarged copy keeps the 3:2 shape.
      expect(metadata.height).toBe(800);
    });
  });

  // Stripes 2 px wide stand for small print. Stripes 50 and 75 px wide stand for print as large as
  // 24 and 16 characters across the poster, which a copy only a little sharper than the one served
  // keeps (measured on 75 px stripes: a spread of 232 at 16 px of detail against 79 at 12).
  it.each([
    { stripeWidth: 2, mostSpreadLeft: 40 },
    { stripeWidth: 50, mostSpreadLeft: 110 },
    { stripeWidth: 75, mostSpreadLeft: 120 },
  ])(
    "flattens stripes $stripeWidth px wide, which the share image keeps",
    async ({ stripeWidth, mostSpreadLeft }) => {
      await inRollback(async (tx) => {
        await stageStaff(tx);
        const competitionId = await createDraft();
        await attachPoster(competitionId, await stripedPng(1200, 800, stripeWidth));
        await publishRepost(competitionId);

        const blurred = Buffer.from(await (await getBlurredPoster(competitionId)).arrayBuffer());
        const shared = Buffer.from(await (await getShareImage(competitionId)).arrayBuffer());

        expect(await brightnessSpreadOf(shared)).toBeGreaterThan(200);
        expect(await brightnessSpreadOf(blurred)).toBeLessThan(mostSpreadLeft);
      });
    },
  );

  it("keeps the blurred copy of a very tall and of a very wide poster inside 1200 by 2400 px", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const tallId = await createDraft();
      await attachPoster(tallId, await coloredPng(100, 8000));
      await publishRepost(tallId);
      const wideId = await createDraft();
      await attachPoster(wideId, await coloredPng(3000, 300));
      await publishRepost(wideId);

      const tall = await getBlurredPoster(tallId);
      const wide = await getBlurredPoster(wideId);

      expect(tall.status).toBe(200);
      expect(wide.status).toBe(200);
      const tallSize = await sharp(Buffer.from(await tall.arrayBuffer())).metadata();
      const wideSize = await sharp(Buffer.from(await wide.arrayBuffer())).metadata();
      expect(tallSize.height).toBe(2400);
      expect(tallSize.width).toBeLessThanOrEqual(1200);
      expect(wideSize.width).toBe(1200);
      expect(wideSize.height).toBeLessThanOrEqual(2400);
    });
  });

  it("answers 404 for an id spelled another way than the database prints it, and for text that is no id", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      await publishRepost(competitionId);
      const imageId = await firstImageIdOf(competitionId);
      expect((await getBlurredPoster(competitionId, imageId)).status).toBe(200);

      const otherSpellings = [
        [competitionId.toUpperCase(), imageId],
        [competitionId, imageId.toUpperCase()],
        [`{${competitionId}}`, imageId],
        [competitionId.replaceAll("-", ""), imageId],
        ["bukan-id", imageId],
        [competitionId, "bukan-id"],
      ] as const;
      for (const [spelledCompetitionId, spelledImageId] of otherSpellings) {
        await expectNotFoundWithNoBody(
          await getBlurredPoster(spelledCompetitionId, spelledImageId),
        );
      }
    });
  });

  it("answers 404 when the address carries a query string", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      await publishRepost(competitionId);

      await expectNotFoundWithNoBody(await getBlurredPoster(competitionId, undefined, "?w=1"));
    });
  });

  it("answers 404 for a poster that is not the first and for a draft", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      const secondImageId = await attachThrough(
        STAFF_ROUTES,
        competitionId,
        await coloredPng(600, 400),
      );
      await expectNotFoundWithNoBody(await getBlurredPoster(competitionId));
      await publishRepost(competitionId);

      expect((await getBlurredPoster(competitionId)).status).toBe(200);
      await expectNotFoundWithNoBody(await getBlurredPoster(competitionId, secondImageId));
    });
  });

  it("answers 404 for a taken-down repost", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      await publishRepost(competitionId);
      const imageId = await firstImageIdOf(competitionId);
      expect((await getBlurredPoster(competitionId, imageId)).status).toBe(200);

      const taken = await replyOf(
        await takedownRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(competitionId),
        ),
      );
      expect(taken.status).toBe(200);

      await expectNotFoundWithNoBody(await getBlurredPoster(competitionId, imageId));
    });
  });
});

describeDb("the share image of a hosted competition", () => {
  it("answers the first poster of a published hosted competition", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const firstId = await attachHostedPoster(competitionId, await coloredPng(2400, 1600));
      await attachHostedPoster(competitionId, await coloredPng(600, 400));

      const answer = await getShareImage(competitionId, firstId);

      expect(answer.status).toBe(200);
      expect(answer.headers.get("Content-Type")).toBe("image/jpeg");
      expect(answer.headers.get("Cache-Control")).toBe("public, max-age=3600, s-maxage=3600");
    });
  });

  it("answers 404 for an image that is not the first", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      await attachHostedPoster(competitionId, await coloredPng(2400, 1600));
      const secondId = await attachHostedPoster(competitionId, await coloredPng(600, 400));

      await expectNotFoundWithNoBody(await getShareImage(competitionId, secondId));
    });
  });

  it("answers 404 after the first poster is removed", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const firstId = await attachHostedPoster(competitionId, await coloredPng(2400, 1600));
      await attachHostedPoster(competitionId, await coloredPng(600, 400));
      const removed = await hostedRemoveImageRoute(jsonRequest("DELETE"), {
        params: Promise.resolve({ competitionId, imageId: firstId }),
      });
      expect(removed.status).toBe(200);

      await expectNotFoundWithNoBody(await getShareImage(competitionId, firstId));
    });
  });
});

describeDb("the poster route of a hosted competition (real database)", () => {
  it("opens each poster signed out with the type its bytes show, and reads no session", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const firstId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
      // Stored under a PNG upload grant, so its type can only come from its bytes.
      const secondId = await attachHostedPoster(competitionId, await coloredJpeg(1200, 1500));

      const first = await getPoster(competitionId, firstId);
      await expectPosterOpened(first, firstId, PNG_OPENED);
      expect(routeState.sessionReads).toBe(0);

      const second = await getPoster(competitionId, secondId);
      await expectPosterOpened(second, secondId, {
        contentType: "image/jpeg",
        fileName: "poster-2.jpg",
      });
      expect(routeState.sessionReads).toBe(0);
    });
  });

  it.each([{ status: "draft" as const }, { status: "archived" as const }])(
    "refuses a hosted competition set to $status, whose poster opened while published",
    async ({ status }) => {
      await inRollback(async (tx) => {
        const competitionId = await stageHostedCompetition(tx);
        const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
        await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

        await setHostedRow(tx, competitionId, { status });

        await expectPosterRefused(await getPoster(competitionId, imageId));
      });
    },
  );

  it("refuses a deleted hosted competition, whose poster opened before", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

      await setHostedRow(tx, competitionId, { deletedAt: new Date() });

      await expectPosterRefused(await getPoster(competitionId, imageId));
    });
  });

  it("opens the poster of a frozen hosted competition, whose page stays reachable", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));

      await setHostedRow(tx, competitionId, {
        frozenAt: new Date(),
        frozenReason: "Uji pembekuan.",
      });

      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);
    });
  });

  it("refuses another institution's poster under this competition's id, and opens it under its own", async () => {
    await inRollback(async (tx) => {
      const ownId = await stageHostedCompetition(tx);
      const otherId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(otherId, await coloredPng(1200, 1500));

      await expectPosterRefused(await getPoster(ownId, imageId));
      await expectPosterOpened(await getPoster(otherId, imageId), imageId, PNG_OPENED);
    });
  });

  it("refuses a poster whose stored object is missing, and opens it while stored", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

      const r2Key = await r2KeyOf(imageId);
      routeState.storedObjects.delete(r2Key);
      routeState.objectBytes.delete(r2Key);

      await expectPosterRefused(await getPoster(competitionId, imageId));
    });
  });

  it("refuses every poster while storage is off, and opens it while on", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

      routeState.r2Available = false;

      await expectPosterRefused(await getPoster(competitionId, imageId));
    });
  });

  it("answers 500 with no caching when storage fails, and opens the poster while it works", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

      routeState.storageFails = true;
      const failed = await getPoster(competitionId, imageId);

      expect(failed.status).toBe(500);
      expect(failed.headers.get("Cache-Control")).toBe("private, no-store");
      expect(routeState.presignGet).not.toHaveBeenCalled();
    });
  });

  it("opens the poster of a hosted competition whose id is not a uuid, as seeded ones are", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx, `seed-comp-poster-${freshPart()}`);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));

      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);
    });
  });

  it("refuses an id that is no id and an uppercase copy of a real id, and opens under the real ids", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

      await expectPosterRefused(await getPoster(competitionId, "bukan-id"));
      await expectPosterRefused(await getPoster(competitionId, imageId.toUpperCase()));
      await expectPosterRefused(await getPoster(competitionId.toUpperCase(), imageId));
    });
  });

  // The NUL requests come last: one that reached the database would end the test's transaction.
  it("refuses an id holding a NUL before any read, and opens the poster under the real ids", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      const imageId = await attachHostedPoster(competitionId, await coloredPng(1200, 1500));
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

      await expectPosterRefused(await getPoster(competitionId, `${imageId}\u0000`));
      await expectPosterRefused(await getPoster(`${competitionId}\u0000`, imageId));
    });
  });
});

describeDb("the poster route of a staff repost (real database)", () => {
  it("opens a poster only for a signed-in viewer who is not suspended", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      const secondId = await attachThrough(
        STAFF_ROUTES,
        competitionId,
        await coloredPng(900, 1400),
      );
      await publishRepost(competitionId);

      await expectPosterRefused(await getPoster(competitionId, secondId));
      expect(routeState.sessionReads).toBe(1);

      stageViewer({ suspended: true });
      await expectPosterRefused(await getPoster(competitionId, secondId));

      stageViewer({ suspended: false });
      await expectPosterOpened(await getPoster(competitionId, secondId), secondId, {
        contentType: "image/png",
        fileName: "poster-2.png",
      });
    });
  });

  it("refuses a poster to a session with no role, and opens it to the same session with a role", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      const secondId = await attachThrough(
        STAFF_ROUTES,
        competitionId,
        await coloredPng(900, 1400),
      );
      await publishRepost(competitionId);

      const viewerId = randomUUID();
      routeState.viewerSession = { user: { id: viewerId } };
      await expectPosterRefused(await getPoster(competitionId, secondId));

      routeState.viewerSession = { user: { id: viewerId, role: "candidate" } };
      await expectPosterOpened(await getPoster(competitionId, secondId), secondId, {
        contentType: "image/png",
        fileName: "poster-2.png",
      });
    });
  });

  it("refuses a taken-down repost, whose poster opened before", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      await publishRepost(competitionId);
      const imageId = await firstImageIdOf(competitionId);
      stageViewer({ suspended: false });
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);

      const taken = await replyOf(
        await takedownRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(competitionId),
        ),
      );
      expect(taken.status).toBe(200);

      await expectPosterRefused(await getPoster(competitionId, imageId));
    });
  });

  it("refuses the repost of a suspended workspace, whose poster opened before", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, await coloredPng(1400, 900));
      await publishRepost(competitionId);
      const imageId = await firstImageIdOf(competitionId);
      stageViewer({ suspended: false });
      await expectPosterOpened(await getPoster(competitionId, imageId), imageId, PNG_OPENED);
      // Planted directly: no route in this file suspends a workspace.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, await houseWorkspaceIdOf(tx)));

      await expectPosterRefused(await getPoster(competitionId, imageId));
    });
  });

  it("refuses a draft and a deleted draft, and opens the poster once published", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      stageViewer({ suspended: false });
      const draftId = await createDraft();
      await attachPoster(draftId, await coloredPng(1400, 900));
      const draftImageId = await firstImageIdOf(draftId);

      const deletedId = await createDraft();
      await attachPoster(deletedId, await coloredPng(1400, 900));
      const deletedImageId = await firstImageIdOf(deletedId);
      const deleted = await replyOf(await deleteRoute(jsonRequest("DELETE"), paramsOf(deletedId)));
      expect(deleted.status).toBe(200);

      await expectPosterRefused(await getPoster(draftId, draftImageId));
      await expectPosterRefused(await getPoster(deletedId, deletedImageId));

      await publishRepost(draftId);

      await expectPosterOpened(await getPoster(draftId, draftImageId), draftImageId, PNG_OPENED);
    });
  });

  it("refuses stored bytes that are not a JPEG, PNG or WebP, and opens the PNG beside them", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const competitionId = await createDraft();
      await attachPoster(competitionId, PDF_BYTES);
      const pngId = await attachThrough(STAFF_ROUTES, competitionId, await coloredPng(1200, 1500));
      await publishRepost(competitionId);
      stageViewer({ suspended: false });
      const pdfId = await firstImageIdOf(competitionId);

      await expectPosterRefused(await getPoster(competitionId, pdfId));
      await expectPosterOpened(await getPoster(competitionId, pngId), pngId, {
        contentType: "image/png",
        fileName: "poster-2.png",
      });
    });
  });
});

// ── The poster at one place, for the connector ───────────────────────────────────────────────

describeDb("the poster of a repost at one place", () => {
  const stageRepostWithPosters = async (count: number) => {
    const competitionId = await createDraft();
    const imageIds: string[] = [];
    for (let attached = 0; attached < count; attached += 1) {
      const bytes = await coloredPng(600, 400);
      imageIds.push(await attachThrough(STAFF_ROUTES, competitionId, bytes));
    }
    return { competitionId, imageIds };
  };

  const posterAt = async (competitionId: string, place: number) =>
    findPublicRepostPosterAt(competitionId, place);

  const NOTHING = { posterCount: 0, poster: null };

  it("finds the poster at each place and counts them", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId, imageIds } = await stageRepostWithPosters(3);
      await publishRepost(competitionId);

      for (const [index, imageId] of imageIds.entries()) {
        const r2Key = await r2KeyOf(imageId);
        const found = await posterAt(competitionId, index + 1);

        expect(found.posterCount).toBe(3);
        expect(found.poster).toMatchObject({ imageId, r2Key });
      }
    });
  });

  it("gives no poster past the last one", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId } = await stageRepostWithPosters(2);
      await publishRepost(competitionId);
      const withNone = await createDraft();
      await publishRepost(withNone);

      expect(await posterAt(competitionId, 3)).toEqual({ posterCount: 2, poster: null });
      expect(await posterAt(withNone, 1)).toEqual(NOTHING);
    });
  });

  it("gives nothing of a hosted competition", async () => {
    await inRollback(async (tx) => {
      const competitionId = await stageHostedCompetition(tx);
      await attachHostedPoster(competitionId, await coloredPng(600, 400));

      expect(await posterAt(competitionId, 1)).toEqual(NOTHING);
    });
  });

  it("gives nothing of a draft, a taken-down repost, a deleted one and the repost of a suspended workspace", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const draft = await stageRepostWithPosters(1);
      // Only a draft can be deleted, so the deleted repost is a draft that carried a poster.
      const deleted = await stageRepostWithPosters(1);
      const removed = await replyOf(
        await deleteRoute(jsonRequest("DELETE"), paramsOf(deleted.competitionId)),
      );
      expect(removed.status).toBe(200);
      const takenDown = await stageRepostWithPosters(1);
      await publishRepost(takenDown.competitionId);
      expect((await posterAt(takenDown.competitionId, 1)).posterCount).toBe(1);
      const taken = await replyOf(
        await takedownRoute(
          jsonRequest("POST", { reason: "Lomba dibatalkan." }),
          paramsOf(takenDown.competitionId),
        ),
      );
      expect(taken.status).toBe(200);
      const suspended = await stageRepostWithPosters(1);
      await publishRepost(suspended.competitionId);
      expect((await posterAt(suspended.competitionId, 1)).posterCount).toBe(1);

      expect(await posterAt(draft.competitionId, 1)).toEqual(NOTHING);
      expect(await posterAt(deleted.competitionId, 1)).toEqual(NOTHING);
      expect(await posterAt(takenDown.competitionId, 1)).toEqual(NOTHING);
      // Planted directly: no route in this file suspends a workspace.
      await tx
        .update(schema.institutions)
        .set({ suspendedAt: new Date() })
        .where(eq(schema.institutions.id, await houseWorkspaceIdOf(tx)));
      expect(await posterAt(suspended.competitionId, 1)).toEqual(NOTHING);
    });
  });

  it("marks only the first poster as first", async () => {
    await inRollback(async (tx) => {
      await stageStaff(tx);
      const { competitionId } = await stageRepostWithPosters(3);
      await publishRepost(competitionId);

      const firstness: boolean[] = [];
      for (const place of [1, 2, 3]) {
        const { poster } = await posterAt(competitionId, place);
        firstness.push(poster!.isFirst);
      }

      expect(firstness).toEqual([true, false, false]);
    });
  });
});
