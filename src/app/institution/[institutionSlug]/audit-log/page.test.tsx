// @vitest-environment node

import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const DB = { name: "the-database" };

const {
  mockRedirect,
  mockRequireRolePage,
  mockRequireAdminInstitutionBySlug,
  mockLoadVerificationSummary,
  mockListAuditLogFilterChoices,
  mockListAuditLogPage,
  mockResolveInstitutionMediaUrl,
} = vi.hoisted(() => ({
  mockRedirect: vi.fn((): never => {
    throw new Error("NEXT_REDIRECT");
  }),
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
  mockListAuditLogFilterChoices: vi.fn(),
  mockListAuditLogPage: vi.fn(),
  mockResolveInstitutionMediaUrl: vi.fn(),
}));

// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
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
  resolveInstitutionMediaUrl: mockResolveInstitutionMediaUrl,
}));
vi.mock("@/server/institution-workspace/audit-log-query", () => ({
  listAuditLogFilterChoices: mockListAuditLogFilterChoices,
  listAuditLogPage: mockListAuditLogPage,
}));

import { MotifTile } from "@/components/brand/motif-tile";
import { AccessError } from "@/server/auth/access-core";
import AuditLogPage from "./page";

const renderPage = async (searchParams: Record<string, string> = {}): Promise<string> => {
  const page = await AuditLogPage({
    params: Promise.resolve({ institutionSlug: "seed-academy" }),
    searchParams: Promise.resolve(searchParams),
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
  mockResolveInstitutionMediaUrl.mockResolvedValue(null);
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

describe("the audit log page with a search that matches nothing", () => {
  it("offers Bersihkan filter back to the log without any search or filter", async () => {
    const html = await renderPage({ q: "tidak ada", peristiwa: "x", aktor: "y" });

    expect(html).toMatch(
      /<a href="\/institution\/seed-academy\/audit-log"[^>]*><span>Bersihkan filter<\/span><\/a>/,
    );
  });

  it("offers no Bersihkan filter when the log is empty without any filter", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Bersihkan filter");
  });
});

describe("the audit log page for a person who is not a member", () => {
  it("reads neither the summary nor the logo of the institution", async () => {
    mockRequireAdminInstitutionBySlug.mockRejectedValue(
      new AccessError("forbidden", 403, "Not a member"),
    );

    await expect(renderPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith("/");
    expect(mockLoadVerificationSummary).not.toHaveBeenCalled();
    expect(mockResolveInstitutionMediaUrl).not.toHaveBeenCalled();
  });
});

describe("the audit log header tile", () => {
  it("shows the institution's logo when it has one", async () => {
    mockResolveInstitutionMediaUrl.mockResolvedValue("https://files.test/logo.png");

    const html = await renderPage();

    expect(html).toContain('class="header-picture-tile"');
    expect(html).toContain('<img src="https://files.test/logo.png"');
    expect(html).not.toContain("motif-tile");
  });

  it("shows the motif tile when the institution has no logo", async () => {
    const html = await renderPage();

    expect(html).toContain('class="motif-tile"');
    expect(html).not.toContain("<img");
  });

  it("turns the logo key of the summary of its own slug into the address", async () => {
    mockLoadVerificationSummary.mockResolvedValue({
      displayName: "Seed Academy",
      logoR2Key: "institutions/seed-academy/logo.png",
    });

    await renderPage();

    expect(mockLoadVerificationSummary).toHaveBeenCalledWith("seed-academy");
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledTimes(1);
    expect(mockResolveInstitutionMediaUrl).toHaveBeenCalledWith(
      "institutions/seed-academy/logo.png",
    );
  });

  it("seeds the motif tile with the institution's name and not with the page title", async () => {
    const html = await renderPage();

    expect(html).toContain(renderToStaticMarkup(<MotifTile seedText="Seed Academy" />));
    expect(html).not.toContain(renderToStaticMarkup(<MotifTile seedText="Log audit" />));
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

describe("the audit log paging", () => {
  const eventOf = (index: number) => ({
    id: `event-${index}`,
    eventType: "institution.updated",
    actorName: "Rina",
    metadata: {},
    createdAt: new Date("2026-12-10T03:30:00.000Z"),
    participantRemoval: null,
  });

  it("shows the range pill, the arrows and the rows choice, and the next page keeps the rows", async () => {
    mockListAuditLogPage.mockResolvedValue({
      rows: Array.from({ length: 5 }, (_, index) => eventOf(index)),
      total: 12,
    });

    const html = await renderPage({ baris: "5" });

    expect(html).toContain("1–5 dari 12");
    expect(html).toContain("Halaman 1 dari 3");
    expect(html).toContain("5 baris");
    expect(html).toContain('href="/institution/seed-academy/audit-log?baris=5&amp;page=2"');
  });

  it("reads the rows the address names, 50 when it names none, and 50 for a number that is not one of the four choices", async () => {
    await renderPage({ baris: "5" });
    await renderPage();
    await renderPage({ baris: "100000" });

    expect(mockListAuditLogPage.mock.calls.map((call) => call[2])).toEqual([
      { limit: 5, offset: 0 },
      { limit: 50, offset: 0 },
      { limit: 50, offset: 0 },
    ]);
  });

  it("shows no paging when the log has no entries", async () => {
    const html = await renderPage();

    expect(html).not.toContain("Baris per halaman");
  });

  it("sends a page past the end to the last page with the filter and the rows kept", async () => {
    mockListAuditLogPage.mockResolvedValue({ rows: [], total: 12 });

    await expect(renderPage({ q: "rina", baris: "5", page: "9" })).rejects.toThrow("NEXT_REDIRECT");

    expect(mockRedirect).toHaveBeenCalledWith(
      "/institution/seed-academy/audit-log?q=rina&baris=5&page=3",
    );
  });

  it("does not redirect the last page, nor a log with no entries", async () => {
    mockListAuditLogPage.mockResolvedValue({
      rows: [eventOf(10), eventOf(11)],
      total: 12,
    });
    await renderPage({ baris: "5", page: "3" });
    mockListAuditLogPage.mockResolvedValue({ rows: [], total: 0 });
    await renderPage({ page: "4" });

    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("opens page 1 for a page number of twenty digits", async () => {
    await renderPage({ page: "12345678901234567890" });

    expect(mockListAuditLogPage.mock.calls[0]?.[2]).toEqual({ limit: 50, offset: 0 });
  });

  it("keeps the rows when Bersihkan filter clears a search that matched nothing", async () => {
    const html = await renderPage({ q: "tidak ada", baris: "10" });

    expect(html).toContain('href="/institution/seed-academy/audit-log?baris=10"');
  });
});
