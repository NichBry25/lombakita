// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { mockRequireRolePage, mockListCandidatePublishedResults } = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockListCandidatePublishedResults: vi.fn(),
}));

vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/participants/result-service", () => ({
  listCandidatePublishedResults: mockListCandidatePublishedResults,
}));
vi.mock("@/server/institution-workspace/institution-media-urls", () => ({
  resolveInstitutionMediaUrl: vi.fn().mockResolvedValue(null),
}));

import CandidateResultsPage from "./page";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";

const resultsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    registrationId: `reg-${index + 1}`,
    competitionTitle: `Lomba ${index + 1}`,
    institutionLogoR2Key: null,
    resultLabel: "Juara 1",
    publishedAt: new Date("2026-11-20T03:00:00.000Z"),
  }));

const renderPageWith = async (count: number): Promise<string> => {
  mockListCandidatePublishedResults.mockResolvedValue(resultsOf(count));
  return renderToStaticMarkup(await CandidateResultsPage());
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "candidate-1" } });
});

describe("the candidate results list", () => {
  it("shows 10 of 11 results with a paging control that has its label", async () => {
    const markup = await renderPageWith(11);

    expect(markup).toContain("Lomba 10");
    expect(markup).not.toContain("Lomba 11");
    expect(markup).toContain('aria-label="Halaman riwayat lomba"');
    expect(markup).toContain("1–10 dari 11");
  });

  it("shows no paging when there are no results", async () => {
    const markup = await renderPageWith(0);

    expect(markup).not.toContain("Halaman riwayat lomba");
    expect(markup).not.toContain("registration-table-paging");
  });
});

describe("the candidate results list in English", () => {
  const renderInEnglish = async (count: number): Promise<string> => {
    mockListCandidatePublishedResults.mockResolvedValue(resultsOf(count));
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    return renderToStaticMarkup(
      <LanguageProvider language="en">{await CandidateResultsPage()}</LanguageProvider>,
    );
  };

  it("names the page, its back arrow, its paging and each result", async () => {
    const markup = await renderInEnglish(11);

    expect(markup).toContain("Competition history");
    expect(markup).toContain('aria-label="Back to Candidate dashboard"');
    expect(markup).toContain('aria-label="Competition history pages"');
    expect(markup).toContain('<span class="record-meta">Result</span>');
  });

  it("shows the empty state", async () => {
    const markup = await renderInEnglish(0);

    expect(markup).toContain("No published results yet");
    expect(markup).toContain(
      "The final decision will appear here after the organizer publishes it.",
    );
  });
});
