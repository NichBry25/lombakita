// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { SubmissionError } from "@/server/submissions/submission-core";

const { requireSessionRole, resolveSubmissionFileUrlForCandidate } = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  resolveSubmissionFileUrlForCandidate: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/submissions/submission-service", () => ({
  resolveSubmissionFileUrlForCandidate,
}));

import { GET } from "./route";

const candidateSession = {
  user: { id: "stud_1", role: "candidate", email: "stud@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeContext = () => ({
  params: Promise.resolve({ competitionId: "comp_1", registrationId: "reg_1" }),
});

const getRequest = (query = "") =>
  new Request(
    `http://localhost/api/v1/competitions/comp_1/registrations/reg_1/submission/file${query}`,
  );

describe("GET submission file", () => {
  afterEach(() => vi.clearAllMocks());

  it("GET returns the link and the served disposition", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    resolveSubmissionFileUrlForCandidate.mockResolvedValue({
      url: "https://r2.test/y",
      disposition: "attachment",
    });

    const response = await GET(getRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: "https://r2.test/y", disposition: "attachment" });
    expect(resolveSubmissionFileUrlForCandidate).toHaveBeenCalledWith(
      "comp_1",
      "reg_1",
      "stud_1",
      "inline",
    );
  });

  it("GET passes an attachment request", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    resolveSubmissionFileUrlForCandidate.mockResolvedValue({
      url: "https://r2.test/y",
      disposition: "attachment",
    });

    await GET(getRequest("?disposition=attachment"), makeContext());

    expect(resolveSubmissionFileUrlForCandidate).toHaveBeenCalledWith(
      "comp_1",
      "reg_1",
      "stud_1",
      "attachment",
    );
  });

  it("GET answers 401 without a session and calls nothing", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));

    const response = await GET(getRequest(), makeContext());

    expect(response.status).toBe(401);
    expect(resolveSubmissionFileUrlForCandidate).not.toHaveBeenCalled();
  });

  it("GET keeps the service's refusals", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const refusals: Array<[SubmissionError["code"], number]> = [
      ["submission_registration_not_found", 404],
      ["submission_registration_cancelled", 409],
      ["submission_not_found", 404],
      ["submission_download_unavailable", 503],
    ];

    for (const [code, status] of refusals) {
      resolveSubmissionFileUrlForCandidate.mockRejectedValue(new SubmissionError(code, "refused"));

      const response = await GET(getRequest(), makeContext());

      expect(response.status).toBe(status);
      expect((await response.json()).error.code).toBe(code);
    }
  });
});
