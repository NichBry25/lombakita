// @vitest-environment node

// The card of a hosted competition and the card of a repost.

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseCardLabel,
} from "@/lib/competitions/competition-phase";
import { formatRupiah } from "@/lib/finance/payment-display";
import { COMPETITION_LABEL_WORDS } from "@/lib/language/words/competition-label-words";
import { CompetitionCard, type CompetitionCardItem } from "./competition-card";

const HOSTED_ITEM: CompetitionCardItem = {
  id: "competition-1",
  slug: "lomba-1",
  title: "Lomba Desain Poster",
  primaryTopic: "olympiad",
  mode: "individual",
  location: "online",
  registrationStartAt: null,
  registrationEndAt: new Date("2099-12-01T00:00:00.000Z"),
  eventStartAt: null,
  eventEndAt: null,
  resultAnnouncementAt: null,
  cancelledAt: null,
  hasPublishedResult: false,
  institutionSlug: "acme",
  institutionName: "Acme",
  institutionLogoUrl: null,
  channel: "hosted",
  categoryCount: 0,
  coverImageUrl: null,
  feeAmount: null,
  feeCurrency: null,
  repostLowestPriceToday: null,
  repostEveryCabangStatesPrice: false,
  repostStatedPricesAllEqual: false,
};

const REPOST_ITEM: CompetitionCardItem = {
  ...HOSTED_ITEM,
  institutionSlug: "lombakita",
  institutionName: "Himpunan Contoh",
  channel: "staff_repost",
  categoryCount: 1,
};

const render = (competition: CompetitionCardItem): string =>
  renderToStaticMarkup(<CompetitionCard competition={competition} />);

describe("the card of a hosted competition", () => {
  it("shows no repost label, no cabang count and no cover image", () => {
    const html = render(HOSTED_ITEM);

    expect(html).not.toContain('class="status-badge">Repost<');
    expect(html).not.toContain("Cabang: ");
    expect(html).not.toContain("competition-cover-image");
    expect(html).toContain("Olimpiade");
  });
});

