// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const offerCaptainRole = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true as const, offerId: "offer-1" })),
);

const signedIn = vi.hoisted(() => ({ userId: "user-captain" }));
const checkFixedWindowLimit = vi.hoisted(() => vi.fn());

vi.mock("@/server/teams/team-captain-offer-service", () => ({ offerCaptainRole }));

vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => ({ user: { id: signedIn.userId, role: "candidate" } }),
}));

// A counter in memory that answers as the Redis window does: allowed up to the limit of its key.
vi.mock("@/server/redis/rate-limit", () => ({ checkFixedWindowLimit }));

const countInMemory = () => {
  const counts = new Map<string, number>();
  return async ({ key, limit }: { key: string; limit: number }) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count <= limit) return { allowed: true, retryAfterSeconds: 0 };
    return { allowed: false, retryAfterSeconds: 120 };
  };
};

import { POST } from "./route";

const offer = async (payload: Record<string, unknown>): Promise<Response> => {
  const request = new Request("https://lombakita.test/api/v1/teams/team-1/captain-offers", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Expected-User-Id": signedIn.userId },
    body: JSON.stringify(payload),
  });
  return POST(request, { params: Promise.resolve({ teamId: "team-1" }) });
};

beforeEach(() => {
  offerCaptainRole.mockClear();
  checkFixedWindowLimit.mockReset();
  checkFixedWindowLimit.mockImplementation(countInMemory());
  signedIn.userId = "user-captain";
});

describe("whom a captain offer names", () => {
  it.each([
    ["the membership id", { membershipId: "m-2" }, { membershipId: "m-2" }],
    ["the account id of the release before", { toUserId: "user-b" }, { userId: "user-b" }],
  ])("passes on %s", async (_name, payload, target) => {
    const response = await offer(payload);

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ offerId: "offer-1" });
    expect(offerCaptainRole).toHaveBeenCalledWith("user-captain", "team-1", target);
  });

  it.each([
    ["both", { membershipId: "m-2", toUserId: "user-b" }],
    ["neither", {}],
    ["an empty membership id", { membershipId: "" }],
  ])("refuses %s before the service is asked", async (_name, payload) => {
    const response = await offer(payload);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "team_invalid_payload" } });
    expect(offerCaptainRole).not.toHaveBeenCalled();
  });
});

describe("the budget of captain offers", () => {
  const offerMember = () => offer({ membershipId: "m-2" });

  it("refuses the 31st try of one account, calls no service and leaves another account alone", async () => {
    for (let tried = 0; tried < 30; tried += 1) {
      expect((await offerMember()).status).toBe(201);
    }
    offerCaptainRole.mockClear();

    const refused = await offerMember();

    expect(offerCaptainRole).not.toHaveBeenCalled();
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("120");
    expect(await refused.json()).toEqual({
      error: {
        code: "rate_limited",
        message: "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
      },
    });
    signedIn.userId = "user-other-captain";
    expect((await offerMember()).status).toBe(201);
    expect(offerCaptainRole).toHaveBeenCalledOnce();
  });

  it("counts 30 requests in 10 minutes per account, in a budget of its own", async () => {
    await offerMember();

    expect(checkFixedWindowLimit.mock.calls).toEqual([
      [{ key: "rl:captain-offer:user-captain", limit: 30, windowSeconds: 600 }],
    ]);
  });
});
