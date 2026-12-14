// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompetitionReviewError } from "@/server/competitions/competition-reviews-core";

const { requireAuthenticatedSession, requireSessionRole, addReviewUpvote, removeReviewUpvote } =
  vi.hoisted(() => ({
    requireAuthenticatedSession: vi.fn(),
    requireSessionRole: vi.fn(),
    addReviewUpvote: vi.fn(),
    removeReviewUpvote: vi.fn(),
  }));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession, requireSessionRole }));
vi.mock("@/server/competitions/competition-review-upvotes-service", () => ({
  addReviewUpvote,
  removeReviewUpvote,
}));

import { DELETE, PUT } from "./route";

const candidateSession = { user: { id: "user-1", role: "candidate" }, expires: "x" };
const context = { params: Promise.resolve({ competitionId: "comp_1", reviewId: "rev_1" }) };

const upvoteRequest = (method: "PUT" | "DELETE", headers: Record<string, string> = {}): Request =>
  new Request("http://localhost/api/v1/competitions/comp_1/reviews/rev_1/upvote", {
    method,
    headers,
  });

beforeEach(() => {
  requireAuthenticatedSession.mockResolvedValue(candidateSession);
  requireSessionRole.mockResolvedValue(candidateSession);
  addReviewUpvote.mockResolvedValue(undefined);
  removeReviewUpvote.mockResolvedValue(undefined);
});
afterEach(() => vi.clearAllMocks());

describe("review upvote route", () => {
  it("PUT refuses a mismatched X-Expected-User-Id before the service", async () => {
    const response = await PUT(upvoteRequest("PUT", { "X-Expected-User-Id": "user-2" }), context);

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("session_user_mismatch");
    expect(addReviewUpvote).not.toHaveBeenCalled();
  });

  it("DELETE refuses a mismatched X-Expected-User-Id before the service", async () => {
    const response = await DELETE(
      upvoteRequest("DELETE", { "X-Expected-User-Id": "user-2" }),
      context,
    );

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe("session_user_mismatch");
    expect(removeReviewUpvote).not.toHaveBeenCalled();
  });

  it("PUT and DELETE gate on the session and not on a role", async () => {
    const putResponse = await PUT(
      upvoteRequest("PUT", { "X-Expected-User-Id": "user-1" }),
      context,
    );
    const deleteResponse = await DELETE(
      upvoteRequest("DELETE", { "X-Expected-User-Id": "user-1" }),
      context,
    );

    expect(putResponse.status).toBe(200);
    expect(await putResponse.json()).toEqual({ upvoted: true });
    expect(addReviewUpvote).toHaveBeenCalledWith("user-1", "comp_1", "rev_1");
    expect(deleteResponse.status).toBe(200);
    expect(await deleteResponse.json()).toEqual({ upvoted: false });
    expect(removeReviewUpvote).toHaveBeenCalledWith("user-1", "comp_1", "rev_1");
    expect(requireAuthenticatedSession).toHaveBeenCalled();
    expect(requireSessionRole).not.toHaveBeenCalled();
  });

  it("a refusal keeps its own status and code", async () => {
    addReviewUpvote.mockRejectedValueOnce(
      new CompetitionReviewError("review_upvote_own", "A review's writer cannot upvote it", 403),
    );

    const response = await PUT(upvoteRequest("PUT"), context);

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe("review_upvote_own");
  });
});
