// @vitest-environment node

// The card of a hosted competition and the card of a repost.

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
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
};

const render = (competition: CompetitionCardItem): string =>
  renderToStaticMarkup(<CompetitionCard competition={competition} />);

describe("the card of a hosted competition", () => {
  it("shows no repost label, no cabang count and no cover image", () => {
    const html = render(HOSTED_ITEM);

    expect(html).not.toContain("Dikelola di luar Lombakita");
    expect(html).not.toContain("cabang lomba");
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

    expect(html).toContain("Dikelola di luar Lombakita");
    expect(html).toContain("3 cabang lomba");
    expect(html).toMatch(
      /<img [^>]*alt="Poster Lomba Desain Poster"[^>]*class="competition-cover-image"|<img [^>]*class="competition-cover-image"[^>]*alt="Poster Lomba Desain Poster"/,
    );
    expect(html).not.toContain("competition-cover-label");
    expect(html).not.toContain("Olimpiade");
  });

  it("shows no cabang count for one cabang and the topic label when it has no image", () => {
    const html = render({ ...REPOST_ITEM, categoryCount: 1, coverImageUrl: null });

    expect(html).toContain("Dikelola di luar Lombakita");
    expect(html).not.toContain("cabang lomba");
    expect(html).toContain("competition-cover-label");
    expect(html).toContain("Olimpiade");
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
});
