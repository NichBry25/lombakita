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
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
  mockListAuditLogFilterChoices: vi.fn(),
  mockListAuditLogPage: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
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
