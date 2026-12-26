// @vitest-environment node

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";
import { institutionSectionsOf, sectionDescriptionOf } from "./institution-sections";

const { mockGetCurrentSession } = vi.hoisted(() => ({ mockGetCurrentSession: vi.fn() }));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ children, ...anchorProps }: { children: ReactNode }) =>
    createElement("a", anchorProps, children),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: vi.fn() }));
vi.mock("@/server/institution-members/member-service", () => ({
  isInstitutionAdminBySlug: async () => true,
  isInstitutionOwnerBySlug: async () => true,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: async () => ({
    institutionId: "inst-1",
    verificationStatus: "verified",
    displayName: "Seed Academy",
    logoR2Key: null,
  }),
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: async () => null,
}));
vi.mock("@/server/institution-workspace/institution-public-service", () => ({
  getPublicInstitution: vi.fn(),
}));
vi.mock("@/server/finance/charging-readiness", () => ({
  resolveChargingReadiness: async () => ({ ready: true, blockers: [] }),
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: vi.fn(),
  PUBLIC_LISTING_PAGE_SIZE: 20,
}));

import InstitutionHubPage from "@/app/institution/[institutionSlug]/page";

const listedOf = (viewerIsOwner: boolean, isVerified: boolean) =>
  institutionSectionsOf("seed", viewerIsOwner, "en").map((section) => [
    section.label,
    sectionDescriptionOf(section, isVerified),
  ]);

const OWNER_SECTIONS = [
  ["Competitions", "Create and publish competitions and review their participants."],
  ["Members", "Manage members, roles and invitations for managers."],
  ["Settings", "Update the institution identity and the organizer profile."],
  [
    "Verified checkmark",
    "Get the checkmark through an organization email, social media or documents.",
  ],
  ["Recorded service fees", "See the Lombakita service fees recorded for your institution."],
  ["Audit log", "Browse important changes in order of time."],
];

describe("the sections of an institution in English", () => {
  it("lists six sections for an owner", () => {
    expect(listedOf(true, false)).toEqual(OWNER_SECTIONS);
  });

  it("lists no settings for a staff member", () => {
    const withoutSettings = OWNER_SECTIONS.filter(([label]) => label !== "Settings");

    expect(listedOf(false, false)).toEqual(withoutSettings);
  });

  it("says that a verified institution has its checkmark", () => {
    expect(listedOf(true, true)[3]).toEqual([
      "Verified checkmark",
      "This institution is already verified. See the checkmark route and its history.",
    ]);
  });
});

describe("the organizer's page of an institution in English", () => {
  const renderHub = async () => {
    vi.mocked(readRequestLanguage).mockResolvedValue("en");
    mockGetCurrentSession.mockResolvedValue({ user: { id: "user_owner" } });
    const page = await InstitutionHubPage({
      params: Promise.resolve({ institutionSlug: "seed-academy" }),
      searchParams: Promise.resolve({}),
    });
    const providerProps = { language: "en" as const, children: page };
    return renderToStaticMarkup(createElement(LanguageProvider, providerProps));
  };

  it("lists its sections in English", async () => {
    const html = await renderHub();

    expect(html).toContain('<nav aria-label="Institution features">');
    expect(html).toContain("<h2>Members</h2>");
    expect(html).toContain(
      "This institution is already verified. See the checkmark route and its history.",
    );
  });

  it("names the way back and the public page in English", async () => {
    const html = await renderHub();

    expect(html).toContain('aria-label="Back to Organizer Dashboard"');
    expect(html).toContain("View public page");
    expect(html).toContain('href="/en/institution/seed-academy?tampilan=publik"');
  });
});
