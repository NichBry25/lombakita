// @vitest-environment node
//
// The one request limit of the three public competition reads, through each route's GET. The Redis
// client is a stand-in that keeps a real count per key, so the limiter itself runs as it does with a
// live Redis.

import { beforeEach, describe, expect, it, vi } from "vitest";

const { redisState, listPublicCompetitions, getPublicCompetitionDetail, getPublicRepostTeaser } =
  vi.hoisted(() => ({
    redisState: { counts: new Map<string, number>(), isDown: false },
    listPublicCompetitions: vi.fn(),
    getPublicCompetitionDetail: vi.fn(),
    getPublicRepostTeaser: vi.fn(),
  }));

vi.mock("@/server/redis/client", () => ({
  getRedisClient: () => ({
    status: "ready",
    incr: async (key: string) => {
      if (redisState.isDown) throw new Error("Redis does not answer");
      const count = (redisState.counts.get(key) ?? 0) + 1;
      redisState.counts.set(key, count);
      return count;
    },
    expire: async () => 1,
    ttl: async () => 60,
  }),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, redisUrl: "redis://stand-in" } };
});

vi.mock("@/server/competitions/competition-public-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/competitions/competition-public-service")>()),
  listPublicCompetitions,
  getPublicCompetitionDetail,
}));

vi.mock("@/server/reposts/repost-public-read", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/reposts/repost-public-read")>()),
  getPublicRepostTeaser,
}));

import { GET as singleGET } from "@/app/api/open/v1/competitions/[institutionSlug]/[slug]/route";
import { GET as searchGET } from "@/app/api/open/v1/competitions/route";
import { GET as listGET } from "@/app/api/v1/competitions/route";

const requestFrom = (address: string, path: string): Request =>
  new Request(`http://localhost${path}`, { headers: { "x-forwarded-for": address } });

type PublicRead = {
  route: string;
  send: (address: string) => Promise<Response>;
  read: typeof listPublicCompetitions;
};

const SEARCH: PublicRead = {
  route: "GET /api/open/v1/competitions",
  send: (address) => searchGET(requestFrom(address, "/api/open/v1/competitions")),
  read: listPublicCompetitions,
};

const SINGLE: PublicRead = {
  route: "GET /api/open/v1/competitions/[institutionSlug]/[slug]",
  send: (address) =>
    singleGET(requestFrom(address, "/api/open/v1/competitions/penyelenggara/lomba"), {
      params: Promise.resolve({ institutionSlug: "penyelenggara", slug: "lomba" }),
    }),
  read: getPublicCompetitionDetail,
};

const LIST: PublicRead = {
  route: "GET /api/v1/competitions",
  send: (address) => listGET(requestFrom(address, "/api/v1/competitions")),
  read: listPublicCompetitions,
};

const ROUTES = [SEARCH, SINGLE, LIST];

const sendTimes = async (
  route: PublicRead,
  address: string,
  times: number,
): Promise<Response[]> => {
  const responses: Response[] = [];
  for (let sent = 0; sent < times; sent += 1) {
    responses.push(await route.send(address));
  }
  return responses;
};

beforeEach(() => {
  vi.clearAllMocks();
  redisState.counts.clear();
  redisState.isDown = false;
  listPublicCompetitions.mockResolvedValue({
    data: [],
    meta: { total: 0, page: 1, limit: 20, totalPages: 0, searchEngine: "db" },
  });
  getPublicCompetitionDetail.mockResolvedValue(null);
});

describe("the public competition read limit", () => {
  it.each(ROUTES)(
    "the 61st request in a minute from one address is refused and reads nothing: $route",
    async (publicRead) => {
      await sendTimes(publicRead, "203.0.113.1", 60);

      const refused = await publicRead.send("203.0.113.1");

      expect(refused.status).toBe(429);
      expect(refused.headers.get("Retry-After")).toBeTruthy();
      const body = (await refused.json()) as { error: { code: string } };
      expect(body.error.code).toBe("rate_limited");
      expect(publicRead.read).toHaveBeenCalledTimes(60);
    },
  );

  it("the three routes share one count", async () => {
    for (const publicRead of ROUTES) {
      await sendTimes(publicRead, "203.0.113.2", 20);
    }

    for (const publicRead of ROUTES) {
      const refused = await publicRead.send("203.0.113.2");
      expect(refused.status).toBe(429);
    }
  });

  it("another address is not refused", async () => {
    await sendTimes(SEARCH, "203.0.113.3", 60);

    const response = await SEARCH.send("203.0.113.4");

    expect(response.status).toBe(200);
  });

  it("a Redis that does not answer refuses nobody", async () => {
    redisState.isDown = true;

    const responses = await sendTimes(SEARCH, "203.0.113.5", 61);

    expect(responses.map((response) => response.status)).toEqual(Array(61).fill(200));
  });
});
