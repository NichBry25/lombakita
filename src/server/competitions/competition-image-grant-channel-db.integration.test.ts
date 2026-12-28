// @vitest-environment node

// The poster's upload addresses, asked for a repost of another channel. The reposts and the claim
// are made through the production routes, and every test runs in a transaction that is rolled back.

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/server/db/client";
import { assertSessionRole, type AuthenticatedSession } from "@/server/auth/access-core";
import type { AppRole } from "@/lib/access/roles";
import { skipWithoutDatabase } from "@/server/testing/database-url";

const routeState = vi.hoisted(() => ({
  transaction: null as Database | null,
  actorUserId: null as string | null,
  actorRole: "platform_ops" as string,
  storedObjects: new Map<string, { sizeBytes: number; contentType: string | null }>(),
  scheduled: [] as Array<() => unknown>,
  signedKeys: [] as string[],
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
  generatePresignedPutUrl: async (fileKey: string) => {
    routeState.signedKeys.push(fileKey);
    return `https://r2.test/${fileKey}?signed=1`;
  },
  generatePresignedGetUrl: async (fileKey: string) => `https://r2.test/get/${fileKey}?signed=1`,
  headObject: async (fileKey: string) => routeState.storedObjects.get(fileKey) ?? null,
  deleteObject: async () => undefined,
}));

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

import { POST as posterImageUploadRoute } from "@/app/api/v1/reposts/[competitionId]/image-upload-url/route";
import { POST as posterAttachImageRoute } from "@/app/api/v1/reposts/[competitionId]/images/route";
import { POST as posterGuidebookUploadRoute } from "@/app/api/v1/reposts/[competitionId]/guidebook-upload-url/route";
import { POST as posterReadingDocumentUploadRoute } from "@/app/api/v1/reposts/[competitionId]/reading-document-upload-url/route";
import { competitionImageKeyPrefix } from "@/server/competitions/competition-image-service";
import {
  actAs,
  bindRouteState,
  closeFixtureDatabase,
  createStaffRepostDraft,
  inRollback,
  jsonRequest,
  moveIntoWorkspace,
  paramsOf,
  publishedStaffRepost,
  reply,
  repostFields,
  seedOrganizer,
} from "@/server/testing/open-competition-fixtures";

bindRouteState(routeState);

afterAll(async () => {
  await closeFixtureDatabase();
});

beforeEach(() => {
  routeState.transaction = null;
  routeState.actorUserId = null;
  routeState.storedObjects.clear();
  routeState.scheduled.length = 0;
  routeState.signedKeys.length = 0;
});

const NOT_FOUND = {
  status: 404,
  body: { error: expect.objectContaining({ code: "repost_not_found" }) },
};

const askUploadAddress = async (competitionId: string) => {
  const file = { mimeType: "image/png", sizeBytes: 2000 };
  return reply(await posterImageUploadRoute(jsonRequest("POST", file), paramsOf(competitionId)));
};

const attachStoredPicture = async (competitionId: string) => {
  const fileKey = `${competitionImageKeyPrefix(competitionId)}0f8fad5b-d9cb-469f-a165-70867728950e.png`;
  routeState.storedObjects.set(fileKey, { sizeBytes: 2000, contentType: "image/png" });
  return reply(
    await posterAttachImageRoute(jsonRequest("POST", { fileKey }), paramsOf(competitionId)),
  );
};

describe.skipIf(skipWithoutDatabase)("the poster's upload address for a staff repost", () => {
  it("is refused to the staff member as the attach is, and nothing is signed", async () =>
    inRollback(async (tx) => {
      const competitionId = await createStaffRepostDraft(tx, repostFields());

      const grant = await askUploadAddress(competitionId);

      expect(routeState.signedKeys).toEqual([]);
      expect(grant).toEqual(NOT_FOUND);
      expect(await attachStoredPicture(competitionId)).toEqual(grant);
    }));

  it("is refused to the claimant of a claimed staff repost, as the attach is", async () =>
    inRollback(async (tx) => {
      const competitionId = await publishedStaffRepost(tx);
      const organizer = await seedOrganizer(tx, "Himpunan Pengklaim");
      await moveIntoWorkspace(tx, competitionId, organizer);
      actAs(organizer.userId, "candidate");

      const attached = await attachStoredPicture(competitionId);
      const grant = await askUploadAddress(competitionId);

      expect(attached).toEqual(NOT_FOUND);
      expect(grant).toEqual(attached);
      expect(routeState.signedKeys).toEqual([]);
    }));
});

describe.skipIf(skipWithoutDatabase)("an account without edit right on a staff repost", () => {
  it.each([
    ["picture", posterImageUploadRoute, "image/png"],
    ["guidebook", posterGuidebookUploadRoute, "application/pdf"],
    ["reading document", posterReadingDocumentUploadRoute, "application/pdf"],
  ])("reads it as not found at the %s upload address", async (_kind, uploadRoute, mimeType) =>
    inRollback(async (tx) => {
      const competitionId = await createStaffRepostDraft(tx, repostFields());
      const stranger = await seedOrganizer(tx, "Himpunan Lain");
      actAs(stranger.userId, "candidate");
      const file = { mimeType, sizeBytes: 2000 };

      const grant = await reply(
        await uploadRoute(jsonRequest("POST", file), paramsOf(competitionId)),
      );

      expect(grant).toEqual(NOT_FOUND);
      expect(routeState.signedKeys).toEqual([]);
    }),
  );
});