describe("the card of a repost", () => {
  it("shows the label, the cabang count and the poster in place of the topic label", () => {
    const html = render({
      ...REPOST_ITEM,
      categoryCount: 3,
      coverImageUrl: "https://files.test/poster.png",
    });

    expect(html).toContain('class="status-badge">Repost<');
    expect(html).toContain("Cabang: 3");
    expect(html).toMatch(
      /<img [^>]*alt="Poster Lomba Desain Poster"[^>]*class="competition-cover-image"|<img [^>]*class="competition-cover-image"[^>]*alt="Poster Lomba Desain Poster"/,
    );
    expect(html).not.toContain("Olimpiade");
  });

  it("puts the cabang pill at the bottom of the cover, not in the white panel", () => {
    const html = render({
      ...REPOST_ITEM,
      categoryCount: 3,
      coverImageUrl: "https://files.test/poster.png",
    });

    const cover = html.slice(html.indexOf('class="competition-cover"'), html.indexOf("</a>"));
    const foot = /<span class="competition-cover-foot">([\s\S]*?)<\/span><\/span>/.exec(cover);
    expect(foot?.[1]).toContain("Cabang: 3");
    const badges = html.slice(html.indexOf('class="competition-card-badges"'));
    expect(badges.slice(0, badges.indexOf("</div>"))).not.toContain("Cabang");
  });

  it("keeps the topic label and the cabang pill together on a card without a poster", () => {
    const html = render({ ...REPOST_ITEM, categoryCount: 2, coverImageUrl: null });

    const foot = /<span class="competition-cover-foot">([\s\S]*?)<\/span><\/span>/.exec(html);
    const footHtml = foot?.[1] ?? "";
    expect(footHtml).toContain("Olimpiade");
    expect(footHtml.indexOf("Cabang: 2")).toBeGreaterThan(footHtml.indexOf("Olimpiade"));
  });

  it("shows no cabang count for one cabang and the topic label when it has no image", () => {
    const html = render({ ...REPOST_ITEM, categoryCount: 1, coverImageUrl: null });

    expect(html).toContain('class="status-badge">Repost<');
    expect(html).not.toContain("Cabang: ");
    expect(html).toContain("competition-cover-label");
    expect(html).toContain("Olimpiade");
  });

  it("names the cabang count in the cover link", () => {
    const withCount = render({ ...REPOST_ITEM, categoryCount: 2 });
    const withOne = render({ ...REPOST_ITEM, categoryCount: 1 });

    expect(withCount).toContain('aria-label="Buka Lomba Desain Poster, Cabang: 2"');
    expect(withOne).toContain('aria-label="Buka Lomba Desain Poster"');
  });

  it("labels a repost with the pill Repost and no longer with the old words", () => {
    const html = render(REPOST_ITEM);

    expect(html).toContain('class="status-badge">Repost<');
    expect(html).not.toContain("Dikelola di luar Lombakita");
  });

  it("names the organiser line it was given", () => {
    const html = render(REPOST_ITEM);

    expect(html).toContain("Himpunan Contoh");
  });

  it("shows the fee on a repost card", () => {
    const html = render({
      ...REPOST_ITEM,
      repostLowestPriceToday: 0,
      repostEveryCabangStatesPrice: true,
      repostStatedPricesAllEqual: false,
    });

    expect(html).toContain('<p class="competition-fee">Mulai Gratis</p>');
  });

  it("says the fee is not stated on a repost card that gives no price", () => {
    const html = render({ ...REPOST_ITEM, repostLowestPriceToday: null });

    expect(html).toContain('<p class="competition-fee">Biaya tidak disebut</p>');
  });

  it("shows up to three prize lines under the title block of a repost", () => {
    const html = render({
      ...REPOST_ITEM,
      prizeRows: [
        prizeRowOf("Juara 1", "Rp 2.000.000"),
        prizeRowOf("Juara 2", "Piala"),
        prizeRowOf("Juara 3", ""),
        prizeRowOf("Juara Harapan", "Sertifikat"),
      ],
    });

    expect(html).toContain('<ul class="competition-card-prizes" aria-label="Hadiah">');
    const lines = [...html.matchAll(/<li class="competition-prize">([^<]*)<\/li>/g)];
    expect(lines.map((line) => line[1])).toEqual([
      "Juara 1: Rp 2.000.000",
      "Juara 2: Piala",
      "Juara 3",
    ]);
    expect(html).not.toContain("Juara Harapan");
    const feeAt = html.indexOf('class="competition-fee"');
    const prizesAt = html.indexOf('class="competition-card-prizes"');
    const footerAt = html.indexOf('class="competition-card-footer"');
    expect(prizesAt).toBeGreaterThan(feeAt);
    expect(footerAt).toBeGreaterThan(prizesAt);
  });

  it("shows no prize list without a row", () => {
    const withoutRows = [REPOST_ITEM, { ...REPOST_ITEM, prizeRows: [] }, HOSTED_ITEM];

    for (const item of [...withoutRows, { ...HOSTED_ITEM, prizeRows: [] }]) {
      expect(render(item)).not.toContain("competition-card-prizes");
    }
  });

  it("shows the phase of the cabang that is still open", () => {
    const past = new Date("2020-01-01T00:00:00.000Z");
    const future = new Date("2099-12-01T00:00:00.000Z");
    const lombaInProgress = {
      ...REPOST_ITEM,
      registrationEndAt: past,
      eventStartAt: past,
      eventEndAt: future,
    };

    const html = render({
      ...lombaInProgress,
      cabangDates: [
        {
          registrationStartAt: null,
          registrationEndAt: future,
          eventStartAt: null,
          eventEndAt: null,
          resultAnnouncementAt: null,
        },
      ],
    });

    const label = getCompetitionPhaseCardLabel("registration_open", "id");
    const status = getCompetitionPhaseBadgeStatus("registration_open");
    expect(html).toContain(`data-status="${status}">${label} · <time`);
    expect(render(lombaInProgress)).not.toContain(`data-status="${status}">${label}`);
  });
});

