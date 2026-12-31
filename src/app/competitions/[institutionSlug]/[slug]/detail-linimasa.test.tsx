// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { detailLinimasaNodes, SideCardDate, sideDateOf } from "./detail-hosted-parts";
import { DetailLinimasa } from "./detail-linimasa";
import { fixedDateLinimasaNodes } from "./linimasa-nodes";
import { DateOrNotStated } from "./repost-category-section";
import { signedInSideDateOf, signedOutSideDateOf } from "./repost-hosted-inputs";
import { CompetitionCard } from "@/components/competitions/competition-card";
import { SavedCard } from "@/components/competitions/saved-card";

const NOW = "2027-09-01T03:00:00.000Z";
const CLOSE = "2027-09-22T16:59:00.000Z";

const renderTimeline = (language: AppLanguage) => {
  const nodes = fixedDateLinimasaNodes(
    {
      registrationStartAt: null,
      registrationEndAt: CLOSE,
      eventStartAt: null,
      eventEndAt: null,
      resultAnnouncementAt: null,
    },
    NOW,
    language,
  );
  return render(
    <LanguageProvider language={language}>
      <DetailLinimasa nodes={nodes} nowIso={NOW} />
    </LanguageProvider>,
  );
};

const textOf = (container: HTMLElement, selector: string): string | null | undefined =>
  container.querySelector(selector)?.textContent;

afterEach(cleanup);

describe("the side date of a finished competition", () => {
  const timeZoneBefore = process.env.TZ;
  afterEach(() => {
    if (timeZoneBefore === undefined) delete process.env.TZ;
    else process.env.TZ = timeZoneBefore;
  });

  it.each(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"])("is the day in WIB in %s", (zone) => {
    process.env.TZ = zone;
    // The last minute of 1 February in WIB, which is already 2 February in Jayapura.
    const lastDayEnd = new Date("2027-02-01T16:59:00.000Z");
    const source = { resultAnnouncementAt: null, eventEndAt: null };
    const date = sideDateOf(source, "finished", lastDayEnd, false, "id");

    const { container } = render(
      <LanguageProvider language="id">
        <SideCardDate date={date} now={new Date(NOW)} isLate={false} language="id" />
      </LanguageProvider>,
    );

    expect(textOf(container, ".detail-side-label")).toBe("Selesai");
    expect(container.textContent).toContain("1 Feb 2027");
    expect(container.textContent).not.toContain("2 Feb 2027");
  });
});

describe("a date of a repost without a clock time", () => {
  const timeZoneBefore = process.env.TZ;
  afterEach(() => {
    if (timeZoneBefore === undefined) delete process.env.TZ;
    else process.env.TZ = timeZoneBefore;
  });

  const ZONES = ["Asia/Jayapura", "Asia/Jakarta"];
  // The last minute of 1 February in WIB, which is already 2 February in Jayapura.
  const DAY_END = new Date("2099-02-01T16:59:00.000Z");
  const DAY_IN_WIB = /1 Feb(ruari)? 2099/;
  const DAY_AFTER = /2 Feb(ruari)? 2099/;

  const textInZone = (zone: string, element: React.ReactElement): string => {
    process.env.TZ = zone;
    const { container } = render(<LanguageProvider language="id">{element}</LanguageProvider>);
    return container.textContent ?? "";
  };

  const expectDayInWib = (text: string): void => {
    expect(text).toMatch(DAY_IN_WIB);
    expect(text).not.toMatch(DAY_AFTER);
  };

  const openCompetition = {
    phase: "registration_open",
    registrationStartAt: null,
    registrationEndAt: DAY_END,
    eventStartAt: null,
    eventEndAt: null,
    resultAnnouncementAt: null,
    cancelledAt: null,
  };
  const dayOnlyCabang = {
    registrationStartAt: null,
    registrationEndAt: DAY_END,
    registrationEndHasTime: false,
    cancelledAt: null,
  };

  it.each(ZONES)("is the day in WIB on the signed-in side card in %s", (zone) => {
    const competition = openCompetition as unknown as Parameters<typeof signedInSideDateOf>[0];
    const repost = { categories: [dayOnlyCabang] } as unknown as Parameters<
      typeof signedInSideDateOf
    >[1];
    const date = signedInSideDateOf(competition, repost, new Date(NOW), "id");

    const card = <SideCardDate date={date} now={new Date(NOW)} isLate={false} language="id" />;

    expectDayInWib(textInZone(zone, card));
  });

  it.each(ZONES)("is the day in WIB on the signed-out side card in %s", (zone) => {
    const competition = openCompetition as unknown as Parameters<typeof signedOutSideDateOf>[0];
    const teaser = { categories: [dayOnlyCabang] } as unknown as Parameters<
      typeof signedOutSideDateOf
    >[1];
    const date = signedOutSideDateOf(competition, teaser, new Date(NOW), "id");

    const card = <SideCardDate date={date} now={new Date(NOW)} isLate={false} language="id" />;

    expectDayInWib(textInZone(zone, card));
  });

  it.each(ZONES)("is the day in WIB in the cabang tabs in %s", (zone) => {
    const dates = (
      <>
        <DateOrNotStated at={DAY_END} hasTime={false} language="id" />
        <DateOrNotStated at={DAY_END} hasTime={null} language="id" />
      </>
    );

    expectDayInWib(textInZone(zone, dates));
  });

  it("keeps the zone of the reader for a date with a clock time", () => {
    const dates = <DateOrNotStated at={DAY_END} hasTime language="id" />;

    expect(textInZone("Asia/Jayapura", dates)).toMatch(DAY_AFTER);
  });

  it.each(ZONES)("is the day in WIB in the saved list in %s", (zone) => {
    const item = {
      slug: "lomba-uji",
      title: "Lomba Uji",
      institutionSlug: "lombakita",
      institutionName: "Himpunan Uji",
      registrationEndAt: DAY_END,
      registrationEndHasTime: false,
      isFinished: false,
      savedStatus: "available",
    } as unknown as Parameters<typeof SavedCard>[0]["item"];

    const card = <SavedCard item={item} logoUrl={null} now={new Date(NOW)} language="id" />;

    expectDayInWib(textInZone(zone, card));
  });

  it.each(ZONES)("is the day in WIB on a listing card in %s", (zone) => {
    const competition = {
      ...openCompetition,
      id: "competition-1",
      slug: "lomba-uji",
      title: "Lomba Uji",
      institutionSlug: "lombakita",
      institutionName: "Himpunan Uji",
      institutionLogoUrl: null,
      primaryTopic: null,
      mode: "individual",
      location: "online",
      hasPublishedResult: false,
      channel: "staff_repost",
      categoryCount: 1,
      coverImageUrl: null,
      feeAmount: null,
      feeCurrency: null,
      repostLowestPriceToday: null,
      repostEveryCabangStatesPrice: false,
      repostStatedPricesAllEqual: false,
      registrationEndHasTime: false,
    } as unknown as Parameters<typeof CompetitionCard>[0]["competition"];

    expectDayInWib(textInZone(zone, <CompetitionCard competition={competition} />));
  });
});

