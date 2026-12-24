// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockIsInstitutionAdminBySlug,
  mockRedirect,
  mockLoadVerificationSummary,
  mockReadTickPageState,
  mockResolveInstitutionMediaUrl,
} = vi.hoisted(() => ({
  mockIsInstitutionAdminBySlug: vi.fn().mockResolvedValue(true),
  mockRedirect: vi.fn((): never => {
    throw new Error("NEXT_REDIRECT");
  }),
  mockLoadVerificationSummary: vi.fn(),
  mockReadTickPageState: vi.fn(),
  mockResolveInstitutionMediaUrl: vi.fn(),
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
  resolveInstitutionMediaUrl: mockResolveInstitutionMediaUrl,
}));
vi.mock("@/server/institution-verification/tick-service", () => ({
  readTickPageState: mockReadTickPageState,
}));
vi.mock("@/components/institution/institution-verification-shell", () => ({
  InstitutionVerificationShell: () => null,
}));

import InstitutionVerificationPage from "@/app/institution/[institutionSlug]/(workspace)/verification/page";
import { absoluteSiteUrl } from "@/config/site-url";

const PERSONAL_SUMMARY = {
  institutionId: "inst_1",
  slug: "ruang-uji",
  institutionType: "personal",
  verificationStatus: "pending_verification",
  verifiedAt: null,
  rejectionReason: null,
  tickPath: null,
  nameCheckedAt: null,
  nameProofDueAt: null,
  displayName: "Ruang Uji",
  suspendedAt: null,
  logoR2Key: "institutions/ruang-uji/logo.png",
};

const MATCHING_TICK_STATE = {
  workspaceClosure: null,
  otherWorkspaceClosure: null,
  hasPublishedPaidCompetition: false,
  organizationEmailDomain: "students.acme.example",
  websiteHost: "acme.example",
  domainsMatch: true,
};

const callPage = () =>
  InstitutionVerificationPage({ params: Promise.resolve({ institutionSlug: "ruang-uji" }) });

describe("the workspace verification page", () => {
  beforeEach(() => {
    mockReadTickPageState.mockResolvedValue(MATCHING_TICK_STATE);
    mockResolveInstitutionMediaUrl.mockResolvedValue(null);
  });
  afterEach(() => vi.clearAllMocks());

  it("renders the tick page for a personal workspace", async () => {
    mockLoadVerificationSummary.mockResolvedValue(PERSONAL_SUMMARY);

    const element = (await callPage()) as { props: { institutionType: string } };

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(element.props.institutionType).toBe("personal");
    expect(mockReadTickPageState).toHaveBeenCalledWith("user_owner", "inst_1");
  });

  it("passes the tick state of a company workspace", async () => {
    mockLoadVerificationSummary.mockResolvedValue({
      ...PERSONAL_SUMMARY,
      institutionType: "company",
      verificationStatus: "verified",
      tickPath: "domain",
      nameCheckedAt: null,
      nameProofDueAt: new Date("2026-12-31T00:00:00.000Z"),
    });

    const element = (await callPage()) as { props: unknown };

    expect(mockRedirect).not.toHaveBeenCalled();
    expect(element.props).toEqual({
      institutionSlug: "ruang-uji",
      expectedUserId: "user_owner",
      institutionId: "inst_1",
      institutionType: "company",
      displayName: "Ruang Uji",
      logoUrl: null,
      pageUrl: absoluteSiteUrl("/institution/ruang-uji"),
      isVerified: true,
      rejectionReason: null,
      tickPath: "domain",
      verifiedAt: null,
      nameChecked: false,
      nameProofDueAt: "2026-12-31T00:00:00.000Z",
      tickState: MATCHING_TICK_STATE,
      isSuspended: false,
    });
  });

  it("turns the logo key of its summary into the address", async () => {
    mockLoadVerificationSummary.mockResolvedValue(PERSONAL_SUMMARY);
    mockResolveInstitutionMediaUrl.mockResolvedValue("https://files.test/logo.png");

    const element = (await callPage()) as { props: { logoUrl: string | null } };

    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledTimes(1);
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledWith("institutions/ruang-uji/logo.png");
    expect(element.props.logoUrl).toBe("https://files.test/logo.png");
  });

  it("passes the staff tick date to the shell", async () => {
    mockLoadVerificationSummary.mockResolvedValue({
      ...PERSONAL_SUMMARY,
      verificationStatus: "verified",
      tickPath: "staff",
      verifiedAt: new Date("2026-11-05T03:00:00.000Z"),
    });

    const element = (await callPage()) as { props: { tickPath: string; verifiedAt: string } };

    expect(element.props.tickPath).toBe("staff");
    expect(element.props.verifiedAt).toBe("2026-11-05T03:00:00.000Z");
  });

  it("builds the Instagram page link from the stored slug, not the address typed", async () => {
    mockLoadVerificationSummary.mockResolvedValue(PERSONAL_SUMMARY);

    const element = (await InstitutionVerificationPage({
      params: Promise.resolve({ institutionSlug: "Ruang-Uji" }),
    })) as { props: { pageUrl: string } };

    expect(element.props.pageUrl).toBe(absoluteSiteUrl("/institution/ruang-uji"));
  });

  it("reads neither the summary nor the logo for a person who is not a member", async () => {
    mockIsInstitutionAdminBySlug.mockResolvedValueOnce(false);

    await expect(callPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith("/recruiter-dashboard");
    expect(mockLoadVerificationSummary).not.toHaveBeenCalled();
    expect(mockResolveInstitutionMediaUrl).not.toHaveBeenCalled();
  });

  it("sends a slug with no summary to the host dashboard", async () => {
    mockLoadVerificationSummary.mockResolvedValue(null);

    await expect(callPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith("/recruiter-dashboard");
    expect(mockResolveInstitutionMediaUrl).not.toHaveBeenCalled();
  });
});
