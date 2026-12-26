// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const offerCaptainRole = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true as const, offerId: "offer-1" })),
);

vi.mock("@/server/teams/team-captain-offer-service", () => ({ offerCaptainRole }));

vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => ({ user: { id: "user-captain", role: "candidate" } }),
}));

import { POST } from "./route";

const offer = async (payload: Record<string, unknown>): Promise<Response> => {
  const request = new Request("https://lombakita.test/api/v1/teams/team-1/captain-offers", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Expected-User-Id": "user-captain" },
    body: JSON.stringify(payload),
  });
  return POST(request, { params: Promise.resolve({ teamId: "team-1" }) });
};

beforeEach(() => {
  offerCaptainRole.mockClear();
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
