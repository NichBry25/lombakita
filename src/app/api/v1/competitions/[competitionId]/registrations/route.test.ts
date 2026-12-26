// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { AccessError } from "@/server/auth/access-core";
import { RegistrationPaymentError } from "@/server/registrations/registration-payment-core";

const { requireSessionRole, createIndividualRegistration, checkFixedWindowLimit } = vi.hoisted(
  () => ({
    requireSessionRole: vi.fn(),
    createIndividualRegistration: vi.fn(),
    checkFixedWindowLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
  }),
);

vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("@/server/redis/rate-limit", () => ({ checkFixedWindowLimit }));
vi.mock("@/server/registrations/registration-service", () => ({ createIndividualRegistration }));

import { POST } from "./route";

const candidateSession = {
  user: { id: "stud_1", role: "candidate", email: "stud@example.com" },
  expires: new Date(Date.now() + 60_000).toISOString(),
};

const makeContext = (competitionId = "comp_1") => ({
  params: Promise.resolve({ competitionId }),
});

const makeRequest = () =>
  new Request("http://localhost/api/v1/competitions/comp_1/registrations", { method: "POST" });

const makeRequestWithBody = (body: string) =>
  new Request("http://localhost/api/v1/competitions/comp_1/registrations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });

describe("POST /api/v1/competitions/[competitionId]/registrations", () => {
  afterEach(() => vi.clearAllMocks());

  const sampleRegistration = {
    id: "reg_1",
    competitionId: "comp_1",
    studentId: "stud_1",
    registrationType: "individual",
    status: "confirmed",
    registeredAt: new Date().toISOString(),
    cancelledAt: null,
    cancellationReason: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  it("returns 201 with registration on success", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createIndividualRegistration.mockResolvedValue(sampleRegistration);

    const res = await POST(makeRequest() as never, makeContext());
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.registration.id).toBe("reg_1");
    expect(createIndividualRegistration).toHaveBeenCalledWith(
      "stud_1",
      "comp_1",
      undefined,
      undefined,
      undefined,
      undefined,
    );
  });

  it("passes the fee the page showed to the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createIndividualRegistration.mockResolvedValue(sampleRegistration);

    const res = await POST(
      makeRequestWithBody(JSON.stringify({ categoryId: "cat_1", expectedFeeAmount: 75000 })),
      makeContext(),
    );

    expect(res.status).toBe(201);
    expect(createIndividualRegistration).toHaveBeenCalledWith(
      "stud_1",
      "comp_1",
      undefined,
      undefined,
      "cat_1",
      75000,
    );
  });

  it("passes the cabang of the body to the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createIndividualRegistration.mockResolvedValue(sampleRegistration);

    const withCabang = await POST(
      makeRequestWithBody(JSON.stringify({ categoryId: "cat_1" })),
      makeContext(),
    );
    expect(withCabang.status).toBe(201);
    expect(createIndividualRegistration).toHaveBeenLastCalledWith(
      "stud_1",
      "comp_1",
      undefined,
      undefined,
      "cat_1",
      undefined,
    );

    const notJson = await POST(makeRequestWithBody("not json"), makeContext());
    expect(notJson.status).toBe(201);
    expect(createIndividualRegistration).toHaveBeenLastCalledWith(
      "stud_1",
      "comp_1",
      undefined,
      undefined,
      undefined,
      undefined,
    );

    const emptyObject = await POST(makeRequestWithBody("{}"), makeContext());
    expect(emptyObject.status).toBe(201);
    expect(createIndividualRegistration).toHaveBeenLastCalledWith(
      "stud_1",
      "comp_1",
      undefined,
      undefined,
      undefined,
      undefined,
    );
  });

  it("returns 401 when unauthenticated", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("unauthenticated", 401, ""));

    const res = await POST(makeRequest() as never, makeContext());
    expect(res.status).toBe(401);
    expect(createIndividualRegistration).not.toHaveBeenCalled();
  });

  it("returns 403 when caller is recruiter (not a candidate)", async () => {
    requireSessionRole.mockRejectedValue(new AccessError("forbidden", 403, ""));

    const res = await POST(makeRequest() as never, makeContext());
    expect(res.status).toBe(403);
    expect(createIndividualRegistration).not.toHaveBeenCalled();
  });

  it("forwards RegistrationError with correct status (404 competition_not_found)", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const { RegistrationError } = await import("@/server/registrations/registration-core");
    createIndividualRegistration.mockRejectedValue(
      new RegistrationError("competition_not_found", "Competition not found"),
    );

    const res = await POST(makeRequest() as never, makeContext());
    const body = await res.json();
    expect(res.status).toBe(404);
    expect(body.error.code).toBe("competition_not_found");
  });

  it("forwards RegistrationError with correct status (422)", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const { RegistrationError } = await import("@/server/registrations/registration-core");
    createIndividualRegistration.mockRejectedValue(
      new RegistrationError("cancellation_reason_required", "Reason required", {
        field: "cancellationReason",
      }),
    );

    const res = await POST(makeRequest() as never, makeContext());
    const body = await res.json();
    expect(res.status).toBe(422);
    expect(body.error.code).toBe("cancellation_reason_required");
    expect(body.error.details.field).toBe("cancellationReason");
  });

  it("forwards RegistrationError with correct status (409 already exists)", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    const { RegistrationError } = await import("@/server/registrations/registration-core");
    createIndividualRegistration.mockRejectedValue(
      new RegistrationError("registration_already_exists", "Already registered"),
    );

    const res = await POST(makeRequest() as never, makeContext());
    expect(res.status).toBe(409);
  });

  it("answers 409 when the organiser cannot take the payment", async () => {
    requireSessionRole.mockResolvedValueOnce(candidateSession);
    createIndividualRegistration.mockRejectedValueOnce(
      new RegistrationPaymentError(
        "registration_payment_unavailable",
        "Lomba ini belum dapat menerima pembayaran. Hubungi penyelenggara.",
      ),
    );
    const res = await POST(makeRequest(), makeContext());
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
    createIndividualRegistration.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(makeRequest(), makeContext());
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: { code: "access_guard_failed" } });
  });

  it("answers 403 institution_suspended with the copy when the workspace is suspended", async () => {
    requireSessionRole.mockResolvedValueOnce(candidateSession);
    const { RegistrationError } = await import("@/server/registrations/registration-core");
    createIndividualRegistration.mockRejectedValueOnce(
      new RegistrationError(
        "institution_suspended",
        "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
      ),
    );
    const res = await POST(makeRequest(), makeContext());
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
});

describe("the request limit of a person's registration", () => {
  it("refuses with 429 once the budget is spent, and never touches the service", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    checkFixedWindowLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 120 });

    const res = await POST(makeRequest(), makeContext());

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect(await res.json()).toEqual({
      error: {
        code: "rate_limited",
        message: "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
      },
    });
    expect(createIndividualRegistration).not.toHaveBeenCalled();
  });

  it("counts 30 requests in 10 minutes for each account", async () => {
    requireSessionRole.mockResolvedValue(candidateSession);
    createIndividualRegistration.mockResolvedValue({ id: "reg_1" });

    await POST(makeRequest(), makeContext());

    expect(checkFixedWindowLimit).toHaveBeenCalledWith({
      key: "rl:registration:stud_1",
      limit: 30,
      windowSeconds: 600,
    });
  });
});
