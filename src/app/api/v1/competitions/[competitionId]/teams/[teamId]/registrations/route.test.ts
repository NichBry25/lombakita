// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { RegistrationPaymentError } from "@/server/registrations/registration-payment-core";
import { TeamError } from "@/server/teams/team-core";

const {
  requireSessionRole,
  submitTeamRegistration,
  cancelTeamRegistration,
  checkFixedWindowLimit,
} = vi.hoisted(() => ({
  requireSessionRole: vi.fn(),
  submitTeamRegistration: vi.fn(),
  cancelTeamRegistration: vi.fn(),
  checkFixedWindowLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/redis/rate-limit", () => ({ checkFixedWindowLimit }));
vi.mock("@/server/teams/team-registration-service", () => ({
  submitTeamRegistration,
  cancelTeamRegistration,
}));

import { DELETE, POST } from "./route";

const candidateSession = {
  user: { id: "cand_1", role: "candidate", email: "c@example.com" },
};

const makeContext = () => ({
  params: Promise.resolve({ competitionId: "comp_1", teamId: "team_1" }),
});

const makeRequest = (method: "POST" | "DELETE", headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/v1/competitions/comp_1/teams/team_1/registrations", {
    method,
    headers,
  });

afterEach(() => vi.clearAllMocks());

describe("POST /api/v1/competitions/[competitionId]/teams/[teamId]/registrations", () => {
  it("returns 201 with submission result on happy path", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockResolvedValue({
      teamId: "team_1",
      status: "submitted",
      registrations: [{ id: "reg_1", studentId: "cand_1", status: "confirmed" }],
    });

    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.registration.status).toBe("submitted");
    expect(submitTeamRegistration).toHaveBeenCalledWith(
      "cand_1",
      "comp_1",
      "team_1",
      undefined,
      undefined,
      undefined,
    );
  });

  it("passes the fee the page showed to the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockResolvedValue({
      teamId: "team_1",
      status: "submitted",
      registrations: [],
    });

    const request = new Request(
      "http://localhost/api/v1/competitions/comp_1/teams/team_1/registrations",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedFeeAmount: 75000 }),
      },
    );
    const res = await POST(request, makeContext());

    expect(res.status).toBe(201);
    expect(submitTeamRegistration).toHaveBeenCalledWith(
      "cand_1",
      "comp_1",
      "team_1",
      undefined,
      undefined,
      75000,
    );
  });

  it("returns 401 when unauthenticated and never touches the service", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(401);
    expect(submitTeamRegistration).not.toHaveBeenCalled();
  });

  it("returns 403 when role is recruiter", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, ""));
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(403);
  });

  it("forwards team_not_captain with 403", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockRejectedValue(new TeamError("team_not_captain", "x"));
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("team_not_captain");
  });

  it("forwards team_not_found with 404 (URL teamId/competition mismatch)", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockRejectedValue(new TeamError("team_not_found", "x"));
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(404);
  });

  it("forwards team_registration_not_allowed with 422", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockRejectedValue(
      new TeamError("team_registration_not_allowed", "Mode individual"),
    );
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(422);
  });

  it("forwards team_member_already_registered with 409", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockRejectedValue(new TeamError("team_member_already_registered", "x"));
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(409);
  });

  it("answers 409 when the organiser cannot take the payment", async () => {
    requireSessionRole.mockResolvedValueOnce(candidateSession);
    submitTeamRegistration.mockRejectedValueOnce(
      new RegistrationPaymentError(
        "registration_payment_unavailable",
        "Lomba ini belum dapat menerima pembayaran. Hubungi penyelenggara.",
      ),
    );
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: {
        code: "registration_payment_unavailable",
        message: "Lomba ini belum dapat menerima pembayaran. Hubungi penyelenggara.",
      },
    });
  });

  it("keeps an unexpected failure at 500", async () => {
    requireSessionRole.mockResolvedValueOnce(candidateSession);
    submitTeamRegistration.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: { code: "access_guard_failed" } });
  });

  it("answers 403 institution_suspended with the copy when the workspace is suspended", async () => {
    requireSessionRole.mockResolvedValueOnce(candidateSession);
    submitTeamRegistration.mockRejectedValueOnce(
      new TeamError(
        "institution_suspended",
        "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
      ),
    );
    const res = await POST(makeRequest("POST"), makeContext());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: {
        code: "institution_suspended",
        message:
          "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
        details: {},
      },
    });
  });

  // Cross-session form-submission guard: header carries a different user id than the resolved
  // session. Endpoint must 409 BEFORE the service is invoked.
  it("returns 409 session_user_mismatch when X-Expected-User-Id differs from session", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await POST(
      makeRequest("POST", { "X-Expected-User-Id": "someone_else" }),
      makeContext(),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("session_user_mismatch");
    expect(submitTeamRegistration).not.toHaveBeenCalled();
  });

  it("passes through when X-Expected-User-Id matches session.user.id", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockResolvedValue({
      teamId: "team_1",
      status: "submitted",
      registrations: [],
    });
    const res = await POST(makeRequest("POST", { "X-Expected-User-Id": "cand_1" }), makeContext());
    expect(res.status).toBe(201);
  });
});

describe("DELETE /api/v1/competitions/[competitionId]/teams/[teamId]/registrations", () => {
  it("returns 200 with reverted result on happy path", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    cancelTeamRegistration.mockResolvedValue({
      teamId: "team_1",
      status: "forming",
      registrations: [{ id: "reg_1", studentId: "cand_1", status: "cancelled" }],
    });

    const res = await DELETE(makeRequest("DELETE"), makeContext());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.registration.status).toBe("forming");
  });

  it("returns 401 when unauthenticated", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));
    const res = await DELETE(makeRequest("DELETE"), makeContext());
    expect(res.status).toBe(401);
    expect(cancelTeamRegistration).not.toHaveBeenCalled();
  });

  it("forwards team_not_submitted with 409", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    cancelTeamRegistration.mockRejectedValue(new TeamError("team_not_submitted", "x"));
    const res = await DELETE(makeRequest("DELETE"), makeContext());
    expect(res.status).toBe(409);
  });

  it("returns 409 session_user_mismatch on DELETE when header differs from session", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const res = await DELETE(
      makeRequest("DELETE", { "X-Expected-User-Id": "someone_else" }),
      makeContext(),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("session_user_mismatch");
    expect(cancelTeamRegistration).not.toHaveBeenCalled();
  });
});

describe("the request limit of a team's registration", () => {
  it("refuses with 429 once the budget is spent, and never touches the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    checkFixedWindowLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 120 });

    const res = await POST(makeRequest("POST"), makeContext());

    expect(submitTeamRegistration).not.toHaveBeenCalled();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect(await res.json()).toEqual({
      error: {
        code: "rate_limited",
        message: "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
      },
    });
  });

  it("counts 30 requests in 10 minutes for each account", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    submitTeamRegistration.mockResolvedValue({ id: "reg_1" });

    await POST(makeRequest("POST"), makeContext());

    expect(checkFixedWindowLimit).toHaveBeenCalledWith({
      key: "rl:registration:cand_1",
      limit: 30,
      windowSeconds: 600,
    });
  });
});
