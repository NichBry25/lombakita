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
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type { NotFilledIn } from "@/server/reposts/repost-reading-left-out";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";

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
      notFilledIn: [{ field: "stageEnd", value: "Babak Final", cabangTitle: null }],
    });

    expect(screen.getByText("Could not be filled in automatically")).toBeTruthy();
    expect(screen.getByText(/: Babak Final$/)).toBeTruthy();
    expect(
      screen.getByText(
        "Read in the source, but it cannot be saved. Check it and fill it in yourself.",
      ),
    ).toBeTruthy();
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
