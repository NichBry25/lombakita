// @vitest-environment node

// The bounds of the takedown request route, through the real route handler. The window counter is
// kept in memory in place of Redis, and the two service steps are doubles, because the order of the
// bounds against the parse and the live check is what is read here. The requests themselves, against
// real rows, are in repost-moderation-db.integration.test.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RepostError } from "@/server/reposts/repost-error";

const mocks = vi.hoisted(() => ({
  checkedKeys: [] as string[],
  refuseCompetitionBound: false,
  readTakedownRequestOnLiveRepost: vi.fn(),
  storeTakedownRequest: vi.fn(),
}));

vi.mock("@/server/redis/rate-limit", () => ({
  checkFixedWindowLimit: async (input: { key: string }) => {
    mocks.checkedKeys.push(input.key);
    const refused =
      mocks.refuseCompetitionBound && input.key.startsWith("rl:repost-takedown-competition:");
    return refused
      ? { allowed: false, retryAfterSeconds: 3600 }
      : { allowed: true, retryAfterSeconds: 0 };
  },
}));

vi.mock("@/server/reposts/repost-takedown-request-service", () => ({
  readTakedownRequestOnLiveRepost: mocks.readTakedownRequestOnLiveRepost,
  storeTakedownRequest: mocks.storeTakedownRequest,
}));

import { POST } from "./route";

const COMPETITION_ID = "11111111-1111-4111-8111-111111111111";
const SENDER_EMAIL = "penyelenggara@contoh.test";
const IP_KEY_PREFIX = "rl:repost-takedown-ip:";
const COMPETITION_KEY_PREFIX = "rl:repost-takedown-competition:";

const OTHER_SENDER_EMAIL = "narahubung@contoh.test";
const CLIENT_ADDRESS = "198.51.100.9";

const postRequest = (requesterEmail: string, addressHeaders: Record<string, string>): Request =>
  new Request("http://localhost/api/test", {
    method: "POST",
    headers: { "content-type": "application/json", ...addressHeaders },
    body: JSON.stringify({ requesterEmail }),
  });

const callRoute = (
  requesterEmail: string = SENDER_EMAIL,
  addressHeaders: Record<string, string> = { "x-forwarded-for": CLIENT_ADDRESS },
): Promise<Response> =>
  POST(postRequest(requesterEmail, addressHeaders), {
    params: Promise.resolve({ competitionId: COMPETITION_ID }),
  });

const competitionKeys = (): string[] =>
  mocks.checkedKeys.filter((key) => key.startsWith(COMPETITION_KEY_PREFIX));

beforeEach(() => {
  mocks.checkedKeys.length = 0;
  mocks.refuseCompetitionBound = false;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/reposts/[competitionId]/takedown-requests", () => {
  it("counts the internet address first and spends the per-competition bound of nothing when the body fails parsing", async () => {
    mocks.readTakedownRequestOnLiveRepost.mockRejectedValue(
      new RepostError("repost_invalid_value", 400, "Email tidak valid."),
    );

    const response = await callRoute();

    expect(response.status).toBe(400);
    expect(mocks.checkedKeys).toEqual([`${IP_KEY_PREFIX}198.51.100.9`]);
    expect(mocks.storeTakedownRequest).not.toHaveBeenCalled();
  });

  it("spends the per-competition bound of nothing for a repost that is not live", async () => {
    mocks.readTakedownRequestOnLiveRepost.mockRejectedValue(
      new RepostError("repost_not_found", 404, "Repost tidak ditemukan."),
    );

    const response = await callRoute();

    expect(response.status).toBe(404);
    expect(competitionKeys()).toEqual([]);
    expect(mocks.storeTakedownRequest).not.toHaveBeenCalled();
  });

  it("takes the per-competition bound after the parse and stores the request", async () => {
    const parsed = { requesterEmail: SENDER_EMAIL, reason: "Alasan.", scope: "whole_listing" };
    mocks.readTakedownRequestOnLiveRepost.mockResolvedValue(parsed);
    mocks.storeTakedownRequest.mockResolvedValue({ kind: "accepted", id: "request-1" });

    const response = await callRoute();

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: "request-1" });
    expect(competitionKeys()).toEqual([
      `${COMPETITION_KEY_PREFIX}${COMPETITION_ID}:${CLIENT_ADDRESS}`,
    ]);
    expect(mocks.storeTakedownRequest).toHaveBeenCalledWith(COMPETITION_ID, parsed);
  });

  it("keys the per-competition bound by the competition and the internet address, never by the email", async () => {
    mocks.readTakedownRequestOnLiveRepost
      .mockResolvedValueOnce({
        requesterEmail: SENDER_EMAIL,
        reason: "Alasan.",
        scope: "whole_listing",
      })
      .mockResolvedValueOnce({
        requesterEmail: OTHER_SENDER_EMAIL,
        reason: "Alasan.",
        scope: "whole_listing",
      });
    mocks.storeTakedownRequest.mockResolvedValue({ kind: "accepted", id: "request-1" });

    await callRoute(SENDER_EMAIL);
    await callRoute(OTHER_SENDER_EMAIL);

    const expectedKey = `${COMPETITION_KEY_PREFIX}${COMPETITION_ID}:${CLIENT_ADDRESS}`;
    expect(competitionKeys()).toEqual([expectedKey, expectedKey]);
    for (const key of mocks.checkedKeys) {
      expect(key).not.toContain(SENDER_EMAIL);
      expect(key).not.toContain(OTHER_SENDER_EMAIL);
    }
  });

  it("skips the per-competition bound when the internet address is unknown", async () => {
    const parsed = { requesterEmail: SENDER_EMAIL, reason: "Alasan.", scope: "whole_listing" };
    mocks.readTakedownRequestOnLiveRepost.mockResolvedValue(parsed);
    mocks.storeTakedownRequest.mockResolvedValue({ kind: "accepted", id: "request-1" });

    const response = await callRoute(SENDER_EMAIL, {});

    expect(response.status).toBe(201);
    expect(competitionKeys()).toEqual([]);
    expect(mocks.storeTakedownRequest).toHaveBeenCalledWith(COMPETITION_ID, parsed);
  });

  it("a refusal of the per-competition bound is the same answer whatever the email", async () => {
    mocks.refuseCompetitionBound = true;
    mocks.readTakedownRequestOnLiveRepost
      .mockResolvedValueOnce({
        requesterEmail: SENDER_EMAIL,
        reason: "Alasan.",
        scope: "whole_listing",
      })
      .mockResolvedValueOnce({
        requesterEmail: OTHER_SENDER_EMAIL,
        reason: "Alasan.",
        scope: "whole_listing",
      });

    const first = await callRoute(SENDER_EMAIL);
    const second = await callRoute(OTHER_SENDER_EMAIL);

    expect(first.status).toBe(429);
    expect(second.status).toBe(429);
    expect(await second.json()).toEqual(await first.json());
    expect(second.headers.get("Retry-After")).toBe(first.headers.get("Retry-After"));
    expect(mocks.storeTakedownRequest).not.toHaveBeenCalled();
  });

  it("answers the rate-limited response when the competition holds the ceiling of stored requests", async () => {
    const parsed = { requesterEmail: SENDER_EMAIL, reason: "Alasan.", scope: "whole_listing" };
    mocks.readTakedownRequestOnLiveRepost.mockResolvedValue(parsed);
    mocks.storeTakedownRequest.mockResolvedValue({
      kind: "daily_bound_reached",
      retryAfterSeconds: 120,
    });

    const response = await callRoute();

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("120");
    expect((await response.json()).error.code).toBe("rate_limited");
  });
});
