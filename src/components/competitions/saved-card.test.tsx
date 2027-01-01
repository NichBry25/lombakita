// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { formatWib } from "@/lib/dates/date-format";
import type { SavedCompetitionItem } from "@/server/saved-competitions/saved-competition-service";

// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import { SavedCard } from "./saved-card";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date("2027-01-10T05:00:00.000Z");

const itemOf = (overrides: Partial<SavedCompetitionItem>): SavedCompetitionItem => ({
  competitionId: "comp_1",
  slug: "lomba-uji",
  title: "Lomba Uji",
  institutionSlug: "acme",
  institutionName: "Acme",
  topics: [],
  mode: "individual",
  registrationEndAt: new Date(NOW.getTime() + 3 * DAY_MS),
  isFinished: false,
  savedAt: new Date("2026-11-01T00:00:00.000Z"),
  savedStatus: "available",
  institutionLogoR2Key: null,
  ...overrides,
});

const renderCard = (item: SavedCompetitionItem, logoUrl: string | null = null): string =>
  renderToStaticMarkup(
    <ul>
      <SavedCard item={item} logoUrl={logoUrl} now={NOW} language="id" />
    </ul>,
  );

describe("the saved card", () => {
  it("is one link to the competition, with its logo, its title, its organizer and its days left", () => {
    const closesAt = new Date(NOW.getTime() + 3 * DAY_MS);

    const html = renderCard(itemOf({ registrationEndAt: closesAt }), "https://logo.test/acme.png");

    expect(html).toContain(
      '<a href="/competitions/acme/lomba-uji" class="ui-card saved-card saved-card-link">',
    );
    expect(html).toContain('src="https://logo.test/acme.png"');
    expect(html).toContain('<span class="saved-card-title">Lomba Uji</span>');
    expect(html).toContain('<span class="record-meta">Acme</span>');
    expect(html).toContain(
      `Tutup <time dateTime="${closesAt.toISOString()}">${formatWib(closesAt, "shortDate")}</time>`,
    );
    expect(html).toContain(">H-3<");
    expect(html).not.toContain("Pendaftaran ditutup");
  });

  it("shows the closed pill and no days left once the close date has passed", () => {
    const html = renderCard(itemOf({ registrationEndAt: new Date(NOW.getTime() - DAY_MS) }));

    expect(html).toContain('data-status="closed"');
    expect(html).toContain("Pendaftaran ditutup");
    expect(html).not.toContain("saved-card-countdown");
    expect(html).not.toContain("Tanpa tenggat aktif");
  });

  it.each([
    ["id", "Tutup ", "Selesai"],
    ["en", "Closed ", "Finished"],
  ] as const)(
    "says a finished repost is finished, beside its close, in %s",
    (language, lead, badge) => {
      const closesAt = new Date(NOW.getTime() - DAY_MS);
      const item = itemOf({ registrationEndAt: closesAt, isFinished: true });

      const html = renderToStaticMarkup(
        <LanguageProvider language={language}>
          <ul>
            <SavedCard item={item} logoUrl={null} now={NOW} language={language} />
          </ul>
        </LanguageProvider>,
      );

      expect(html).toContain(`${lead}<time dateTime="${closesAt.toISOString()}">`);
      expect(html).toContain(`data-status="closed">${badge}</span>`);
      expect(html).not.toContain("Pendaftaran ditutup");
      expect(html).not.toContain("Registration closed");
    },
  );

  it("says a finished repost without a close date is finished", () => {
    const html = renderCard(itemOf({ registrationEndAt: null, isFinished: true }));

    expect(html).toContain('data-status="closed">Selesai</span>');
    expect(html).not.toContain("Tanpa tenggat aktif");
  });

  it("says Tanpa tenggat aktif for a competition with no close date", () => {
    const html = renderCard(itemOf({ registrationEndAt: null }));

    expect(html).toContain("Tanpa tenggat aktif");
    expect(html).not.toContain("Pendaftaran ditutup");
  });

  it("is a plain card with the Tidak tersedia pill and no link when the competition is unavailable", () => {
    const html = renderCard(itemOf({ savedStatus: "unavailable" }));

    expect(html).not.toContain("<a ");
    expect(html).toContain("Tidak tersedia");
    expect(html).toContain("ui-card saved-card");
  });
});

describe("the saved card in each language", () => {
  const renderInEnglish = (item: SavedCompetitionItem): string =>
    renderToStaticMarkup(
      <LanguageProvider language="en">
        <ul>
          <SavedCard item={item} logoUrl={null} now={NOW} language="en" />
        </ul>
      </LanguageProvider>,
    );

  it("says Closes before the close date and links the English address", () => {
    const closesAt = new Date(NOW.getTime() + 3 * DAY_MS);

    const html = renderInEnglish(itemOf({ registrationEndAt: closesAt }));

    expect(html).toContain('href="/en/competitions/acme/lomba-uji"');
    expect(html).toContain(
      `Closes <time dateTime="${closesAt.toISOString()}">${formatWib(closesAt, "shortDate", "en")}</time>`,
    );
    expect(html).toContain(">in 3 days<");
  });

  it("says Closed after the close date", () => {
    const html = renderInEnglish(itemOf({ registrationEndAt: new Date(NOW.getTime() - DAY_MS) }));

    expect(html).toContain("Closed <time");
    expect(html).toContain("Registration closed");
    expect(html).not.toContain("Closes");
  });

  it("names a missing close date and an unavailable competition", () => {
    expect(renderInEnglish(itemOf({ registrationEndAt: null }))).toContain("No active deadline");
    expect(renderInEnglish(itemOf({ savedStatus: "unavailable" }))).toContain("Not available");
  });

  it("keeps the plain address in Indonesian", () => {
    const html = renderCard(itemOf({}));

    expect(html).toContain('href="/competitions/acme/lomba-uji"');
    expect(html).not.toContain("/en/");
  });
});

describe("the saved card of a deleted institution", () => {
  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("names the organizer in %s", (language, shownName) => {
    const html = renderToStaticMarkup(
      <LanguageProvider language={language}>
        <ul>
          <SavedCard
            item={itemOf({ institutionName: "Institusi dihapus" })}
            logoUrl={null}
            now={NOW}
            language={language}
          />
        </ul>
      </LanguageProvider>,
    );

    expect(html).toContain(`<span class="record-meta">${shownName}</span>`);
  });
});
