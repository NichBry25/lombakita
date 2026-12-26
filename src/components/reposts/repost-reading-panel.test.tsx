// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RepostReadingPanel } from "@/components/reposts/repost-reading-panel";
import { EMPTY_CHECK_NOTES, longDateOf } from "@/components/reposts/repost-reading-check-rows";
import { proposalToFormValues } from "@/components/reposts/repost-reading-fill";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import type { RepostInput } from "@/server/reposts/repost-fields";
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
}: {
  proposal: RepostInput;
  current?: RepostFormValues;
  leftOutImagePositions?: number[];
  websiteSkipReason?: WebsiteSkipReason | null;
  checks?: ReadingCheck[];
  imageCutOff?: boolean;
}) => {
  const onUse = vi.fn();
  const onDismiss = vi.fn();
  render(
    <RepostReadingPanel
      proposed={proposalToFormValues(proposal)}
      currentValues={current}
      leftOutImagePositions={leftOutImagePositions}
      websiteSkipReason={websiteSkipReason}
      checks={checks}
      imageCutOff={imageCutOff}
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
    expect(pickedCabang?.topicsNotStated).toBe(false);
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

  it("shows a proposed awards date as a long date after Pengumuman hasil, and Pakai hands it over", () => {
    const { onUse } = renderPanel({
      proposal: { resultAnnouncementDate: "2027-02-06", awardingDate: "2027-02-27" },
    });
    const awardsRow = rowCheckbox(REPOST_FIELD_LABELS.awardingDate);
    const resultRow = rowCheckbox(REPOST_FIELD_LABELS.resultAnnouncementDate);

    expect((awardsRow as HTMLInputElement).checked).toBe(true);
    expect(resultRow.compareDocumentPosition(awardsRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(screen.getByText(longDateOf("2027-02-27", "id"))).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));

    expect(onUse).toHaveBeenCalledWith(
      { resultAnnouncementDate: "2027-02-06", awardingDate: "2027-02-27" },
      EMPTY_CHECK_NOTES,
    );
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
    renderPanel({ proposal: { registrationUrl: "https://daftar.example.org/esai?ref=ig" } });

    expect(screen.getByText("Perlu dicek")).toBeTruthy();
    expect(screen.getByText("Domain daftar.example.org")).toBeTruthy();
    expect(screen.getByText("https://daftar.example.org/esai?ref=ig")).toBeTruthy();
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
    renderPanel({ proposal: { title: "Lomba Esai Nasional", locationCity: "Bandung" } });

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
    expect(detail).toContain("Total hadiah");
    expect(detail).toContain("Hadiah juara 1");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("keeps a row the editor left alone unchecked once its field fills after the panel opened", () => {
    const proposal: RepostInput = { title: "Lomba Esai Nasional" };
    const { rerender } = render(
      <RepostReadingPanel
        proposed={proposalToFormValues(proposal)}
        currentValues={currentValuesOf()}
        leftOutImagePositions={[]}
        websiteSkipReason={null}
        checks={[]}
        imageCutOff={false}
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
        websiteSkipReason={null}
        checks={[]}
        imageCutOff={false}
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
    expect(notes.cabang).toEqual({ [picked.categories![0]!.key]: { fee: SOURCES_DIFFER_NOTE } });
    cleanup();

    const second = renderPanelForAnswer(answer, FEE_DIFFERS_SOURCES);
    fireEvent.click(screen.getByRole("checkbox", { name: "Detail lomba" }));
    fireEvent.click(screen.getByRole("button", { name: "Pakai" }));
    expect(second.onUse.mock.calls[0]?.[1].cabang).toEqual({});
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
