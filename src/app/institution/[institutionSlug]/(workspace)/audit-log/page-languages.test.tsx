// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

const {
  mockPush,
  mockListAuditLogFilterChoices,
  mockListAuditLogPage,
  mockLoadVerificationSummary,
} = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockListAuditLogFilterChoices: vi.fn(),
  mockListAuditLogPage: vi.fn(),
  mockLoadVerificationSummary: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ push: mockPush, replace: vi.fn() }),
  usePathname: () => "/institution/seed-academy/audit-log",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn(async () => ({ user: { id: "user-7" } })),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: vi.fn(async () => ({ institutionId: "inst-1" })),
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: vi.fn(async () => null),
}));
vi.mock("@/server/institution-workspace/audit-log-query", () => ({
  listAuditLogFilterChoices: mockListAuditLogFilterChoices,
  listAuditLogPage: mockListAuditLogPage,
}));

import AuditLogPage from "./page";

const PATH = "/institution/seed-academy/audit-log";

const renderPage = async (
  searchParams: Record<string, string> = {},
  language: AppLanguage = "en",
): Promise<HTMLElement> => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await AuditLogPage({
    params: Promise.resolve({ institutionSlug: "seed-academy" }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(<LanguageProvider language={language}>{page}</LanguageProvider>).container;
};

const eventOf = (index: number, eventType = "member.role_changed") => ({
  id: `event-${index}`,
  eventType,
  actorName: "Rina",
  metadata: { from: "institution_staff", to: "institution_owner" },
  createdAt: new Date("2026-12-10T03:30:00.000Z"),
  participantRemoval: null,
});

const textsOf = (elements: Iterable<Element>): string[] =>
  Array.from(elements, (element) => (element.textContent ?? "").trim());

const logWithEntries = (total: number, shown: number) => {
  mockListAuditLogFilterChoices.mockResolvedValue({
    eventTypes: ["result_published", "member.removed", "member.role_changed"],
    actors: [{ id: "user-7", name: "Rina" }],
  });
  mockListAuditLogPage.mockResolvedValue({
    rows: Array.from({ length: shown }, (_, index) => eventOf(index)),
    total,
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  mockLoadVerificationSummary.mockResolvedValue({ displayName: "Seed Academy" });
  mockListAuditLogFilterChoices.mockResolvedValue({ eventTypes: [], actors: [] });
  mockListAuditLogPage.mockResolvedValue({ rows: [], total: 0 });
});

afterEach(() => {
  cleanup();
});

describe("the audit log in English", () => {
  it("reads the header with the way back to the public page of the institution", async () => {
    const container = await renderPage();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Audit log");
    expect(container.querySelector(".tile-header-sub-line")?.textContent).toBe(
      "History of important changes for Seed Academy, newest first.",
    );
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
      "/en/institution/seed-academy",
    );
  });

  it("keeps the plain way back in Indonesian", async () => {
    await renderPage({}, "id");

    expect(screen.getByRole("link", { name: "Kembali" }).getAttribute("href")).toBe(
      "/institution/seed-academy",
    );
  });

  it("reads the table, its row and the count", async () => {
    logWithEntries(3, 3);

    const container = await renderPage();

    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("3 entries recorded");
    expect(container.querySelector("table")).not.toBeNull();
    const headers = textsOf(container.querySelectorAll("thead th"));
    expect(headers).toEqual(["Event", "Actor", "Summary", "Time", "Actions"]);
    const firstRow = container.querySelector("tbody tr")!;
    expect(firstRow.textContent).toContain("Member role changed");
    expect(firstRow.textContent).toContain("Staff to Owner");
    expect(firstRow.textContent).toContain("View data");
    expect(screen.getAllByRole("region", { name: "Audit log" }).length).toBeGreaterThan(0);
  });

  it("counts one entry in the singular", async () => {
    logWithEntries(1, 1);

    await renderPage();

    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("1 entry recorded");
  });

  it("says that the log is empty", async () => {
    await renderPage();

    expect(screen.getByText("No audit entries yet")).toBeTruthy();
    expect(
      screen.getByText("Administrative actions and important changes will appear here."),
    ).toBeTruthy();
  });

  it("offers to clear the filters when nothing matches", async () => {
    await renderPage({ q: "nothing" });

    expect(screen.getByText("No matching entries")).toBeTruthy();
    expect(screen.getByText("Try another keyword or loosen the filters.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clear filters" }).getAttribute("href")).toBe(PATH);
  });

  it("names the paging", async () => {
    logWithEntries(12, 5);

    await renderPage({ baris: "5" });

    expect(screen.getByRole("navigation", { name: "Audit log pages" })).toBeTruthy();
  });

  it("finds an event by its English name", async () => {
    logWithEntries(1, 1);

    await renderPage({ q: "member removed" });

    expect(mockListAuditLogPage.mock.calls[0]?.[2].eventTypesNamedByText).toEqual([
      "member.removed",
    ]);
  });

  it("finds a deleted account by its English name", async () => {
    logWithEntries(1, 1);

    await renderPage({ q: "Deleted account" });

    expect(mockListAuditLogPage.mock.calls[0]?.[2].actorNamesNamedByText).toEqual(["Akun dihapus"]);
  });
});

describe("the search and the filters of the audit log in English", () => {
  it("names the search and offers the events by their English names", async () => {
    logWithEntries(3, 3);
    await renderPage();

    const search = screen.getByRole("combobox", { name: "Search" });
    expect(search.getAttribute("placeholder")).toBe("Event or actor name");
    fireEvent.click(screen.getByRole("combobox", { name: /^Event/ }));

    expect(textsOf(screen.getAllByRole("option"))).toEqual([
      "All",
      "Member removed",
      "Member role changed",
      "Result published",
    ]);
  });

  it.each([
    ["removed", "Event"],
    ["rina", "Actor"],
  ])("marks the suggestion for %s as %s", async (typed, kind) => {
    logWithEntries(3, 3);
    await renderPage();

    const search = screen.getByRole("combobox", { name: "Search" });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: typed } });

    expect(screen.getByRole("option").textContent).toContain(kind);
  });

  it.each([
    [1, "1 matching entry"],
    [3, "3 matching entries"],
  ])("counts %i matching entries and offers all of them again", async (total, sentence) => {
    logWithEntries(total, total);
    await renderPage({ peristiwa: "member.removed" });

    expect(screen.getByRole("status").textContent).toContain(sentence);
    expect(screen.getByRole("button", { name: "Show all" })).toBeTruthy();
  });

  it("names the time filter, its two days and its buttons", async () => {
    logWithEntries(1, 1);
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Filter by time" }));

    expect(screen.getByLabelText("From")).toBeTruthy();
    expect(screen.getByLabelText("To")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Apply" })).toBeTruthy();
  });

  it("names the actor filter, its search and its choices", async () => {
    logWithEntries(1, 1);
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Filter by actor" }));
    const search = screen.getByLabelText("Search actors");
    const panel = search.closest("div")!.parentElement!;

    expect(within(panel).getByRole("button", { name: "All actors" })).toBeTruthy();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No matching actors.")).toBeTruthy();
  });
});

