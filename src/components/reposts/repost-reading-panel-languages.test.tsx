// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostCabangValues,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import { RepostReadingPanel } from "@/components/reposts/repost-reading-panel";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import {
  notFilledInOf,
  readingLeftOutOf,
  type NotFilledIn,
  type StageWithYearToCheck,
} from "@/server/reposts/repost-reading-left-out";
import { buildProposal } from "@/server/reposts/repost-reading-proposal";
import type { PricesOver } from "@/server/reposts/repost-reading-warnings";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";

// The entries the panel writes are made by server code, which this test calls for them.
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: () => {} }));

afterEach(cleanup);

const plain = (text: string): string => text.replace(/\s+/g, " ");

const cabangOf = (values: Partial<RepostCabangValues>): RepostCabangValues => ({
  ...emptyRepostCabang(),
  ...values,
});

const essayCabang = cabangOf({
  title: "Cabang Esai",
  registrationEndDate: "2027-08-15",
  registrationEndTime: "23:59",
  submissionDate: "2027-12-05",
  submissionTime: "12:00",
  mode: "team",
  feeState: "stated",
  feeWaves: [
    { amount: "50000", endsOn: "2027-08-10", untilClose: false },
    { amount: "75000", endsOn: "", untilClose: true },
  ],
  registrationUrl: "https://contoh.id/daftar",
  registrationStartDate: "2027-08-01",
  eventStartDate: "2027-12-10",
  eventEndDate: "2027-12-12",
  resultAnnouncementDate: "2027-12-20",
  location: "offline",
  locationCity: "Bandung",
  prizes: [{ title: "Juara 1", description: "Rp 1.000.000 dan trofi" }],
});

const posterCabang = cabangOf({
  title: "Cabang Poster",
  registrationEndDate: "2027-10-05",
  feeState: "free",
});

const fullProposed: Partial<RepostFormValues> = {
  title: "Lomba Contoh Nasional",
  organizerWebsiteUrl: "https://contoh.id/tentang",
  originalPostUrl: "bukan tautan",
  sourcePlatform: "other",
  sourceTakenOn: "2027-08-01",
  contacts: [{ name: "Rina Pratama", phone: "081234567890", roleLabel: "Ketua" }],
  categories: [essayCabang, posterCabang],
};

const currentValuesOf = (values: Partial<RepostFormValues> = {}): RepostFormValues => ({
  ...EMPTY_REPOST_FORM_VALUES,
  categories: [emptyRepostCabang()],
  ...values,
});

type PanelParts = {
  proposed?: Partial<RepostFormValues>;
  current?: RepostFormValues;
  leftOutImagePositions?: number[];
  unreadGuidebooks?: { position: number; title: string }[];
  websiteSkipReason?: WebsiteSkipReason | null;
  checks?: ReadingCheck[];
  notFilledIn?: NotFilledIn[];
  stagesWithYearToCheck?: StageWithYearToCheck[];
  pricesOver?: PricesOver[];
  ranksNotInPrizes?: string[];
  imageCutOff?: boolean;
};

const renderEnglishPanel = (parts: PanelParts = {}) => {
  const onUse = vi.fn();
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <RepostReadingPanel
          proposed={parts.proposed ?? fullProposed}
          currentValues={parts.current ?? currentValuesOf()}
          leftOutImagePositions={parts.leftOutImagePositions ?? []}
          unreadGuidebooks={parts.unreadGuidebooks ?? []}
          websiteSkipReason={parts.websiteSkipReason ?? null}
          checks={parts.checks ?? []}
          notFilledIn={parts.notFilledIn ?? []}
          stagesWithYearToCheck={parts.stagesWithYearToCheck ?? []}
          pricesOver={parts.pricesOver ?? []}
          ranksNotInPrizes={parts.ranksNotInPrizes ?? []}
          imageCutOff={parts.imageCutOff ?? false}
          sourcePostNeeded={false}
          onUse={onUse}
          onDismiss={() => {}}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  return { onUse };
};