describe("the timeline of a repost read as a competition", () => {
  const wibStart = (day: string): Date => new Date(`${day}T00:00:00+07:00`);
  const round = (title: string, firstDay: string, lastDay: string | null) => ({
    title,
    startsAt: wibStart(firstDay),
    endsAt: lastDay === null ? null : wibStart(lastDay),
    platformLabel: null,
    description: null,
  });
  const detailOf = (channel: "repost" | "hosted") =>
    ({
      channel,
      cabang: [],
      registrationStartAt: null,
      registrationEndAt: new Date(CLOSE),
      eventStartAt: null,
      eventEndAt: null,
      resultAnnouncementAt: null,
      cancelledAt: null,
      phase: "registration_open",
      rounds: [
        round("Final", "2027-10-05", "2027-10-06"),
        round("Technical meeting", "2027-09-10", null),
      ],
    }) as unknown as Parameters<typeof detailLinimasaNodes>[0];

  it("holds one node per stage, standing among the other dates as on the public page", () => {
    const nodes = detailLinimasaNodes(detailOf("repost"), new Date(NOW), "id");

    expect(nodes.map(({ label, at, endsAt }) => [label, at, endsAt])).toEqual([
      ["Technical meeting", "2027-09-10T16:59:00.000Z", null],
      ["Batas pendaftaran", CLOSE, null],
      ["Final", "2027-10-04T17:00:00.000Z", "2027-10-06T16:59:00.000Z"],
    ]);
    expect(nodes.map(({ key }) => key)).toEqual(["stage-0", "registration-close", "stage-1"]);
  });

  it("keeps the rounds of a hosted competition as they are stored", () => {
    const nodes = detailLinimasaNodes(detailOf("hosted"), new Date(NOW), "id");

    expect(nodes.map(({ key }) => key)).toEqual(["round-1", "registration-close", "round-0"]);
  });
});

describe("the timeline in English", () => {
  it("names its heading, the close, its time and a September date in English", () => {
    const { container } = renderTimeline("en");

    expect(screen.getByRole("heading").textContent).toBe("Timeline");
    expect(textOf(container, ".detail-linimasa-label")).toBe("Registration deadline");
    expect(textOf(container, ".detail-linimasa-meta")).toBe("at 23:59");
    expect(textOf(container, ".detail-linimasa-date")).toBe("22 Sep 2027");
    expect(textOf(container, ".detail-linimasa-date")).toBe(formatWib(CLOSE, "shortDate", "en"));
  });

  it("keeps the heading and the word before a time on an Indonesian page", () => {
    const { container } = renderTimeline("id");

    expect(screen.getByRole("heading").textContent).toBe("Linimasa");
    expect(textOf(container, ".detail-linimasa-meta")).toBe("pukul 23.59");
  });
});
