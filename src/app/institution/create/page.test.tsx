// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentSession, mockRedirect } = vi.hoisted(() => ({
  mockGetCurrentSession: vi.fn(),
  mockRedirect: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/components/institution/institution-workspace-shell", () => ({
  InstitutionWorkspaceShell: () => null,
}));

import InstitutionCreatePage from "./page";

const CLAIM_PAGE_PATH = "/klaim/competition-1";
const CREATE_PATH_WITH_RETURN = `/institution/create?callbackUrl=${encodeURIComponent(CLAIM_PAGE_PATH)}`;
const OFF_SITE_RETURN = "//evil.example/steal";

const searchParamsWith = (callbackUrl: string) => ({
  searchParams: Promise.resolve({ callbackUrl }),
});

const throwOnRedirect = () => {
  mockRedirect.mockImplementation(() => {
    throw new Error("NEXT_REDIRECT");
  });
};

const candidateSession = () => ({
  user: {
    id: "u_candidate",
    email: "c@example.com",
    role: "candidate",
    verifiedRoles: ["candidate"],
  },
  expires: new Date(Date.now() + 60_000).toISOString(),
});

const recruiterSession = () => ({
  user: {
    id: "u_recruiter",
    email: "r@example.com",
    role: "recruiter",
    verifiedRoles: ["recruiter"],
  },
  expires: new Date(Date.now() + 60_000).toISOString(),
});

describe("InstitutionCreatePage — session guard redirects", () => {
  afterEach(() => vi.clearAllMocks());

  it("redirects unauthenticated sessions to sign-in with a callbackUrl", async () => {
    mockGetCurrentSession.mockResolvedValue(null);
    throwOnRedirect();

    await expect(InstitutionCreatePage({})).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(expect.stringContaining("/auth/login?callbackUrl="));
  });

  it("redirects a non-recruiter session to the recruiter role sign-up form, not the homepage", async () => {
    mockGetCurrentSession.mockResolvedValue(candidateSession());
    throwOnRedirect();

    await expect(InstitutionCreatePage({})).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith("/auth/verify-role?as=recruiter");
  });

  it("renders the workspace shell for a verified recruiter session (no redirect)", async () => {
    mockGetCurrentSession.mockResolvedValue(recruiterSession());

    const result = await InstitutionCreatePage({});
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(result).toBeTruthy();
    expect(result.props.expectedUserId).toBe("u_recruiter");
    expect(result.props.returnPath).toBeNull();
  });
});

describe("InstitutionCreatePage — return path", () => {
  afterEach(() => vi.clearAllMocks());

  it("passes a same-site callbackUrl to the shell and keeps it through the role check", async () => {
    mockGetCurrentSession.mockResolvedValue(recruiterSession());
    const shell = await InstitutionCreatePage(searchParamsWith(CLAIM_PAGE_PATH));
    expect(shell.props.returnPath).toBe(CLAIM_PAGE_PATH);

    mockGetCurrentSession.mockResolvedValue(candidateSession());
    throwOnRedirect();
    await expect(InstitutionCreatePage(searchParamsWith(CLAIM_PAGE_PATH))).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/auth/verify-role?as=recruiter&callbackUrl=${encodeURIComponent(CREATE_PATH_WITH_RETURN)}`,
    );

    mockGetCurrentSession.mockResolvedValue(null);
    await expect(InstitutionCreatePage(searchParamsWith(CLAIM_PAGE_PATH))).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/auth/login?callbackUrl=${encodeURIComponent(CREATE_PATH_WITH_RETURN)}`,
    );
  });

  it("drops an off-site callbackUrl", async () => {
    mockGetCurrentSession.mockResolvedValue(recruiterSession());
    const shell = await InstitutionCreatePage(searchParamsWith(OFF_SITE_RETURN));
    expect(shell.props.returnPath).toBeNull();

    mockGetCurrentSession.mockResolvedValue(candidateSession());
    throwOnRedirect();
    await expect(InstitutionCreatePage(searchParamsWith(OFF_SITE_RETURN))).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mockRedirect).toHaveBeenCalledWith("/auth/verify-role?as=recruiter");

    mockGetCurrentSession.mockResolvedValue(null);
    await expect(InstitutionCreatePage(searchParamsWith(OFF_SITE_RETURN))).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      `/auth/login?callbackUrl=${encodeURIComponent("/institution/create")}`,
    );
    const everyRedirect = mockRedirect.mock.calls.map((call) => String(call[0]));
    expect(everyRedirect.some((target) => target.includes("evil.example"))).toBe(false);
  });
});