describe("a deleted account in the audit log", () => {
  const logDeletedAccount = () => {
    mockListAuditLogFilterChoices.mockResolvedValue({
      eventTypes: ["participant.removed", "submission.file_accessed"],
      actors: [{ id: "user-9", name: "Akun dihapus" }],
    });
    mockListAuditLogPage.mockResolvedValue({
      rows: [
        {
          ...eventOf(1, "participant.removed"),
          actorName: "Akun dihapus",
          participantRemoval: {
            removedNames: ["Akun dihapus"],
            competitionTitle: "Lomba Puisi",
          },
        },
        {
          ...eventOf(2, "submission.file_accessed"),
          metadata: { fileName: "[dihapus]", version: 2 },
        },
      ],
      total: 2,
    });
  };

  const cellTextsOf = (container: HTMLElement, rowIndex: number): string[] => {
    const rows = container.querySelectorAll("tbody tr");
    return textsOf(rows[rowIndex]!.querySelectorAll("td, th"));
  };

  it.each([
    ["id", "Akun dihapus"],
    ["en", "Deleted account"],
  ] as const)("is named as the actor in %s", async (language, shownName) => {
    logDeletedAccount();

    const container = await renderPage({}, language);

    expect(cellTextsOf(container, 0)).toContain(shownName);
  });

  it.each([
    ["id", "Saring aktor", "Akun dihapus"],
    ["en", "Filter by actor", "Deleted account"],
  ] as const)("is named in the actor filter in %s", async (language, filterName, shownName) => {
    logDeletedAccount();
    await renderPage({}, language);

    fireEvent.click(screen.getByRole("button", { name: filterName }));

    expect(screen.getByRole("button", { name: shownName })).toBeTruthy();
  });

  it.each([
    ["id", "Akun dihapus dari Lomba Puisi"],
    ["en", "Deleted account from Lomba Puisi"],
  ] as const)("is named as the removed participant in %s", async (language, summary) => {
    logDeletedAccount();

    const container = await renderPage({}, language);

    expect(cellTextsOf(container, 0)).toContain(summary);
  });

  it.each([
    ["id", "[dihapus], versi 2"],
    ["en", "[deleted], version 2"],
  ] as const)("reads the replaced file name in %s", async (language, summary) => {
    logDeletedAccount();

    const container = await renderPage({}, language);

    expect(cellTextsOf(container, 1)).toContain(summary);
  });
});
