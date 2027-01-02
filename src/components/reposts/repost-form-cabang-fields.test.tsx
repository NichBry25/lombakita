// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import {
  fromHostedCategoryResponse,
  toHostedCategoriesRequestBody,
} from "@/components/institution/competition-cabang-values";
import { RepostForm, type RepostPoster } from "@/components/reposts/repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostCabangValues,
  type RepostFormValues,
} from "@/components/reposts/repost-form-values";
import {
  applyRepostReadingChecks,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import { buildProposal, calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";

vi.mock("next/navigation", () => ({
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no layout, so it has no scrollIntoView, which the focus on a refused field calls.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const API_PATH = "/api/platform-ops/reposts";
const SAVE_URL = `${API_PATH}/repost-1`;
const TITLE = "Lomba Desain Poster";

const renderForm = (values: Partial<RepostFormValues> = {}, poster: RepostPoster | null = null) =>
  render(
    <UIPrimitivesProvider>
      <LanguageChangeQuestionProvider>
        <PageTransitionProvider>
          <RepostForm
            heading="Repost tersimpan"
            competitionId="repost-1"
            status="draft"
            initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: TITLE, ...values }}
            apiBasePath={API_PATH}
            listHref="/admin/reposts"
            editHrefBase="/admin/reposts"
            poster={poster}
          />
        </PageTransitionProvider>
      </LanguageChangeQuestionProvider>
    </UIPrimitivesProvider>,
  );

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const savedResponse = () => jsonResponse(200, { repost: { id: "repost-1" } });

const answerEverySaveWithOk = () => fetchMock.mockImplementation(async () => savedResponse());

const refusalOf = (status: number, code: string, message: string, fields: string[]) =>
  jsonResponse(status, { error: { code, message, details: { fields } } });

type SentCabang = Record<string, unknown>;
type SentBody = Record<string, unknown> & { categories: SentCabang[] };

const pressSimpan = () => fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

const sentBody = async (): Promise<SentBody> => {
  pressSimpan();
  const saveCall = () =>
    fetchMock.mock.calls.find(([url, init]) => url === SAVE_URL && init.method === "PATCH");
  await waitFor(() => expect(saveCall()).toBeTruthy());
  const [, init] = saveCall() as [string, RequestInit];
  return JSON.parse(String(init.body)) as SentBody;
};

// One group per cabang. From the second cabang each is a tab panel, and only the open one shows.
const categoryCards = () =>
  screen.getAllByRole("group", { name: /^(Detail lomba|Cabang \d+)$/, hidden: true });

const firstCard = () => within(categoryCards()[0]!);

const labelWithMarker = (name: string, marker: "wajib" | "opsional") =>
  marker === "wajib"
    ? new RegExp(`^${name} \\* \\(wajib\\)$`)
    : new RegExp(`^${name} \\(opsional\\)$`);

const chooseOption = (comboboxName: RegExp, optionName: RegExp) => {
  fireEvent.click(screen.getByRole("combobox", { name: comboboxName }));
  fireEvent.click(screen.getByRole("option", { name: optionName }));
};

const typeInto = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const cabangWith = (patch: Partial<RepostCabangValues>): RepostCabangValues => ({
  ...emptyRepostCabang(),
  ...patch,
});

const textOfRow = (name: string, description: string) => ({ title: name, description });

const DATE_NOT_PRINTED = { day: 0, month: 0, year: 0 };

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

// What the reading route answers for a model answer of these cabang, built by the production
// proposal and check code, so the form is shown what a real reading hands it.
const readingResultOfCabang = (names: string[]) => {
  const answer = {
    competition_name: "Lomba Contoh Nasional",
    organizer_name: "",
    source_account: "",
    organizer_website: "",
    cabang: names.map((name) => ({ ...stockCabang, competition_title: name })),
    reading_checks: [],
  };
  const sentSources: ReadingSource[] = ["caption"];
  const today = calendarMonthInWib(new Date());
  const built = buildProposal(answer, today);
  const checked = applyRepostReadingChecks(answer, built, sentSources, today);
  return {
    proposal: checked.proposal,
    checks: checked.checks,
    notFilledIn: [],
    stagesWithYearToCheck: [],
    pricesOver: [],
    ranksNotInPrizes: [],
    imageCutOff: checked.imageCutOff,
    imagesSent: 0,
    leftOutImagePositions: [],
    documentRead: false,
    unreadGuidebooks: [],
    websiteRead: false,
    websiteSkipReason: null,
  };
};

const answerReadingAndSaves = (names: string[]) => {
  fetchMock.mockImplementation(async (url: string) =>
    url === `${SAVE_URL}/reading`
      ? jsonResponse(200, readingResultOfCabang(names))
      : savedResponse(),
  );
};

const readAndOpenPanel = async () => {
  press("Isian AI");
  press("Baca postingan");
  return screen.findByRole("region", { name: "Hasil baca postingan" });
};

const namesAndInstructionsOf = (body: SentBody) =>
  body.categories.map((cabang) => [cabang.title, cabang.registrationInstructions]);

describe("the fields of one cabang of a repost", () => {
  it("shows the rows of a cabang in order", () => {
    renderForm();

    const rowTitles = [...categoryCards()[0]!.querySelectorAll(".cabang-row-title")].map((title) =>
      title.textContent?.replace(/ \*.*$/, ""),
    );
    const headings = screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent);

    expect(rowTitles).toEqual([
      "Tautan pendaftaran",
      "Cara/ketentuan mendaftar",
      "Jadwal",
      "Tempat",
      "Peserta",
      "Biaya pendaftaran",
      "Topik",
      "Hadiah",
      "Deskripsi cabang",
    ]);
    expect(headings).toEqual(["Tentang lomba", "Detail lomba", "Jadwal lain"]);
  });

  it("sends every own value of a cabang and none of the old keys", async () => {
    answerEverySaveWithOk();
    renderForm();
    const card = firstCard();

    typeInto(card.getByLabelText("Tautan pendaftaran"), "https://contoh.id/daftar");
    typeInto(card.getByLabelText("Cara/ketentuan mendaftar"), "Kirim email ke panitia.");
    typeInto(card.getByLabelText("Pendaftaran dibuka"), "2027-08-01");
    typeInto(card.getByLabelText("Pengumuman hasil"), "2027-12-20");
    chooseOption(/^Lokasi/, /^Offline$/);
    typeInto(card.getByLabelText(labelWithMarker("Tempat", "opsional")), "Bandung");
    press("Tambah hadiah");
    typeInto(card.getByLabelText(labelWithMarker("Nama hadiah 1", "wajib")), "Juara 1");
    typeInto(card.getByLabelText(labelWithMarker("Hadiah 1", "wajib")), "Trofi");

    const body = await sentBody();
    const [cabang] = body.categories;

    expect(cabang).toMatchObject({
      registrationUrl: "https://contoh.id/daftar",
      registrationInstructions: "Kirim email ke panitia.",
      registrationStartDate: "2027-08-01",
      eventStartDate: null,
      eventEndDate: null,
      resultAnnouncementDate: "2027-12-20",
      location: "offline",
      locationCity: "Bandung",
      prizes: [textOfRow("Juara 1", "Trofi")],
    });
    for (const oldKey of [
      "registrationUrl",
      "guidebookUrl",
      "registrationStartDate",
      "eventStartDate",
      "eventEndDate",
      "resultAnnouncementDate",
      "awardingDate",
      "location",
      "locationCity",
      "description",
    ]) {
      expect(body).not.toHaveProperty(oldKey);
    }
    for (const oldKey of [
      "prizeTotalAmount",
      "prizeFirstAmount",
      "topicsNotStated",
      "guidebookUrl",
      "guidebookFileId",
    ]) {
      expect(cabang).not.toHaveProperty(oldKey);
    }
  });

  it("a date without a time asks for none", () => {
    renderForm();
    const card = firstCard();

    for (const label of [
      card.getByLabelText("Pendaftaran dibuka"),
      card.getByLabelText(labelWithMarker("Pendaftaran ditutup", "wajib")),
      card.getByLabelText("Batas pengumpulan karya"),
      card.getByLabelText("Pengumuman hasil"),
    ]) {
      expect(label.getAttribute("type")).toBe("date");
    }
    const timeInputs = [...categoryCards()[0]!.querySelectorAll('input[type="time"]')];
    expect(timeInputs.map((input) => input.getAttribute("aria-label"))).toEqual([
      "Jam penutupan",
      "Jam pengumpulan",
    ]);
  });

  it("keeps a typed place in view for an online lomba and sends it as it stands", async () => {
    answerEverySaveWithOk();
    renderForm();
    const placeField = () => firstCard().queryByLabelText(/^Tempat/) as HTMLInputElement | null;

    chooseOption(/^Lokasi/, /^Offline$/);
    typeInto(placeField()!, "Bandung");
    chooseOption(/^Lokasi/, /^Online$/);

    expect(placeField()!.value).toBe("Bandung");
    const [cabang] = (await sentBody()).categories;
    expect(cabang).toMatchObject({ location: "online", locationCity: "Bandung" });
  });

  it("offers the place while the format is not known, and sends it", async () => {
    answerEverySaveWithOk();
    renderForm();
    const placeField = firstCard().getByLabelText(labelWithMarker("Tempat", "opsional"));

    expect(placeField.getAttribute("maxlength")).toBe("300");
    typeInto(placeField, "Gedung Serbaguna, Bandung");

    const [cabang] = (await sentBody()).categories;
    expect(cabang).toMatchObject({ location: null, locationCity: "Gedung Serbaguna, Bandung" });
  });

  it("keeps the last day of a named price that is the last row", async () => {
    answerEverySaveWithOk();
    renderForm({
      categories: [
        cabangWith({
          feeState: "stated",
          feeBasis: "per_person",
          feeWaves: [{ name: "", amount: "50000", endsOn: "", untilClose: true }],
        }),
      ],
    });
    const card = firstCard();
    const heldUntilClose = () => card.queryByText("sampai pendaftaran ditutup");
    expect(heldUntilClose()).toBeTruthy();

    typeInto(card.getByLabelText(labelWithMarker("Nama harga 1", "opsional")), "Early Bird");

    expect(heldUntilClose()).toBeNull();
    typeInto(card.getByLabelText(labelWithMarker("Sampai tanggal 1", "opsional")), "2027-08-01");
    const [cabang] = (await sentBody()).categories;
    expect(cabang?.feeWaves).toEqual([{ name: "Early Bird", amount: 50000, endsOn: "2027-08-01" }]);
  });

  it("keeps and sends the last day of a price that becomes the last one without a name", async () => {
    answerEverySaveWithOk();
    renderForm({
      categories: [
        cabangWith({
          feeState: "stated",
          feeBasis: "per_person",
          feeWaves: [
            { name: "", amount: "50000", endsOn: "2027-08-01", untilClose: false },
            { name: "", amount: "75000", endsOn: "", untilClose: true },
          ],
        }),
      ],
    });
    const card = firstCard();

    fireEvent.click(card.getByRole("button", { name: /^Hapus gelombang.*2/ }));

    const lastDay = card.getByLabelText(labelWithMarker("Sampai tanggal 1", "opsional"));
    expect((lastDay as HTMLInputElement).value).toBe("2027-08-01");
    expect(card.queryByText("sampai pendaftaran ditutup")).toBeNull();
    const [cabang] = (await sentBody()).categories;
    expect(cabang?.feeWaves).toEqual([{ name: null, amount: 50000, endsOn: "2027-08-01" }]);
  });

  it("keeps an emptied last day while the focus is in it and drops it when the focus leaves", () => {
    renderForm({
      categories: [
        cabangWith({
          feeState: "stated",
          feeBasis: "per_person",
          feeWaves: [{ name: "", amount: "50000", endsOn: "2027-08-01", untilClose: true }],
        }),
      ],
    });
    const card = firstCard();
    const lastDay = card.getByLabelText(labelWithMarker("Sampai tanggal 1", "opsional"));

    fireEvent.focus(lastDay);
    typeInto(lastDay, "");

    expect(lastDay.isConnected).toBe(true);
    expect(card.queryByText("sampai pendaftaran ditutup")).toBeNull();

    fireEvent.blur(lastDay);

    expect(card.queryByLabelText(/^Sampai tanggal 1/)).toBeNull();
    expect(card.getByText("sampai pendaftaran ditutup")).toBeTruthy();
  });

  it("moves the focus to the name of the price whose add fills the list", () => {
    const ninePrices = Array.from({ length: 9 }, (_, at) => ({
      name: `Gelombang ${at + 1}`,
      amount: "50000",
      endsOn: "",
      untilClose: false,
    }));
    renderForm({
      categories: [
        cabangWith({ feeState: "stated", feeBasis: "per_person", feeWaves: ninePrices }),
      ],
    });
    const card = firstCard();

    fireEvent.click(card.getByRole("button", { name: "Tambah gelombang" }));

    expect(card.queryByRole("button", { name: "Tambah gelombang" })).toBeNull();
    const newName = card.getByLabelText(labelWithMarker("Nama harga 10", "opsional"));
    expect(document.activeElement).toBe(newName);
  });

  it("leaves the hosted editor's request for two prices without a price name", () => {
    const stored = fromHostedCategoryResponse({
      id: "cat_1",
      position: 0,
      title: "Biologi",
      registrationEnd: { date: "2027-03-10", time: null },
      submissionDeadline: null,
      audience: ["umum"],
      mode: "individual",
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "stated",
      feeWaves: [
        { amount: 50000, endsOn: "2027-03-01" },
        { amount: 75000, endsOn: null },
      ],
      topics: ["essay"],
      description: null,
      minimumParticipantEntries: null,
      groupLinks: [],
      resultAnnouncement: null,
    });

    const sent = JSON.parse(JSON.stringify(toHostedCategoriesRequestBody([stored])));

    expect(sent.categories[0].feeWaves).toStrictEqual([
      { amount: 50000, endsOn: "2027-03-01" },
      { amount: 75000, endsOn: null },
    ]);
  });

  it("shows no place for an online lomba that holds none", () => {
    renderForm();

    chooseOption(/^Lokasi/, /^Online$/);

    expect(firstCard().queryByLabelText(/^Tempat/)).toBeNull();
  });

  it("says what an empty Topik is stored as, and is quiet once one is picked", () => {
    renderForm();
    const card = firstCard();
    const sentence = "Topik masih kosong dan akan tercatat sebagai Tidak disebut.";

    const line = card.getByText(sentence);
    const picker = card.getByRole("combobox", { name: /^Topik/ });
    const row = within(line.closest(".cabang-row") as HTMLElement);

    expect(picker.getAttribute("aria-describedby")?.split(" ")).toContain(line.id);
    expect(row.queryByRole("button", { name: "Tidak disebut" })).toBeNull();
    expect(row.queryByRole("checkbox", { name: "Tidak disebut" })).toBeNull();

    fireEvent.click(card.getByRole("option", { name: "Esai", hidden: true }));

    expect(card.queryByText(sentence)).toBeNull();
  });

  it("adds up to twenty prize rows", () => {
    renderForm();
    const addButton = () =>
      screen.getByRole("button", { name: "Tambah hadiah" }) as HTMLButtonElement;

    for (let added = 0; added < 20; added += 1) {
      fireEvent.click(addButton());
    }

    expect(screen.getByText("20/20")).toBeTruthy();
    expect(addButton().disabled).toBe(true);
    const name = firstCard().getByLabelText(labelWithMarker("Nama hadiah 20", "wajib"));
    const text = firstCard().getByLabelText(labelWithMarker("Hadiah 20", "wajib"));
    expect(name.getAttribute("maxlength")).toBe("300");
    expect(text.getAttribute("maxlength")).toBe("300");
  });

  it("removing a prize row numbers the rest again and moves focus", () => {
    renderForm({
      categories: [
        cabangWith({
          prizes: [textOfRow("Satu", "A"), textOfRow("Dua", "B"), textOfRow("Tiga", "C")],
        }),
      ],
    });
    const valueOf = (label: string) =>
      (firstCard().getByLabelText(labelWithMarker(label, "wajib")) as HTMLInputElement).value;
    const bin = (row: number) => screen.getByRole("button", { name: `Hapus hadiah ${row}` });

    press("Hapus hadiah 1");

    expect(screen.queryByRole("button", { name: "Hapus hadiah 3" })).toBeNull();
    expect([valueOf("Nama hadiah 1"), valueOf("Hadiah 1")]).toEqual(["Dua", "B"]);
    expect([valueOf("Nama hadiah 2"), valueOf("Hadiah 2")]).toEqual(["Tiga", "C"]);
    expect(document.activeElement).toBe(bin(1));

    press("Hapus hadiah 2");

    expect(document.activeElement).toBe(bin(1));

    press("Hapus hadiah 1");

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Tambah hadiah" }));
  });

  it("marks the prize text the server refuses", async () => {
    const sentence = "Baris hadiah tidak boleh berisi tautan, nama akun, atau nomor telepon.";
    fetchMock.mockImplementation(async () =>
      refusalOf(400, "repost_invalid_value", sentence, ["categories.1.prizes.0.description"]),
    );
    renderForm({
      categories: [
        cabangWith({}),
        cabangWith({ prizes: [textOfRow("Juara 1", "contoh.id/hadiah")] }),
      ],
    });

    pressSimpan();

    await waitFor(() =>
      expect(screen.getByRole("tab", { name: "Cabang 2" }).getAttribute("aria-selected")).toBe(
        "true",
      ),
    );
    const card = within(categoryCards()[1]!);
    const prizeText = card.getByLabelText(labelWithMarker("Hadiah 1", "wajib"));
    expect(prizeText.getAttribute("aria-invalid")).toBe("true");
    expect(card.getByText(sentence)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(prizeText));
  });

  it("a new cabang starts with the link, how to register, dates and place of the first", async () => {
    answerEverySaveWithOk();
    renderForm({
      categories: [
        cabangWith({
          title: "Poster",
          titleEdited: true,
          audience: ["umum"],
          feeState: "free",
          topics: ["design"],
          prizes: [textOfRow("Juara 1", "Trofi")],
          description: "Deskripsi poster.",
          registrationUrl: "https://contoh.id/daftar",
          registrationInstructions: "Kirim email ke panitia.",
          registrationStartDate: "2027-08-01",
          registrationEndDate: "2027-09-01",
          registrationEndTime: "17:00",
          submissionDate: "2027-10-01",
          submissionTime: "12:00",
          eventStartDate: "2027-12-10",
          eventEndDate: "2027-12-12",
          resultAnnouncementDate: "2027-12-20",
          location: "offline",
          locationCity: "Bandung",
        }),
      ],
    });

    press("Tambah cabang lomba");

    const [first, second] = (await sentBody()).categories;
    for (const key of [
      "registrationUrl",
      "registrationInstructions",
      "registrationStartDate",
      "registrationEnd",
      "submissionDeadline",
      "resultAnnouncementDate",
      "location",
      "locationCity",
    ]) {
      expect(second?.[key]).toEqual(first?.[key]);
    }
    expect(second).toMatchObject({
      eventStartDate: null,
      eventEndDate: null,
      registrationEnd: { date: "2027-09-01", time: "17:00" },
      submissionDeadline: { date: "2027-10-01", time: "12:00" },
      title: "",
      audience: [],
      feeState: null,
      topics: [],
      prizes: [],
      description: null,
    });
  });

  it("says that a cabang needs a link or how to register, and clears it when the text is typed", async () => {
    const instructionsField = () => firstCard().getByLabelText("Cara/ketentuan mendaftar");
    const organizerError = () => document.getElementById("repost-organizerDisplayName-error");
    const signUpError = () => document.getElementById("repost-categories-0-registrationUrl-error");
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/publish")
        ? refusalOf(400, "repost_publish_incomplete", "Lengkapi isian yang wajib diisi.", [
            "organizerDisplayName",
            "categories.0.registrationUrl",
          ])
        : savedResponse(),
    );
    renderForm();

    press("Tayangkan");

    await waitFor(() =>
      expect(signUpError()?.textContent).toBe(
        "Isi tautan pendaftaran atau cara/ketentuan mendaftar.",
      ),
    );
    expect(organizerError()?.textContent).toBe("Isi nama atau akun penyelenggara.");

    typeInto(instructionsField(), "Kirim email ke panitia.");

    expect(signUpError()).toBeNull();
    expect(organizerError()).not.toBeNull();

    typeInto(screen.getByLabelText(/^Akun penyelenggara/), "@himpunan");

    expect(organizerError()).toBeNull();

    cleanup();
    const invalid = "Tautan pendaftaran tidak valid.";
    fetchMock.mockImplementation(async () =>
      refusalOf(400, "repost_invalid_value", invalid, ["categories.0.registrationUrl"]),
    );
    renderForm();
    pressSimpan();
    await waitFor(() => expect(signUpError()?.textContent).toBe(invalid));

    typeInto(instructionsField(), "Kirim email ke panitia.");

    expect(signUpError()?.textContent).toBe(invalid);
  });

  it("keeps what was typed when a locked field is refused", async () => {
    const sentence = "Kolom ini hanya bisa diubah oleh tim Lombakita.";
    fetchMock.mockImplementation(async () =>
      refusalOf(409, "repost_field_locked", sentence, ["categoryDescriptions"]),
    );
    renderForm({}, { expectedUserId: "poster-1", postAsOptions: [], lockedOrganizerName: null });
    const description = firstCard().getByLabelText(/^Deskripsi cabang/) as HTMLTextAreaElement;
    typeInto(description, "Deskripsi baru.");

    pressSimpan();

    await waitFor(() =>
      expect(document.getElementById("repost-form-refusal")?.textContent).toContain(sentence),
    );
    expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0);
    expect(description.value).toBe("Deskripsi baru.");
  });

  it("a Pakai keeps the text on how to register on the cabang of the same name", async () => {
    answerReadingAndSaves(["Esai", "Video", "Poster"]);
    renderForm({
      categories: [
        cabangWith({ title: "Video", titleEdited: true, registrationInstructions: "Cara dua." }),
        cabangWith({ title: "esai", titleEdited: true, registrationInstructions: "Cara satu." }),
      ],
    });
    const panel = await readAndOpenPanel();

    fireEvent.click(within(panel).getByRole("checkbox", { name: "Cabang lomba (3)" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(namesAndInstructionsOf(await sentBody())).toEqual([
      ["Esai", "Cara satu."],
      ["Video", "Cara dua."],
      ["Poster", null],
    ]);
  });

  it("a cabang that holds a text on how to register starts unticked in the panel", async () => {
    answerReadingAndSaves(["Esai", "Video"]);
    renderForm({ categories: [cabangWith({ registrationInstructions: "Cara daftar." })] });

    const panel = await readAndOpenPanel();

    const row = within(panel).getByRole("checkbox", { name: "Cabang lomba (2)" });
    expect((row as HTMLInputElement).checked).toBe(false);
  });

  it("a description holds 2000 characters", () => {
    renderForm();

    const description = firstCard().getByLabelText(/^Deskripsi cabang/);

    expect(description.getAttribute("maxlength")).toBe("2000");
    // The description and the text on how to register.
    expect(screen.getAllByText("0 / 2000")).toHaveLength(2);
  });
});
