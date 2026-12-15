// @vitest-environment node

// Who may save a lomba. The session goes through the real role gate; only the sign-in provider
// and the service that writes the saved row are doubles.

import type { Session } from "next-auth";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getServerSessionMock, saveCompetitionMock, unsaveCompetitionMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn<() => Promise<Session | null>>(),
  saveCompetitionMock: vi.fn(),
  unsaveCompetitionMock: vi.fn(),
}));

vi.mock("next-auth", () => ({
  getServerSession: getServerSessionMock,
}));

vi.mock("@/server/auth/auth.config", () => ({
  authOptions: {},
}));

vi.mock("@/server/saved-competitions/saved-competition-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/saved-competitions/saved-competition-service")>();
  return {
    ...actual,
    saveCompetition: saveCompetitionMock,
    unsaveCompetition: unsaveCompetitionMock,
  };
});

import { DELETE, POST } from "@/app/api/v1/competitions/[competitionId]/save/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const USER_ID = "u_1";

const buildSession = (overrides: Partial<Session["user"]>): Session =>
  ({
    user: { id: USER_ID, email: "u@example.com", ...overrides },
    expires: new Date(Date.now() + 60_000).toISOString(),
  }) as Session;

const buildRequest = (method: "POST" | "DELETE") =>
  new Request("http://localhost/api/v1/competitions/comp_1/save", {
    method,
    headers: { [SESSION_USER_HEADER]: USER_ID },
  });

const context = { params: Promise.resolve({ competitionId: "comp_1" }) };

afterEach(() => {
  vi.clearAllMocks();
});

describe("saving a lomba, by the role of the account", () => {
  it.each<Partial<Session["user"]>>([
    { role: "candidate", verifiedRoles: ["candidate"] },
    { role: "recruiter", verifiedRoles: ["recruiter"] },
  ])("lets a $role account save and remove its save", async (account) => {
    getServerSessionMock.mockResolvedValue(buildSession(account));

    const saved = await POST(buildRequest("POST"), context);
    const removed = await DELETE(buildRequest("DELETE"), context);

    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ saved: true });
    expect(saveCompetitionMock).toHaveBeenCalledWith(USER_ID, "comp_1");
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ saved: false });
    expect(unsaveCompetitionMock).toHaveBeenCalledWith(USER_ID, "comp_1");
  });

  it.each(["platform_ops", "finance_ops", "reviewer_or_judge"] as const)(
    "refuses a %s account and writes nothing",
    async (role) => {
      getServerSessionMock.mockResolvedValue(
        buildSession({ role, verifiedRoles: [], mfaStatus: "satisfied" } as never),
      );

      const saved = await POST(buildRequest("POST"), context);
      const removed = await DELETE(buildRequest("DELETE"), context);

      expect(saved.status).toBe(403);
      expect(removed.status).toBe(403);
      expect(saveCompetitionMock).not.toHaveBeenCalled();
      expect(unsaveCompetitionMock).not.toHaveBeenCalled();
    },
  );

  it("refuses a signed-out visitor and writes nothing", async () => {
    getServerSessionMock.mockResolvedValue(null);

    const saved = await POST(buildRequest("POST"), context);

    expect(saved.status).toBe(401);
    expect(saveCompetitionMock).not.toHaveBeenCalled();
  });
});
