// @vitest-environment jsdom

import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), usePathname: () => "/admin" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/components/admin/host-check-queue", () => ({ HostCheckQueue: () => null }));
vi.mock("@/components/admin/host-trust-watch-list", () => ({ HostTrustWatchList: () => null }));
vi.mock("@/components/admin/tick-queue", () => ({ TickQueue: () => null }));
vi.mock("@/components/admin/report-queue", () => ({ ReportQueue: () => null }));
vi.mock("@/components/admin/repost-takedown-queue", () => ({ RepostTakedownQueue: () => null }));
vi.mock("@/components/admin/repost-claim-queue", () => ({ RepostClaimQueue: () => null }));

import FinanceLayout from "@/app/finance/layout";
import AdminHostChecksSectionPage, { generateMetadata } from "./host-checks/[tab]/[section]/page";
import AdminLayout from "./layout";
import AdminHubPage from "./page";

const QUEUE_DESCRIPTION_EN =
  "Check new organizers, institution checkmarks and competition reports.";

beforeEach(() => {
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
});

const show = (page: ReactNode) => render(<LanguageProvider language="en">{page}</LanguageProvider>);

const linkTextsIn = (navigationName: string): (string | null)[] =>
  Array.from(screen.getByRole("navigation", { name: navigationName }).querySelectorAll("a")).map(
    (link) => link.textContent,
  );

describe("the navigations of staff on an English page", () => {
  it("names the platform navigation and its links", async () => {
    show(await AdminLayout({ children: null }));

    expect(linkTextsIn("Platform Operations navigation")).toEqual([
      "Platform Operations",
      "Institutions",
      "Moderation",
      "Queue",
      "Featured",
      "Reposts",
    ]);
  });

  it("names the finance navigation and its links", async () => {
    show(await FinanceLayout({ children: null }));

    expect(linkTextsIn("Finance Operations navigation")).toEqual([
      "Finance Operations",
      "Payment disputes",
      "Payments on hold",
      "Fee rules",
    ]);
  });
});

describe("the overview of staff on an English page", () => {
  it("names every card and what it leads to", async () => {
    show(await AdminHubPage());

    const cards = Array.from(document.querySelectorAll(".hub-card")).map((card) => [
      card.querySelector("h2")?.textContent,
      card.querySelector("p")?.textContent,
    ]);
    expect(cards).toEqual([
      [
        "Institutions",
        "See the registered institutions, their checkmarks and their status history.",
      ],
      [
        "Moderation",
        "Search for accounts, institutions or competitions and handle internal support.",
      ],
      ["Check queue", QUEUE_DESCRIPTION_EN],
      ["Featured competitions", "Choose the order of the competitions highlighted to the public."],
      [
        "Competition reposts",
        "Publish competitions from posts on other platforms under the name Info Lomba.",
      ],
    ]);
    expect(
      screen.getByText("Manage verification, moderation and featured competitions."),
    ).toBeTruthy();
  });
});

const sectionPageOf = (tab: string, section: string) =>
  AdminHostChecksSectionPage({ params: Promise.resolve({ tab, section }) });

const TAB_NAMES = ["Organizer checks", "Checkmark", "Reports", "Takedowns", "Claims"];

describe("the queue of staff on an English page", () => {
  it.each([
    ["pemeriksaan", "antrean", "Organizer checks", ["Check queue", "Domain watch"]],
    [
      "centang",
      "permintaan",
      "Checkmark",
      ["Checkmark requests", "Name checks", "Running name proofs"],
    ],
    ["laporan", "baru", "Reports", ["New reports", "Currently frozen"]],
    ["penurunan", "permintaan", "Takedowns", ["Takedown requests", "Reposts taken down"]],
    ["klaim", "menunggu", "Claims", ["Pending claims", "Disputed claims"]],
  ])("names the tabs and the sections of %s", async (tab, section, tabName, sectionNames) => {
    show(await sectionPageOf(tab, section));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Check queue");
    expect(screen.getByText(QUEUE_DESCRIPTION_EN)).toBeTruthy();
    expect(linkTextsIn("Check queue")).toEqual(TAB_NAMES);
    expect(linkTextsIn(`${tabName} sections`)).toEqual(sectionNames);
    cleanup();
  });

  it("names the browser tab in the language of the request", async () => {
    await expect(generateMetadata()).resolves.toEqual({
      title: "Check queue",
      description: QUEUE_DESCRIPTION_EN,
    });
    vi.mocked(readRequestLanguage).mockResolvedValue("id");
    await expect(generateMetadata()).resolves.toEqual({
      title: "Antrean pemeriksaan",
      description: "Periksa penyelenggara baru, centang institusi, dan laporan lomba.",
    });
  });
});