// Each row of the panel as its parts in the order drawn: the name, the notes, the badge, the lines.
const rowsShown = () =>
  Array.from(document.querySelectorAll(".repost-reading-row"), (row) =>
    Array.from(row.querySelectorAll("label > span, p, span.status-badge, li"), (part) =>
      plain(part.textContent ?? ""),
    ),
  );

const linesBelowRows = () =>
  Array.from(document.querySelectorAll(".repost-reading > p.form-help"), (line) =>
    plain(line.textContent ?? ""),
  );

describe("the panel of a repost reading on an English page", () => {
  it("draws every kind of row in English", () => {
    renderEnglishPanel({ current: currentValuesOf({ title: "Lomba Lama" }) });

    expect(screen.getByRole("heading", { name: "What was read from the post" })).toBeTruthy();
    expect(rowsShown()).toEqual([
      ["Title", "Replaces the current entry", "Lomba Contoh Nasional"],
      ["Organizer website", "Needs a check", "Domain contoh.id", "https://contoh.id/tentang"],
      ["Source post link", "Needs a check", "bukan tautan"],
      ["Platform", "Other"],
      ["Date the post was taken", "1 August 2027"],
      ["Contacts (1)", "Needs a check", "Rina Pratama · Ketua · 081234567890"],
      [
        "Competition branches (2)",
        "Needs a check",
        "Cabang Esai · Closes 15 August 2027 at 23:59 · Fee Rp 50,000 until 10 August 2027, Rp 75,000 until registration closes",
        "Submission deadline 5 December 2027 at 12:00 · Team",
        "Registration opens 1 August 2027 · Event start 10 December 2027 · Event end 12 December 2027 · Results announcement 20 December 2027",
        "Offline · Bandung",
        "Registration link (domain contoh.id): https://contoh.id/daftar",
        "Prize: Juara 1 · Rp 1.000.000 dan trofi",
        "Cabang Poster · Closes 5 October 2027 · Free",
      ],
    ]);
  });

  it("names the one branch of a reading as the competition details", () => {
    renderEnglishPanel({ proposed: { categories: [posterCabang] } });

    expect(rowsShown()).toEqual([
      ["Competition details", "Cabang Poster · Closes 5 October 2027 · Free"],
    ]);
  });

  it("says its help, its closing lines and its buttons in English", () => {
    renderEnglishPanel({ leftOutImagePositions: [2], imageCutOff: true });

    expect(linesBelowRows()).toEqual([
      "Fields that are already filled in are not selected. Select one to replace it with the reading result.",
      "Image 3 was not read because it is too large.",
      "The image looks cut off. Check whether part of the poster is in another upload.",
    ]);
    expect(screen.getByRole("button", { name: "Use" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });

  it("says in English what could not be filled in", () => {
    renderEnglishPanel({
      notFilledIn: [
        {
          field: "stageEnd",
          name: "Babak Final",
          firstDay: null,
          lastDay: null,
          cabang: "",
          cabangTitle: null,
        },
      ],
    });

    expect(screen.getByText("Could not be filled in automatically")).toBeTruthy();
    expect(screen.getByText(/: Babak Final$/)).toBeTruthy();
    expect(
      screen.getByText(
        "Read in the source, but it cannot be saved. Check it and fill it in yourself.",
      ),
    ).toBeTruthy();
  });

  it("says in English which stage has a year to check", () => {
    renderEnglishPanel({
      proposed: { stages: [{ key: "row", title: "Final", startDate: "2028-01-20", endDate: "" }] },
      stagesWithYearToCheck: [{ title: "Final", startDate: "2028-01-20" }],
    });

    expect(rowsShown()[0]).toEqual([
      "Other dates",
      "Needs a check",
      "Final · 20 January 2028 · The year is not printed, please check",
    ]);
  });

  it("names the unread guidebooks in English, a blank title as its branch number", () => {
    renderEnglishPanel({
      proposed: {},
      unreadGuidebooks: [
        { position: 0, title: "" },
        { position: 1, title: "Essay" },
      ],
    });

    expect(linesBelowRows()).toEqual([
      "Competition documents that could not be read: Branch 1 and Essay. Fill in their details yourself.",
    ]);
  });

  it("says that one field has to be checked before the values can be used", () => {
    renderEnglishPanel({ proposed: { title: "Lomba Contoh Nasional" } });

    fireEvent.click(screen.getByRole("checkbox", { name: "Title" }));

    expect(screen.getByText("Select at least one field to use it.")).toBeTruthy();
  });

  it.each<[WebsiteSkipReason, string]>([
    ["website_unreachable", "Could not read the website: the page cannot be opened."],
    ["website_not_html", "Could not read the website: this link is not a web page."],
    ["website_too_large", "Could not read the website: the page is too large."],
    ["website_no_text", "Could not read the website: the page contains no text."],
  ])("says why the website was not read for %s", (websiteSkipReason, sentence) => {
    renderEnglishPanel({ proposed: {}, websiteSkipReason });

    expect(linesBelowRows()).toEqual([sentence]);
  });

  it("draws the checks in English and hands their notes on in English", () => {
    const checks: ReadingCheck[] = [
      {
        field: "fee",
        cabangIndex: 0,
        cabangLabel: "Cabang Esai",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "50000 per orang" },
          { source: "caption", value: "45000" },
        ],
        suggestion: null,
      },
      {
        field: "awarding_date",
        cabangIndex: null,
        cabangLabel: null,
        reason: "awarding_out_of_order",
        candidates: [{ source: null, value: "2027-05-07" }],
        suggestion: null,
      },
    ];
    const { onUse } = renderEnglishPanel({ proposed: { categories: [essayCabang] }, checks });

    expect(rowsShown().slice(0, 2)).toEqual([
      [
        "Registration fee · Cabang Esai",
        "Needs a check",
        "Poster: Rp 50,000 per person",
        "Caption: Rp 45,000",
      ],
      [
        "Award ceremony",
        "Needs a check",
        "Read as 7 May 2027, before the results announcement, another date or the close of registration.",
      ],
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Use" }));

    expect(onUse.mock.calls[0]?.[1]).toEqual({
      [essayCabang.key]: { fee: "Needs a check: the sources differ" },
    });
  });
});

describe("the row of what could not be filled in, from a reading", () => {
  const TODAY = { year: 2026, month: 12 };
  const NOT_PRINTED = { day: 0, month: 0, year: 0 };
  const JAN_30 = { day: 30, month: 1, year: 2027 };

  const price = (name: string, amount: number, until = NOT_PRINTED) => ({
    name,
    amount_idr: amount,
    until,
  });

  const notFilledInOfReading = (cabang: Record<string, unknown>, stages: string[] = []) => {
    const answer = {
      competition_name: "Lomba Contoh Nasional",
      cabang: [
        {
          competition_title: "Lomba Esai",
          location_type: "offline",
          registration_close: JAN_30,
          fee_state: "free",
          fee_waves: [],
          ...cabang,
        },
      ],
      stages,
    };
    const categories = buildProposal(answer, TODAY).categories ?? [];
    return notFilledInOf(readingLeftOutOf(answer, TODAY), categories);
  };

  const paid = (waves: unknown[]) => ({
    fee_state: "stated",
    fee_basis: "per_person",
    fee_waves: waves,
  });

  const linesIn = (language: AppLanguage, notFilledIn: NotFilledIn[]) => {
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <RepostReadingPanel
            proposed={{}}
            currentValues={currentValuesOf()}
            leftOutImagePositions={[]}
            unreadGuidebooks={[]}
            websiteSkipReason={null}
            checks={[]}
            notFilledIn={notFilledIn}
            stagesWithYearToCheck={[]}
            pricesOver={[]}
            ranksNotInPrizes={[]}
            imageCutOff={false}
            sourcePostNeeded={false}
            onUse={() => {}}
            onDismiss={() => {}}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    const lines = screen.queryAllByRole("listitem").map((line) => plain(line.textContent ?? ""));
    cleanup();
    return lines;
  };

  const elevenPrices = [
    ...Array.from({ length: 10 }, (_, at) => price(`Paket ${at + 1}`, 50_000)),
    price("Umum", 90_000, JAN_30),
  ];
  const longName = `Umum ${"x".repeat(80)}`;

  it.each([
    [
      "a price that was left out",
      paid(elevenPrices),
      [],
      ["Gelombang biaya: Umum Rp 90.000 sampai 30 Januari 2027"],
      ["Fee periods: Umum Rp 90,000 until 30 January 2027"],
    ],
    [
      "a price name that was cut",
      paid([price(longName, 90_000, JAN_30)]),
      [],
      [`Nama harga: ${longName} Rp 90.000 sampai 30 Januari 2027`],
      [`Price name: ${longName} Rp 90,000 until 30 January 2027`],
    ],
    [
      "a last day of a price after the close",
      paid([price("Umum", 90_000, { day: 10, month: 2, year: 2027 })]),
      [],
      ["Sampai tanggal: Umum Rp 90.000 sampai 10 Februari 2027"],
      ["Until date: Umum Rp 90,000 until 10 February 2027"],
    ],
    [
      "a last day of a price that is no real one",
      paid([price("Umum", 90_000, { day: 31, month: 11, year: 0 })]),
      [],
      ["Sampai tanggal: Umum Rp 90.000 sampai 31/11"],
      ["Until date: Umum Rp 90,000 until 31/11"],
    ],
    [
      "two prices with a month alone",
      paid([
        price("Umum", 90_000, { day: 0, month: 3, year: 0 }),
        price("Pelajar", 50_000, { day: 0, month: 8, year: 0 }),
      ]),
      [],
      [
        "Sampai tanggal: Umum Rp 90.000 sampai Maret",
        "Sampai tanggal: Pelajar Rp 50.000 sampai Agustus",
      ],
      ["Until date: Umum Rp 90,000 until March", "Until date: Pelajar Rp 50,000 until August"],
    ],
    [
      "a month alone with its year",
      paid([price("Umum", 90_000, { day: 0, month: 3, year: 2027 })]),
      [],
      ["Sampai tanggal: Umum Rp 90.000 sampai Maret 2027"],
      ["Until date: Umum Rp 90,000 until March 2027"],
    ],
    [
      "a day alone",
      paid([price("Umum", 90_000, { day: 3, month: 0, year: 0 })]),
      [],
      ["Sampai tanggal: Umum Rp 90.000 sampai tanggal 3"],
      ["Until date: Umum Rp 90,000 until day 3"],
    ],
    [
      "a price without a name with a month alone",
      paid([price("", 90_000, { day: 0, month: 3, year: 0 })]),
      [],
      ["Sampai tanggal: Rp 90.000 sampai Maret"],
      ["Until date: Rp 90,000 until March"],
    ],
    [
      "a whole price list",
      paid([price("", 50_000), price("", 90_000)]),
      [],
      ["Gelombang biaya: Rp 50.000, Rp 90.000 per orang"],
      ["Fee periods: Rp 50,000, Rp 90,000 per person"],
    ],
    [
      "a place",
      { city: "Aula Barat, 0812 3456 7890" },
      [],
      ["Tempat: Aula Barat, 0812 3456 7890"],
      ["Venue: Aula Barat, 0812 3456 7890"],
    ],
    [
      "a stage without a day",
      {},
      ["Final |  |  | Esai"],
      ["Jadwal lain: Final · Esai"],
      ["Other dates: Final · Esai"],
    ],
    [
      "a stage with a last day that is no real one",
      {},
      ["Final | 2027-02-10 | 2027-02-30 | "],
      ["Tanggal selesai: Final · Tanggal mulai 10 Februari 2027 · Tanggal selesai 2027-02-30"],
      ["End date: Final · Start date 10 February 2027 · End date 2027-02-30"],
    ],
  ])("writes %s in the words of the page", (_, cabang, stages, indonesian, english) => {
    const notFilledIn = notFilledInOfReading(cabang, stages);

    expect(linesIn("id", notFilledIn)).toEqual(indonesian);
    expect(linesIn("en", notFilledIn)).toEqual(english);
  });
});

describe("the warnings of the reading panel in both languages", () => {
  // Each row of the panel as its field label and its lines.
  const warningRowsIn = (
    language: AppLanguage,
    pricesOver: PricesOver[],
    ranksNotInPrizes: string[],
  ) => {
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <RepostReadingPanel
            proposed={{}}
            currentValues={currentValuesOf()}
            leftOutImagePositions={[]}
            unreadGuidebooks={[]}
            websiteSkipReason={null}
            checks={[]}
            notFilledIn={[]}
            stagesWithYearToCheck={[]}
            pricesOver={pricesOver}
            ranksNotInPrizes={ranksNotInPrizes}
            imageCutOff={false}
            sourcePostNeeded={false}
            onUse={() => {}}
            onDismiss={() => {}}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    const rows = Array.from(document.querySelectorAll(".repost-reading-row"), (row) =>
      Array.from(row.querySelectorAll("p.repost-reading-note, li"), (part) =>
        plain(part.textContent ?? ""),
      ),
    );
    cleanup();
    return rows;
  };

  const twoCabang = [
    { cabangTitle: "Esai", lastDay: "2027-01-01" },
    { cabangTitle: "Poster", lastDay: "2027-01-02" },
  ];

  it("writes an ended price list and a missing rank in the words of the page", () => {
    const pricesOver = [{ cabangTitle: null, lastDay: "2027-01-01" }];

    expect(warningRowsIn("id", pricesOver, ["Harapan 1"])).toEqual([
      [
        "Gelombang biaya",
        "Semua harga sudah lewat (terakhir sampai 1 Januari 2027), tetapi pendaftaran masih " +
          "dibuka. Cek harga yang berlaku sekarang.",
      ],
      ["Hadiah", "Ada di keterangan, tetapi tidak ada di hadiah: Harapan 1"],
    ]);
    expect(warningRowsIn("en", pricesOver, ["Harapan 1"])).toEqual([
      [
        "Fee periods",
        "Every price has ended (the last on 1 January 2027), but registration is still open. " +
          "Check the current price.",
      ],
      ["Prizes", "In the caption, but not in the prizes: Harapan 1"],
    ]);
  });

  it("puts the cabang title in front of each ended price list", () => {
    expect(warningRowsIn("en", twoCabang, [])).toEqual([
      [
        "Fee periods",
        "Esai · Every price has ended (the last on 1 January 2027), but registration is still " +
          "open. Check the current price.",
        "Poster · Every price has ended (the last on 2 January 2027), but registration is " +
          "still open. Check the current price.",
      ],
    ]);
    expect(warningRowsIn("id", twoCabang, [])).toEqual([
      [
        "Gelombang biaya",
        "Esai · Semua harga sudah lewat (terakhir sampai 1 Januari 2027), tetapi pendaftaran " +
          "masih dibuka. Cek harga yang berlaku sekarang.",
        "Poster · Semua harga sudah lewat (terakhir sampai 2 Januari 2027), tetapi " +
          "pendaftaran masih dibuka. Cek harga yang berlaku sekarang.",
      ],
    ]);
  });

  it("shows no row for empty lists", () => {
    expect(warningRowsIn("id", [], [])).toEqual([]);
    expect(warningRowsIn("en", [], [])).toEqual([]);
  });
});
