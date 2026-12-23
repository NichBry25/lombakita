// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const {
  mockRedirect,
  mockIsInstitutionAdminBySlug,
  mockLoadVerificationSummary,
  mockResolveInstitutionLogoUrl,
} = vi.hoisted(() => ({
  mockRedirect: vi.fn((): never => {
    throw new Error("NEXT_REDIRECT");
  }),
  mockIsInstitutionAdminBySlug: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
  mockResolveInstitutionLogoUrl: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn().mockResolvedValue({ user: { id: "user_owner" } }),
}));
vi.mock("@/server/institution-members/member-service", () => ({
  isInstitutionAdminBySlug: mockIsInstitutionAdminBySlug,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionLogoUrl: mockResolveInstitutionLogoUrl,
}));
vi.mock("@/components/institution/institution-team-shell", () => ({
  InstitutionTeamShell: () => null,
}));

import InstitutionTeamPage from "@/app/institution/[institutionSlug]/team/page";

const callPage = () =>
  InstitutionTeamPage({ params: Promise.resolve({ institutionSlug: "academy" }) });

describe("the workspace team page", () => {
  afterEach(() => vi.clearAllMocks());

  it("passes the institution's name and logo to the team shell", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(true);
    mockLoadVerificationSummary.mockResolvedValue({
      institutionId: "inst_1",
      displayName: "Academy",
    });
    mockResolveInstitutionLogoUrl.mockResolvedValue("https://files.test/logo.png");

    const element = (await callPage()) as { props: unknown };

    expect(element.props).toEqual({
      institutionSlug: "academy",
      actorUserId: "user_owner",
      institutionName: "Academy",
      logoUrl: "https://files.test/logo.png",
    });
  });

  it("reads the logo with the institution id its summary returned", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(true);
    mockLoadVerificationSummary.mockResolvedValue({
      institutionId: "inst_1",
      displayName: "Academy",
    });
    mockResolveInstitutionLogoUrl.mockResolvedValue(null);

    await callPage();

    expect(mockResolveInstitutionLogoUrl).toHaveBeenCalledTimes(1);
    expect(mockResolveInstitutionLogoUrl).toHaveBeenCalledWith("inst_1");
  });

  it("reads no logo for a slug with no summary", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(true);
    mockLoadVerificationSummary.mockResolvedValue(null);

    const element = (await callPage()) as { props: { institutionName: string } };

    expect(element.props.institutionName).toBe("academy");
    expect(mockResolveInstitutionLogoUrl).not.toHaveBeenCalled();
  });

  it("sends a member who is not an admin to the home page and reads nothing", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(false);

    await expect(callPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith("/");
    expect(mockLoadVerificationSummary).not.toHaveBeenCalled();
    expect(mockResolveInstitutionLogoUrl).not.toHaveBeenCalled();
  });
});
