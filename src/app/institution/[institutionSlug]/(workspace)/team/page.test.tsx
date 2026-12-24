// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const {
  mockRedirect,
  mockIsInstitutionAdminBySlug,
  mockIsInstitutionOwnerBySlug,
  mockLoadVerificationSummary,
  mockResolveInstitutionMediaUrl,
} = vi.hoisted(() => ({
  mockRedirect: vi.fn((): never => {
    throw new Error("NEXT_REDIRECT");
  }),
  mockIsInstitutionAdminBySlug: vi.fn(),
  mockIsInstitutionOwnerBySlug: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
  mockResolveInstitutionMediaUrl: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn().mockResolvedValue({ user: { id: "user_owner" } }),
}));
vi.mock("@/server/institution-members/member-service", () => ({
  isInstitutionAdminBySlug: mockIsInstitutionAdminBySlug,
  isInstitutionOwnerBySlug: mockIsInstitutionOwnerBySlug,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: mockResolveInstitutionMediaUrl,
}));
vi.mock("@/components/institution/institution-team-shell", () => ({
  InstitutionTeamShell: () => null,
}));

import InstitutionTeamPage from "@/app/institution/[institutionSlug]/(workspace)/team/page";

const callPage = () =>
  InstitutionTeamPage({ params: Promise.resolve({ institutionSlug: "academy" }) });

describe("the workspace team page", () => {
  afterEach(() => vi.clearAllMocks());

  it("passes the institution's name and logo to the team shell", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(true);
    mockIsInstitutionOwnerBySlug.mockResolvedValue(true);
    mockLoadVerificationSummary.mockResolvedValue({
      institutionId: "inst_1",
      displayName: "Academy",
      logoR2Key: "institutions/academy/logo.png",
    });
    mockResolveInstitutionMediaUrl.mockResolvedValue("https://files.test/logo.png");

    const element = (await callPage()) as { props: unknown };

    expect(element.props).toEqual({
      institutionSlug: "academy",
      actorUserId: "user_owner",
      institutionName: "Academy",
      logoUrl: "https://files.test/logo.png",
      actorIsOwner: true,
    });
  });

  it.each([true, false])(
    "tells the team shell whether the viewer is an owner when the answer is %s",
    async (isOwner) => {
      mockIsInstitutionAdminBySlug.mockResolvedValue(true);
      mockIsInstitutionOwnerBySlug.mockResolvedValue(isOwner);
      mockLoadVerificationSummary.mockResolvedValue(null);
      mockResolveInstitutionMediaUrl.mockResolvedValue(null);

      const element = (await callPage()) as { props: { actorIsOwner: boolean } };

      expect(element.props.actorIsOwner).toBe(isOwner);
      expect(mockIsInstitutionOwnerBySlug).toHaveBeenCalledWith("user_owner", "academy");
    },
  );

  it("turns the logo key of its summary into the address", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(true);
    mockLoadVerificationSummary.mockResolvedValue({
      institutionId: "inst_1",
      displayName: "Academy",
      logoR2Key: "institutions/academy/logo.png",
    });
    mockResolveInstitutionMediaUrl.mockResolvedValue(null);

    await callPage();

    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledTimes(1);
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledWith("institutions/academy/logo.png");
  });

  it("shows the slug and no logo for a slug with no summary", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(true);
    mockLoadVerificationSummary.mockResolvedValue(null);
    mockResolveInstitutionMediaUrl.mockResolvedValue(null);

    const element = (await callPage()) as {
      props: { institutionName: string; logoUrl: string | null };
    };

    expect(element.props.institutionName).toBe("academy");
    expect(element.props.logoUrl).toBeNull();
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledWith(null);
  });

  it("sends a member who is not an admin to the home page and reads nothing", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValue(false);

    await expect(callPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith("/");
    expect(mockLoadVerificationSummary).not.toHaveBeenCalled();
    expect(mockResolveInstitutionMediaUrl).not.toHaveBeenCalled();
  });
});
