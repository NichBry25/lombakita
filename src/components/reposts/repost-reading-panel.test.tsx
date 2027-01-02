// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { feeOf, RepostReadingPanel } from "@/components/reposts/repost-reading-panel";
import { formatRupiah } from "@/lib/finance/payment-display";
import { EMPTY_CHECK_NOTES, longDateOf } from "@/components/reposts/repost-reading-check-rows";
import { proposalToFormValues } from "@/components/reposts/repost-reading-fill";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostFormValues,
  type RepostGuidebookFileValues,
  type RepostGuidebookValues,
} from "@/components/reposts/repost-form-values";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import type { RepostInput } from "@/server/reposts/repost-fields";
import type { NotFilledIn, StageWithYearToCheck } from "@/server/reposts/repost-reading-left-out";
import type { PricesOver } from "@/server/reposts/repost-reading-warnings";
import {
  applyRepostReadingChecks,
  type ReadingCheck,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import { buildProposal, calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";

afterEach(cleanup);

const currentValuesOf = (values: Partial<RepostFormValues> = {}): RepostFormValues => ({
  ...EMPTY_REPOST_FORM_VALUES,
  categories: [emptyRepostCabang()],
  ...values,
});

const renderPanel = ({
  proposal,
  current = currentValuesOf(),
  leftOutImagePositions = [],
  websiteSkipReason = null,
  checks = [],
  imageCutOff = false,
  guidebookFiles = [],
  notFilledIn = [],
  stagesWithYearToCheck = [],
  pricesOver = [],
  ranksNotInPrizes = [],
}: {
  notFilledIn?: NotFilledIn[];
  stagesWithYearToCheck?: StageWithYearToCheck[];
  pricesOver?: PricesOver[];
  ranksNotInPrizes?: string[];
  proposal: RepostInput;
  current?: RepostFormValues;
  leftOutImagePositions?: number[];
  websiteSkipReason?: WebsiteSkipReason | null;
  checks?: ReadingCheck[];
  imageCutOff?: boolean;
  guidebookFiles?: RepostGuidebookFileValues[];
}) => {
  const onUse = vi.fn();
  const onDismiss = vi.fn();
  render(
    <RepostReadingPanel
      proposed={proposalToFormValues(proposal, { guidebookFiles })}
      currentValues={current}
      leftOutImagePositions={leftOutImagePositions}
      unreadGuidebooks={[]}
      websiteSkipReason={websiteSkipReason}
      checks={checks}
      notFilledIn={notFilledIn}
      stagesWithYearToCheck={stagesWithYearToCheck}
      pricesOver={pricesOver}
      ranksNotInPrizes={ranksNotInPrizes}
      imageCutOff={imageCutOff}
      sourcePostNeeded={false}
      onUse={onUse}
      onDismiss={onDismiss}
    />,
  );
  return { onUse, onDismiss };
};

const DATE_NOT_PRINTED = { day: 0, month: 0, year: 0 };
const EVENT_NAME = "Lomba Contoh Nasional";

const stockCabang = {
  competition_title: "Cabang Contoh",
  registration_link: "",
  guidebook_link: "",
  contacts: [],
  location_type: "online",
  city: "",
  registration_open: DATE_NOT_PRINTED,
  registration_close: DATE_NOT_PRINTED,
  registration_close_time: "",
  event_start: DATE_NOT_PRINTED,
  event_end: DATE_NOT_PRINTED,
  result_date: DATE_NOT_PRINTED,
  audience: [],
  mode: "",
  team_min: null,
  team_max: null,
  fee_state: "",
  fee_waves: [],
  fee_basis: "",
  prize_total_idr: null,
  prize_first_idr: null,
  topics: [],
  description: "",
};

// A model answer with the stock lomba and the given cabang laid over the stock cabang.
const answerOf = (
  cabang: Array<Record<string, unknown>>,
  readingChecks: string[] = [],
  lomba: Record<string, unknown> = {},
) => ({
  competition_name: EVENT_NAME,
  organizer_name: "",
  source_account: "",
  organizer_website: "",
  ...lomba,
  cabang: cabang.map((overrides) => ({ ...stockCabang, ...overrides })),
  reading_checks: readingChecks,
});

// What the server hands the panel for a recorded answer: its proposal, its checks and the cut-off flag.
const readingOf = (answer: unknown, sentSources: ReadingSource[]) => {
  const today = calendarMonthInWib(new Date());
  const built = buildProposal(answer, today);
  const checked = applyRepostReadingChecks(answer, built, sentSources, today);
  return { proposal: checked.proposal, checks: checked.checks, imageCutOff: checked.imageCutOff };
};

const renderPanelForAnswer = (answer: unknown, sentSources: ReadingSource[]) =>
  renderPanel(readingOf(answer, sentSources));

const FEE_DIFFERS_ANSWER = () =>
  answerOf(
    [
      {
        competition_title: "Cabang Poster",
        fee_state: "stated",
        fee_basis: "per_person",
        fee_waves: [{ amount_idr: 50000, until: DATE_NOT_PRINTED }],
      },
    ],
    ["differ | fee | Cabang Poster | poster: 50000 ; document: 45000"],
  );
const FEE_DIFFERS_SOURCES: ReadingSource[] = ["poster", "caption", "document"];
const SOURCES_DIFFER_NOTE = "Perlu dicek: sumber berbeda";

const rowCheckbox = (name: string | RegExp) => screen.getByRole("checkbox", { name });

const proposalOfOneCabang = (): RepostInput => ({
  categories: [
    {
      title: "Esai",
      registrationEnd: null,
      submissionDeadline: null,
      audience: [],
      mode: null,
      minTeamSize: null,
      maxTeamSize: null,
      feeState: null,
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: [],
      description: null,
      audienceNotStated: false,
      topicsNotStated: false,
    },
  ],
});

describe("a price line of the comparison", () => {
  const feeWith = (feeWaves: ReturnType<typeof emptyRepostCabang>["feeWaves"]): string | null =>
    feeOf({ ...emptyRepostCabang(), feeState: "stated", feeWaves }, "id");

  it("starts with the name of the price", () => {
    const early = { name: "Pelajar", amount: "50000", endsOn: "2027-08-01", untilClose: false };

    expect(feeWith([early])).toContain(`Pelajar ${formatRupiah(50000, "IDR", "id")}`);
  });

  it("holds until the registration closes by where the price stands, not by the stored flag", () => {
    const price = { name: "", endsOn: "", untilClose: false };
    const named = { name: "Umum", amount: "90000", endsOn: "", untilClose: true };

    const line = feeWith([{ ...price, amount: "75000" }, named]);

    const heldUntilClose = `${formatRupiah(75000, "IDR", "id")} sampai pendaftaran ditutup`;
    expect(line).toContain(heldUntilClose);
    expect(line).not.toContain(`${formatRupiah(90000, "IDR", "id")} sampai`);
  });
});

describe("the website line of the reading panel", () => {
  it("says why the page was not read, in the words of its reason", () => {
    renderPanel({
      proposal: { title: "Lomba Esai Nasional" },
      websiteSkipReason: "website_not_html",
    });

    expect(screen.getByText("Situs tidak terbaca: tautan ini bukan halaman web.")).toBeTruthy();
  });

  it("says nothing about the website when it was read or none was given", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    expect(screen.queryByText(/Situs tidak terbaca/)).toBeNull();
  });
});

describe("the reading panel", () => {
  it("opens as a region named Hasil baca postingan and puts focus on its heading", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    const region = screen.getByRole("region", { name: "Hasil baca postingan" });
    const heading = screen.getByRole("heading", { name: "Hasil baca postingan" });

    expect(region).toBeTruthy();
    expect(document.activeElement).toBe(heading);
  });

  it("starts a row checked when its form field is empty and shows the value", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText("Lomba Esai Nasional")).toBeTruthy();
    expect(screen.queryByText("Mengganti isian sekarang")).toBeNull();
  });

  it("starts a row unchecked and says it replaces when its form field already holds a value", () => {
    renderPanel({
      proposal: { title: "Lomba Esai Nasional", organizerDisplayName: "Himpunan Mahasiswa" },
      current: currentValuesOf({ title: "Judul yang sudah diketik" }),
    });

    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(false);
    expect((rowCheckbox("Nama penyelenggara") as HTMLInputElement).checked).toBe(true);
    expect(screen.getAllByText("Mengganti isian sekarang")).toHaveLength(1);
  });

  it("treats the blank first cabang as empty and a cabang with a typed value as holding input", () => {
    const proposal: RepostInput = {
      categories: [
        {
          title: "Esai",
          registrationEnd: null,
          submissionDeadline: null,
          audience: [],
          mode: null,
          minTeamSize: null,
          maxTeamSize: null,
          feeState: null,
          feeBasis: null,
          feeWaves: [],
          prizeTotalAmount: null,
          prizeFirstAmount: null,
          topics: [],
          description: null,
          audienceNotStated: false,
          topicsNotStated: false,
        },
      ],
    };
    const typedCabang = { ...emptyRepostCabang("Judul"), titleEdited: true };

    renderPanel({ proposal });
    expect((rowCheckbox("Detail lomba") as HTMLInputElement).checked).toBe(true);
    cleanup();

    renderPanel({ proposal, current: currentValuesOf({ categories: [typedCabang] }) });
    expect((rowCheckbox("Detail lomba") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Mengganti isian sekarang")).toBeTruthy();
  });

  it("counts a ticked Tidak disebut as input and an unticked one as none", () => {
    const proposal = proposalOfOneCabang();

    renderPanel({ proposal, current: currentValuesOf({ categories: [emptyRepostCabang()] }) });
    expect((rowCheckbox("Detail lomba") as HTMLInputElement).checked).toBe(true);
    cleanup();

    const withTickedChip = { ...emptyRepostCabang(), audienceNotStated: true };
    renderPanel({ proposal, current: currentValuesOf({ categories: [withTickedChip] }) });
    expect((rowCheckbox("Detail lomba") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Mengganti isian sekarang")).toBeTruthy();
  });

  it("a Pakai gives the proposed cabang no flag the current cabang holds", () => {
    const holdingFlag = {
      ...emptyRepostCabang("Judul"),
      titleEdited: true,
      audienceNotStated: true,
    };
    const { onUse } = renderPanel({
      proposal: proposalOfOneCabang(),
      current: currentValuesOf({ categories: [holdingFlag] }),
    });

    fireEvent.click(rowCheckbox("Detail lomba"));
    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

    const picked = onUse.mock.calls[0]?.[0] as Partial<RepostFormValues>;
    const [pickedCabang] = picked.categories ?? [];
    expect(pickedCabang?.audienceNotStated).toBe(false);
  });

  it("labels the categories row Detail lomba for one proposed cabang and counts several", () => {
    const cabang: NonNullable<RepostInput["categories"]>[number] = {
      title: "Esai",
      registrationEnd: null,
      submissionDeadline: null,
      audience: [],
      mode: null,
      minTeamSize: null,
      maxTeamSize: null,
      feeState: null,
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: [],
      description: null,
      audienceNotStated: false,
      topicsNotStated: false,
    };

    renderPanel({ proposal: { categories: [cabang] } });
    expect(rowCheckbox("Detail lomba")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /^Cabang lomba/ })).toBeNull();
    cleanup();

    renderPanel({ proposal: { categories: [cabang, { ...cabang, title: "Poster" }] } });
    expect(rowCheckbox("Cabang lomba (2)")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Detail lomba" })).toBeNull();
  });

  it("applies only the checked rows when Pakai is pressed", () => {
    const { onUse, onDismiss } = renderPanel({
      proposal: { title: "Lomba Esai Nasional", organizerDisplayName: "Himpunan Mahasiswa" },
    });
    fireEvent.click(rowCheckbox("Nama penyelenggara"));

    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

    expect(onUse).toHaveBeenCalledTimes(1);
    expect(onUse).toHaveBeenCalledWith({ title: "Lomba Esai Nasional" }, EMPTY_CHECK_NOTES);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("shows a proposed results date of a cabang as a long date, and Pakai hands it over", () => {
    const [cabang] = proposalOfOneCabang().categories ?? [];
    const { onUse } = renderPanel({
      proposal: { categories: [{ ...cabang!, resultAnnouncementDate: "2027-02-06" }] },
    });

    expect(screen.getByText(`Pengumuman hasil ${longDateOf("2027-02-06", "id")}`)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

    const picked = onUse.mock.calls[0]?.[0] as Partial<RepostFormValues>;
    expect(picked.categories?.[0]?.resultAnnouncementDate).toBe("2027-02-06");
  });

  it("applies a row left unchecked at the start once it is checked", () => {
    const { onUse } = renderPanel({
      proposal: { title: "Lomba Esai Nasional" },
      current: currentValuesOf({ title: "Judul yang sudah diketik" }),
    });
    fireEvent.click(rowCheckbox("Judul"));

    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

    expect(onUse).toHaveBeenCalledWith({ title: "Lomba Esai Nasional" }, EMPTY_CHECK_NOTES);
  });

  it("closes without applying anything when Abaikan is pressed", () => {
    const { onUse, onDismiss } = renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    fireEvent.click(screen.getByRole("button", { name: "Abaikan" }));

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onUse).not.toHaveBeenCalled();
  });

  it("disables Pakai and says why while no row is checked", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    fireEvent.click(rowCheckbox("Judul"));

    const useButton = screen.getByRole("button", { name: "Pakai" }) as HTMLButtonElement;
    expect(useButton.disabled).toBe(true);
    expect(screen.getByText("Centang setidaknya satu isian untuk memakainya.")).toBeTruthy();
  });

  it("marks a link row Perlu dicek and shows the link's domain", () => {
    const [cabang] = proposalOfOneCabang().categories ?? [];
    renderPanel({
      proposal: {
        categories: [{ ...cabang!, registrationUrl: "https://daftar.example.org/esai?ref=ig" }],
      },
    });

    expect(screen.getByText("Perlu dicek")).toBeTruthy();
    expect(
      screen.getByText(
        "Tautan pendaftaran (domain daftar.example.org): https://daftar.example.org/esai?ref=ig",
      ),
    ).toBeTruthy();
  });

  it("marks the contacts row Perlu dicek and shows each contact on a line", () => {
    renderPanel({
      proposal: {
        contacts: [
          { name: "Rani", phone: "6281234567890", roleLabel: "Panitia" },
          { name: "Dimas", phone: null, roleLabel: null },
        ],
      },
    });

    expect(screen.getByText("Perlu dicek")).toBeTruthy();
    expect(rowCheckbox("Kontak (2)")).toBeTruthy();
    expect(screen.getByText("Rani · Panitia · 6281234567890")).toBeTruthy();
    expect(screen.getByText("Dimas")).toBeTruthy();
  });

  it("gives a row with neither a link nor a contact no Perlu dicek mark", () => {
    renderPanel({
      proposal: { title: "Lomba Esai Nasional", organizerDisplayName: "Himpunan Mahasiswa" },
    });

    expect(screen.queryByText("Perlu dicek")).toBeNull();
  });

  it("shows a cabang with its close time and its fee waves", () => {
    renderPanel({
      proposal: {
        categories: [
          {
            title: "Esai tim",
            registrationEnd: { date: "2027-01-10", time: "23:59" },
            submissionDeadline: null,
            audience: [],
            mode: null,
            minTeamSize: null,
            maxTeamSize: null,
            feeState: "stated",
            feeBasis: "per_person",
            feeWaves: [
              { amount: 150000, endsOn: "2027-01-05" },
              { amount: 200000, endsOn: null },
            ],
            prizeTotalAmount: null,
            prizeFirstAmount: null,
            topics: [],
            description: null,
            audienceNotStated: false,
            topicsNotStated: false,
          },
        ],
      },
    });

    const line = screen.getByText(/^Esai tim/).textContent ?? "";

    expect(line).toContain("Ditutup 10 Januari 2027 pukul 23:59");
    expect(line).toContain("5 Januari 2027");
    expect(line).toContain("sampai pendaftaran ditutup");
  });

  it("adds a line per cabang for the submission deadline, the mode and the prizes when it has them", () => {
    renderPanel({
      proposal: {
        categories: [
          {
            title: "Esai tim",
            registrationEnd: null,
            submissionDeadline: { date: "2027-02-01", time: "17:00" },
            audience: [],
            mode: "team",
            minTeamSize: null,
            maxTeamSize: null,
            feeState: null,
            feeBasis: null,
            feeWaves: [],
            prizeTotalAmount: 5000000,
            prizeFirstAmount: 2000000,
            prizes: [{ title: "Juara 1", description: "Trofi" }],
            topics: [],
            description: null,
            audienceNotStated: false,
            topicsNotStated: false,
          },
          {
            title: "Esai individu",
            registrationEnd: null,
            submissionDeadline: null,
            audience: [],
            mode: null,
            minTeamSize: null,
            maxTeamSize: null,
            feeState: null,
            feeBasis: null,
            feeWaves: [],
            prizeTotalAmount: null,
            prizeFirstAmount: null,
            topics: [],
            description: null,
            audienceNotStated: false,
            topicsNotStated: false,
          },
        ],
      },
    });

    const detail = screen.getByText(/^Batas pengumpulan karya/).textContent ?? "";

    expect(detail).toContain("Batas pengumpulan karya 1 Februari 2027 pukul 17:00");
    expect(detail).toContain("Tim");
    expect(screen.getByText("Hadiah: Juara 1 · Trofi")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
  });

  it("keeps a row the editor left alone unchecked once its field fills after the panel opened", () => {
    const proposal: RepostInput = { title: "Lomba Esai Nasional" };
    const { rerender } = render(
      <RepostReadingPanel
        proposed={proposalToFormValues(proposal)}
        currentValues={currentValuesOf()}
        leftOutImagePositions={[]}
        unreadGuidebooks={[]}
        websiteSkipReason={null}
        checks={[]}
        notFilledIn={[]}
        stagesWithYearToCheck={[]}
        pricesOver={[]}
        ranksNotInPrizes={[]}
        imageCutOff={false}
        sourcePostNeeded={false}
        onUse={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(true);

    rerender(
      <RepostReadingPanel
        proposed={proposalToFormValues(proposal)}
        currentValues={currentValuesOf({ title: "Diketik" })}
        leftOutImagePositions={[]}
        unreadGuidebooks={[]}
        websiteSkipReason={null}
        checks={[]}
        notFilledIn={[]}
        stagesWithYearToCheck={[]}
        pricesOver={[]}
        ranksNotInPrizes={[]}
        imageCutOff={false}
        sourcePostNeeded={false}
        onUse={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    expect((rowCheckbox("Judul") as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("Mengganti isian sekarang")).toBeTruthy();
  });

  it("names each image the reading left out by the number the form shows", () => {
    renderPanel({
      proposal: { title: "Lomba Esai Nasional" },
      leftOutImagePositions: [0, 2],
    });

    expect(
      screen.getByText("Gambar ke-1 tidak dibaca karena ukurannya terlalu besar."),
    ).toBeTruthy();
    expect(
      screen.getByText("Gambar ke-3 tidak dibaca karena ukurannya terlalu besar."),
    ).toBeTruthy();
    expect(screen.queryByText(/Gambar ke-2/)).toBeNull();
  });

  it("names no left-out image when the reading left none out", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    expect(screen.queryByText(/tidak dibaca karena ukurannya/)).toBeNull();
  });
});

const guidebookFileNamed = (id: string, fileName: string): RepostGuidebookFileValues => ({
  id,
  fileName,
  uploadedAt: "2026-12-27T03:00:00.000Z",
  openPath: null,
});

const linkEntry = (name: string, url: string): RepostGuidebookValues => ({
  key: `held-${url}`,
  name,
  url,
  file: null,
});

const fileEntry = (name: string, file: RepostGuidebookFileValues): RepostGuidebookValues => ({
  key: `held-${file.id}`,
  name,
  url: "",
  file,
});

// The proposal of an answer that lists these guidebook lines, its files numbered in the order given.
const proposalOfGuidebooks = (lines: string[], fileIds: string[] = []): RepostInput =>
  buildProposal(answerOf([], [], { guidebooks: lines }), calendarMonthInWib(new Date()), fileIds);

const pressPakai = () => fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

const guidebooksHandedTo = (onUse: ReturnType<typeof vi.fn>): RepostGuidebookValues[] => {
  const picked = onUse.mock.calls[0]?.[0] as Partial<RepostFormValues>;
  return picked.guidebooks ?? [];
};

describe("the guidebook row of the reading panel", () => {
  const debateFile = guidebookFileNamed("file-debat", "debat.pdf");

  it("Pakai adds the links that are missing and keeps every entry", () => {
    const held = [
      fileEntry("Panduan Debat", debateFile),
      linkEntry("Panduan Lama", "https://lomba.example/lama"),
    ];
    const proposal = proposalOfGuidebooks(
      [
        "Panduan Esai | https://lomba.example/esai",
        "Nama lain | https://www.lomba.example/lama/",
        "Nama berkas | file 1",
      ],
      [debateFile.id],
    );
    const { onUse } = renderPanel({
      proposal,
      current: currentValuesOf({ guidebooks: held }),
      guidebookFiles: [debateFile],
    });

    expect((rowCheckbox("Dokumen lomba (1)") as HTMLInputElement).checked).toBe(true);
    expect(
      screen.getByText("Panduan Esai (domain lomba.example): https://lomba.example/esai"),
    ).toBeTruthy();
    pressPakai();

    expect(guidebooksHandedTo(onUse)).toEqual([
      ...held,
      expect.objectContaining({
        name: "Panduan Esai",
        url: "https://lomba.example/esai",
        file: null,
      }),
    ]);
  });

  it("Pakai names an unnamed file and keeps a typed name", () => {
    const essayFile = guidebookFileNamed("file-esai", "esai.pdf");
    const posterFile = guidebookFileNamed("file-poster", "poster.pdf");
    const files = [essayFile, debateFile, posterFile];
    const proposal = proposalOfGuidebooks(
      ["Panduan Esai | file 1", "Panduan Debat | file 2", "Panduan Poster | file 3"],
      files.map((file) => file.id),
    );
    const held = [
      fileEntry("", essayFile),
      fileEntry("Buku panduan", debateFile),
      fileEntry("Nama ketikan", posterFile),
    ];
    const { onUse } = renderPanel({
      proposal,
      current: currentValuesOf({ guidebooks: held }),
      guidebookFiles: files,
    });

    expect(rowCheckbox("Dokumen lomba (2)")).toBeTruthy();
    expect(screen.getByText("Panduan Esai · esai.pdf")).toBeTruthy();
    pressPakai();

    expect(guidebooksHandedTo(onUse).map((entry) => entry.name)).toEqual([
      "Panduan Esai",
      "Panduan Debat",
      "Nama ketikan",
    ]);
  });

  it("adds no more links than the list has room for", () => {
    const held = Array.from({ length: 9 }, (_, at) =>
      linkEntry(`P${at}`, `https://lomba.example/p${at}`),
    );
    const proposal = proposalOfGuidebooks([
      "Satu | https://lomba.example/satu",
      "Dua | https://lomba.example/dua",
    ]);
    const { onUse } = renderPanel({ proposal, current: currentValuesOf({ guidebooks: held }) });

    expect(rowCheckbox("Dokumen lomba (1)")).toBeTruthy();
    expect(screen.queryByText(/lomba\.example\/dua/)).toBeNull();
    pressPakai();

    expect(guidebooksHandedTo(onUse).map((entry) => entry.name)).toEqual([
      ...held.map((entry) => entry.name),
      "Satu",
    ]);
  });

  it("has no row when the list holds every proposed guidebook with a name", () => {
    const proposal = proposalOfGuidebooks(["Lain | https://lomba.example/lama"]);
    const held = [linkEntry("Panduan Lama", "https://lomba.example/lama")];

    renderPanel({ proposal, current: currentValuesOf({ guidebooks: held }) });

    expect(screen.queryByRole("checkbox", { name: /^Dokumen lomba/ })).toBeNull();
  });
});

describe("the text on how to register in the reading panel", () => {
  it("shows Cara mendaftar in its cabang and marks a text without a link Perlu dicek", () => {
    const [cabang] = proposalOfOneCabang().categories ?? [];
    renderPanel({
      proposal: {
        categories: [{ ...cabang!, registrationInstructions: "Follow akun penyelenggara." }],
      },
    });

    expect(screen.getByText("Cara/ketentuan mendaftar: Follow akun penyelenggara.")).toBeTruthy();
    expect(screen.getByText("Perlu dicek")).toBeTruthy();
  });
});

describe("the Perlu dicek rows of the reading panel", () => {
  it("shows the line of each code check and line check under its label", () => {
    const sameTitle = { competition_title: EVENT_NAME };
    renderPanelForAnswer(
      answerOf([
        { ...sameTitle, registration_close: { day: 20, month: 12, year: 2026 } },
        { ...sameTitle, registration_close: { day: 21, month: 12, year: 2026 } },
        { ...sameTitle, registration_close: { day: 22, month: 12, year: 2026 } },
      ]),
      ["poster"],
    );
    expect(screen.getByText(REPOST_CATEGORY_FIELD_LABELS.title)).toBeTruthy();
    expect(screen.getByText("Perlu dicek: sama dengan judul lomba")).toBeTruthy();
    cleanup();

    renderPanelForAnswer(
      answerOf([
        {
          registration_close: { day: 20, month: 12, year: 2026 },
          result_date: { day: 5, month: 1, year: 2026 },
        },
      ]),
      ["poster"],
    );
    expect(
      screen.getByText(`${REPOST_FIELD_LABELS.resultAnnouncementDate} · Cabang Contoh`),
    ).toBeTruthy();
    expect(
      screen.getByText(
        `Terbaca ${longDateOf("2026-01-05", "id")}, sebelum pendaftaran ditutup. Mungkin maksudnya ${longDateOf("2027-01-05", "id")}.`,
      ),
    ).toBeTruthy();
    cleanup();

    renderPanelForAnswer(answerOf([{}], ["qr_only | registration_link | |"]), ["poster"]);
    expect(screen.getByText(REPOST_FIELD_LABELS.registrationUrl)).toBeTruthy();
    expect(screen.getByText("Hanya ada kode QR. Pindai kodenya lalu isi tautannya.")).toBeTruthy();
    cleanup();

    renderPanelForAnswer(
      answerOf(
        [{ competition_title: "Cabang Olimpiade" }],
        ["words_only | prize_total | Cabang Olimpiade | poster: jutaan rupiah"],
      ),
      ["poster"],
    );
    expect(
      screen.getByText(`${REPOST_CATEGORY_FIELD_LABELS.prizeTotalAmount} · Cabang Olimpiade`),
    ).toBeTruthy();
    expect(screen.getByText("Poster: jutaan rupiah")).toBeTruthy();
  });

  it("puts the Perlu dicek rows before the rows to tick", () => {
    renderPanelForAnswer(FEE_DIFFERS_ANSWER(), FEE_DIFFERS_SOURCES);

    const checkRow = screen.getByText(`${REPOST_CATEGORY_FIELD_LABELS.feeState} · Cabang Poster`);
    const firstCheckbox = screen.getAllByRole("checkbox")[0]!;

    expect(checkRow.compareDocumentPosition(firstCheckbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("says the poster looks cut off when the reading says so", () => {
    const cutOffLine =
      "Gambar tampak terpotong. Periksa apakah ada bagian poster di unggahan lain.";

    renderPanelForAnswer(answerOf([{}], ["cut_off | | |"]), ["poster"]);
    expect(screen.getByText(cutOffLine)).toBeTruthy();
    cleanup();

    renderPanelForAnswer(answerOf([{}]), ["poster"]);
    expect(screen.queryByText(cutOffLine)).toBeNull();
  });

  it("hands Pakai the notes of the used cabang by its key, and no cabang note when that row is unticked", () => {
    const answer = FEE_DIFFERS_ANSWER();

    const first = renderPanelForAnswer(answer, FEE_DIFFERS_SOURCES);
    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));
    const picked = first.onUse.mock.calls[0]?.[0] as Partial<RepostFormValues>;
    const notes = first.onUse.mock.calls[0]?.[1];
    expect(notes).toEqual({ [picked.categories![0]!.key]: { fee: SOURCES_DIFFER_NOTE } });
    cleanup();

    const second = renderPanelForAnswer(answer, FEE_DIFFERS_SOURCES);
    fireEvent.click(screen.getByRole("checkbox", { name: "Detail lomba" }));
    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));
    expect(second.onUse.mock.calls[0]?.[1]).toEqual({});
  });

  it("lists only the new stages that fit, and names those that do not", () => {
    const stages = Array.from({ length: 14 }, (_, index) => ({
      key: `baris-${index}`,
      title: `Baris ${index}`,
      startDate: "2027-01-01",
      endDate: "",
    }));
    const proposal: RepostInput = {
      stages: [
        { title: "Kedua", startDate: "2027-02-10", endDate: null },
        { title: "Pertama", startDate: "2027-02-01", endDate: null },
      ],
    };

    renderPanel({ proposal, current: currentValuesOf({ stages }) });

    expect(screen.getByRole("checkbox", { name: "Jadwal lain (1)" })).toBeTruthy();
    const lines = screen.getAllByRole("listitem").map((line) => line.textContent);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Pertama/);
    expect(screen.getByText("Jadwal lain paling banyak 15 baris.").className).toBe("form-help");
    expect(screen.getByText("Kedua").className).toBe("form-help");
  });

  it("offers no row to tick when the form holds 15 stages, and still names the new ones", () => {
    const stages = Array.from({ length: 15 }, (_, index) => ({
      key: `baris-${index}`,
      title: `Baris ${index}`,
      startDate: "2027-01-01",
      endDate: "",
    }));
    const proposal: RepostInput = {
      stages: [
        { title: "Kedua", startDate: "2027-02-10", endDate: null },
        { title: "Pertama", startDate: "2027-02-01", endDate: null },
      ],
    };

    renderPanel({ proposal, current: currentValuesOf({ stages }) });

    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pakai" })).toBeNull();
    expect(screen.getByText("Jadwal lain paling banyak 15 baris.")).toBeTruthy();
    expect(screen.getByText("Pertama, Kedua")).toBeTruthy();
  });

  const TWO_STAGES: RepostInput = {
    stages: [
      { title: "Final", startDate: "2028-01-20", endDate: null },
      { title: "Sosialisasi", startDate: "2028-01-10", endDate: null },
    ],
  };
  const TWO_STAGES_TO_CHECK = [
    { title: "Final", startDate: "2028-01-20" },
    { title: "Sosialisasi", startDate: "2028-01-10" },
  ];
  const yearLines = () =>
    screen
      .queryAllByText(/Tahun ini tidak tercetak, periksa$/)
      .map((line) => line.textContent?.replace(/\s+/g, " "));

  it("names each new stage whose year is to be checked, with its day", () => {
    renderPanel({ proposal: TWO_STAGES, stagesWithYearToCheck: TWO_STAGES_TO_CHECK });

    expect(yearLines()).toEqual([
      "Sosialisasi · 10 Januari 2028 · Tahun ini tidak tercetak, periksa",
      "Final · 20 Januari 2028 · Tahun ini tidak tercetak, periksa",
    ]);
  });

  it("names no stage the form already holds for a check of its year", () => {
    const held = { key: "baris", title: "Sosialisasi", startDate: "2028-01-10", endDate: "" };

    renderPanel({
      proposal: TWO_STAGES,
      current: currentValuesOf({ stages: [held] }),
      stagesWithYearToCheck: TWO_STAGES_TO_CHECK,
    });

    expect(yearLines()).toEqual(["Final · 20 Januari 2028 · Tahun ini tidak tercetak, periksa"]);
  });

  it("names no stage the form has no room for, for a check of its year", () => {
    const stages = Array.from({ length: 14 }, (_, index) => ({
      key: `baris-${index}`,
      title: `Baris ${index}`,
      startDate: "2027-01-01",
      endDate: "",
    }));

    renderPanel({
      proposal: TWO_STAGES,
      current: currentValuesOf({ stages }),
      stagesWithYearToCheck: TWO_STAGES_TO_CHECK,
    });

    expect(yearLines()).toEqual([
      "Sosialisasi · 10 Januari 2028 · Tahun ini tidak tercetak, periksa",
    ]);
  });

  it("shows no row of years when no stage is to be checked", () => {
    renderPanel({ proposal: TWO_STAGES });

    expect(yearLines()).toEqual([]);
    expect(screen.queryByText("Perlu dicek")).toBeNull();
  });

  it("lists what could not be filled in, with the badge of a check row and no checkbox", () => {
    renderPanel({
      proposal: {},
      notFilledIn: [
        {
          field: "priceName",
          prices: [{ name: "Gelombang Satu", amount: 50_000, lastDay: null }],
          feeBasis: null,
          cabangTitle: "Lomba Esai",
        },
        { field: "locationCity", value: "Jakarta", cabangTitle: null },
      ],
    });

    expect(screen.getByText("Tidak bisa diisi otomatis")).toBeTruthy();
    expect(screen.getByText("Lomba Esai · Nama harga: Gelombang Satu Rp 50.000")).toBeTruthy();
    expect(screen.getByText("Tempat: Jakarta")).toBeTruthy();
    expect(
      screen.getByText(
        "Terbaca di sumbernya, tetapi tidak bisa disimpan. Periksa dan isi sendiri.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows no such row when everything was filled in", () => {
    renderPanel({ proposal: { title: "Lomba Esai Nasional" } });

    expect(screen.queryByText("Tidak bisa diisi otomatis")).toBeNull();
  });

  it("shows a date value as a long date and a value it cannot read as written", () => {
    renderPanelForAnswer(
      answerOf(
        [{ registration_open: { day: 1, month: 12, year: 2026 } }],
        ["differ | registration_open | | poster: 2026-12-01 ; caption: akhir November"],
      ),
      ["poster", "caption"],
    );

    expect(screen.getByText(`Poster: ${longDateOf("2026-12-01", "id")}`)).toBeTruthy();
    expect(screen.getByText("Keterangan: akhir November")).toBeTruthy();
  });
});

describe("the warnings of the reading panel", () => {
  // Each row as its field label and its lines.
  const warningRows = () =>
    Array.from(document.querySelectorAll(".repost-reading-row"), (row) =>
      Array.from(row.querySelectorAll("p.repost-reading-note, li"), (part) => part.textContent),
    );

  it("shows a price list that has ended and the ranks the prizes lack", () => {
    renderPanel({
      proposal: {},
      pricesOver: [{ cabangTitle: null, lastDay: "2026-12-25" }],
      ranksNotInPrizes: ["Harapan 1", "Juara Favorit"],
    });

    expect(warningRows()).toEqual([
      [
        REPOST_CATEGORY_FIELD_LABELS.feeWaves,
        "Semua harga sudah lewat (terakhir sampai 25 Desember 2026), tetapi pendaftaran masih " +
          "dibuka. Cek harga yang berlaku sekarang.",
      ],
      [
        REPOST_CATEGORY_FIELD_LABELS.prizes,
        "Ada di keterangan, tetapi tidak ada di hadiah: Harapan 1, Juara Favorit",
      ],
    ]);
  });

  it("names the cabang in front of each ended price list", () => {
    renderPanel({
      proposal: {},
      pricesOver: [
        { cabangTitle: "Esai", lastDay: "2026-12-25" },
        { cabangTitle: "Poster", lastDay: "2026-12-26" },
      ],
    });

    expect(warningRows()).toEqual([
      [
        REPOST_CATEGORY_FIELD_LABELS.feeWaves,
        "Esai · Semua harga sudah lewat (terakhir sampai 25 Desember 2026), tetapi pendaftaran " +
          "masih dibuka. Cek harga yang berlaku sekarang.",
        "Poster · Semua harga sudah lewat (terakhir sampai 26 Desember 2026), tetapi " +
          "pendaftaran masih dibuka. Cek harga yang berlaku sekarang.",
      ],
    ]);
  });

  it("shows no warning row for empty lists", () => {
    renderPanel({ proposal: {}, pricesOver: [], ranksNotInPrizes: [] });

    expect(warningRows()).toEqual([]);
  });
});
