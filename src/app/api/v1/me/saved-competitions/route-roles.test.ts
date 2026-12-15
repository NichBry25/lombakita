// @vitest-environment node

// Who may read their saved lomba. The session goes through the real role gate; only the sign-in
// provider and the service that reads the saved rows are doubles.

import type { Session } from "next-auth";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getServerSessionMock, listSavedCompetitionsMock } = vi.hoisted(() => ({
  getServerSessionMock: vi.fn<() => Promise<Session | null>>(),
  listSavedCompetitionsMock: vi.fn(),
}));

vi.mock("next-auth", () => ({
  getServerSession: getServerSessionMock,
}));

vi.mock("@/server/auth/auth.config", () => ({
  authOptions: {},
}));

vi.mock("@/server/saved-competitions/saved-competition-service", () => ({
  listSavedCompetitions: listSavedCompetitionsMock,
}));

import { GET } from "@/app/api/v1/me/saved-competitions/route";

const buildSession = (overrides: Partial<Session["user"]>): Session =>
  ({
    user: { id: "u_1", email: "u@example.com", ...overrides },
    expires: new Date(Date.now() + 60_000).toISOString(),
  }) as Session;

const request = () => new Request("http://localhost/api/v1/me/saved-competitions") as never;

const EMPTY_LIST = { data: [], meta: { total: 0, page: 1, limit: 20, totalPages: 0 } };

afterEach(() => {
  vi.clearAllMocks();
});

describe("reading the saved lomba, by the role of the account", () => {
  it.each<Partial<Session["user"]>>([
    { role: "candidate", verifiedRoles: ["candidate"] },
    { role: "recruiter", verifiedRoles: ["recruiter"] },
  ])("returns the list of a $role account", async (account) => {
    getServerSessionMock.mockResolvedValue(buildSession(account));
    listSavedCompetitionsMock.mockResolvedValue(EMPTY_LIST);

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(listSavedCompetitionsMock).toHaveBeenCalledWith("u_1", {
      page: undefined,
      limit: undefined,
    });
  });

  it.each(["platform_ops", "finance_ops", "reviewer_or_judge"] as const)(
    "refuses a %s account and reads nothing",
    async (role) => {
      getServerSessionMock.mockResolvedValue(
        buildSession({ role, verifiedRoles: [], mfaStatus: "satisfied" } as never),
      );

      const response = await GET(request());

      expect(response.status).toBe(403);
      expect(listSavedCompetitionsMock).not.toHaveBeenCalled();
    },
  );
});
