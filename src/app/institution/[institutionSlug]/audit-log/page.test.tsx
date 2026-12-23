// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const DB = { name: "the-database" };

const {
  mockRequireRolePage,
  mockRequireAdminInstitutionBySlug,
  mockLoadVerificationSummary,
  mockListAuditLogFilterChoices,
  mockListAuditLogPage,
  mockResolveInstitutionLogoUrl,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
  mockListAuditLogFilterChoices: vi.fn(),
  mockListAuditLogPage: vi.fn(),
  mockResolveInstitutionLogoUrl: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/institution/seed-academy/audit-log",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionLogoUrl: mockResolveInstitutionLogoUrl,
}));
vi.mock("@/server/institution-workspace/audit-log-query", () => ({
  listAuditLogFilterChoices: mockListAuditLogFilterChoices,
  listAuditLogPage: mockListAuditLogPage,
}));

import AuditLogPage from "./page";

const renderPage = async (): Promise<string> => {
  const page = await AuditLogPage({
    params: Promise.resolve({ institutionSlug: "seed-academy" }),
    searchParams: Promise.resolve({}),
  });
  return renderToStaticMarkup(page);
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockRequireAdminInstitutionBySlug.mockResolvedValue({ institutionId: "inst-1" });
  mockLoadVerificationSummary.mockResolvedValue({ displayName: "Seed Academy" });
  mockListAuditLogFilterChoices.mockResolvedValue({ eventTypes: [], actors: [] });
  mockListAuditLogPage.mockResolvedValue({ rows: [], total: 0 });
  mockResolveInstitutionLogoUrl.mockResolvedValue(null);
});

describe("the audit log page", () => {
  it("names the institution in its header", async () => {
    const html = await renderPage();

    expect(html).toContain(
      "Riwayat perubahan penting untuk Seed Academy, diurutkan dari yang terbaru.",
    );
    expect(html).not.toContain("untuk seed-academy");
  });
});

describe("the audit log header tile", () => {
  it("shows the institution's logo when it has one", async () => {
    mockResolveInstitutionLogoUrl.mockResolvedValue("https://files.test/logo.png");

    const html = await renderPage();

    expect(html).toContain('data-tile="header"');
    expect(html).toContain('<img src="https://files.test/logo.png"');
    expect(html).not.toContain("motif-tile");
  });

  it("shows the motif tile when the institution has no logo", async () => {
    const html = await renderPage();

    expect(html).toContain('class="motif-tile"');
    expect(html).not.toContain("<img");
  });

  it("reads the logo with the institution id the membership check returned", async () => {
    mockRequireAdminInstitutionBySlug.mockResolvedValue({ institutionId: "inst-from-membership" });
    mockLoadVerificationSummary.mockResolvedValue({
      institutionId: "inst-from-summary",
      displayName: "Seed Academy",
    });

    await renderPage();

    expect(mockResolveInstitutionLogoUrl).toHaveBeenCalledTimes(1);
    expect(mockResolveInstitutionLogoUrl).toHaveBeenCalledWith("inst-from-membership", DB);
  });
});

describe("the audit log table on a phone", () => {
  it("shows the audit log as cards on a phone", async () => {
    mockListAuditLogPage.mockResolvedValue({
      rows: [
        {
          id: "event-1",
          eventType: "institution.updated",
          actorName: "Rina",
          metadata: {},
          createdAt: new Date("2026-12-10T03:30:00.000Z"),
          participantRemoval: null,
        },
      ],
      total: 1,
    });

    const html = await renderPage();

    expect(html).toContain('class="ui-table-frame" data-stacked="true"');
  });
});