const prizeRowOf = (title: string, description: string) => ({
  rankLabel: null,
  title,
  description,
  cashAmount: null,
  isCertificate: false,
});

describe("the fee on a hosted card", () => {
  it("shows the fee on a hosted card", () => {
    const html = render({ ...HOSTED_ITEM, feeAmount: 75000, feeCurrency: "IDR" });

    expect(html).toContain('<p class="competition-fee">Rp 75.000</p>');
  });

  it("says Gratis on a hosted card with no fee", () => {
    const html = render({ ...HOSTED_ITEM, feeAmount: null, feeCurrency: null });

    expect(html).toContain('<p class="competition-fee">Gratis</p>');
  });

  it("shows a hosted competition's cabang count and its cabang price", () => {
    const html = render({
      ...HOSTED_ITEM,
      categoryCount: 2,
      feeAmount: null,
      repostLowestPriceToday: 50000,
      repostEveryCabangStatesPrice: true,
      repostStatedPricesAllEqual: false,
    });

    expect(html).toContain("Cabang: 2");
    expect(html).toContain(`<p class="competition-fee">Mulai ${formatRupiah(50000, "IDR")}</p>`);
    expect(html).not.toContain('class="status-badge">Repost<');
  });

  it("shows no cabang badge for one cabang", () => {
    const html = render({
      ...HOSTED_ITEM,
      categoryCount: 1,
      repostLowestPriceToday: 0,
      repostEveryCabangStatesPrice: true,
      repostStatedPricesAllEqual: true,
    });

    expect(html).not.toContain("Cabang: ");
    expect(html).toContain('<p class="competition-fee">Gratis</p>');
  });

  it("shows the competition's own fee with no cabang", () => {
    const html = render({
      ...HOSTED_ITEM,
      categoryCount: 0,
      feeAmount: 50000,
      feeCurrency: "IDR",
      repostLowestPriceToday: 0,
    });

    expect(html).toContain(`<p class="competition-fee">${formatRupiah(50000, "IDR")}</p>`);
  });
});

describe("the card in English", () => {
  const renderEnglish = (competition: CompetitionCardItem): string =>
    renderToStaticMarkup(
      <LanguageProvider language="en">
        <CompetitionCard competition={competition} />
      </LanguageProvider>,
    );

  it("shows the mode, the topic, the phase and the fee", () => {
    const html = renderEnglish({ ...HOSTED_ITEM, mode: "both", primaryTopic: "essay" });

    const modeLabel = COMPETITION_LABEL_WORDS.en.mode.both;
    expect(html).toContain(`<span class="status-badge">${modeLabel}</span>`);
    expect(html).toContain('<span class="competition-cover-label">Essay</span>');
    expect(html).toContain('data-status="open">Open · <time');
    expect(html).toContain('<p class="competition-fee">Free</p>');
  });

  it("links its competition at the English address from the cover and from the title", () => {
    const html = renderEnglish({ ...HOSTED_ITEM, slug: "lomba-uji" });

    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href);

    expect(hrefs).toEqual(["/en/competitions/acme/lomba-uji", "/en/competitions/acme/lomba-uji"]);
  });

  it("names three branches in the cover link", () => {
    const html = renderEnglish({ ...REPOST_ITEM, categoryCount: 3 });

    expect(html).toContain('aria-label="Open Lomba Desain Poster, Branches: 3"');
  });

  it("names the prize list Prizes", () => {
    const html = renderEnglish({ ...REPOST_ITEM, prizeRows: [prizeRowOf("First", "Trophy")] });

    expect(html).toContain('<ul class="competition-card-prizes" aria-label="Prizes">');
  });
});
