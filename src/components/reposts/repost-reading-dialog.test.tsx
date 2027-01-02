// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";
import { buildProposal, calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";
import type { UnreadGuidebook } from "@/server/reposts/repost-reading-service";
import { RepostForm, type RepostFormStatus, type RepostPoster } from "./repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostFormValues,
  type RepostGuidebookFileValues,
} from "./repost-form-values";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
}));

const STAFF_API = "/api/platform-ops/reposts";
const POSTER_API = "/api/v1/reposts";
const POSTER_ID = "poster-1";
const REPOST_PATH = `${STAFF_API}/repost-1`;
const READING_URL = `${REPOST_PATH}/reading`;
const EXPECTED_USER_HEADER = "x-expected-user-id";
const WEBSITE = "https://lomba.example.org/info";
const WAITING = "Membaca postingan. Ini bisa sampai satu menit.";
const WAITING_WITH_GUIDEBOOK = "Membaca postingan dan dokumen lomba. Ini bisa sampai tiga menit.";
const NOTHING_FOUND =
  "Tidak ada isian yang bisa diambil dari postingan ini. Isi kolomnya secara manual.";

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no layout, so it has no scrollIntoView, which the focus on a refused field calls.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const refusal = (status: number, code: string, message = "server text", fields?: string[]) =>
  jsonResponse(status, { error: { code, message, details: { fields } } });

const readingResultOf = (patch: Record<string, unknown> = {}) => ({
  proposal: { title: "Lomba Esai Nasional" },
  checks: [],
  notFilledIn: [],
  stagesWithYearToCheck: [],
  pricesOver: [],
  ranksNotInPrizes: [],
  imageCutOff: false,
  imagesSent: 0,
  leftOutImagePositions: [],
  documentRead: false,
  unreadGuidebooks: [],
  websiteRead: false,
  websiteSkipReason: null,
  ...patch,
});

const READ = () => jsonResponse(200, readingResultOf());
const SAVED = () => jsonResponse(200, { repost: { id: "repost-1" } });

const answerByUrl = (answers: Record<string, () => Response | Promise<Response>>) => {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const answer = answers[String(input)];
    if (!answer) throw new Error(`unexpected request to ${String(input)}`);
    return answer();
  });
};

const storedFile: RepostGuidebookFileValues = {
  id: "file-1",
  fileName: "panduan.pdf",
  uploadedAt: "2026-12-27T03:00:00.000Z",
  openPath: null,
};

const guidebookOf = (name: string, file: RepostGuidebookFileValues) => ({
  key: `guidebook-${file.id}`,
  name,
  url: "",
  file,
});

const VALUES_WITH_FILE_AND_WEBSITE: Partial<RepostFormValues> = {
  organizerWebsiteUrl: `  ${WEBSITE}  `,
  categories: [emptyRepostCabang("Satu"), emptyRepostCabang("Dua")],
  guidebooks: [guidebookOf("Dua", storedFile)],
};

const renderForm = (
  options: {
    values?: Partial<RepostFormValues>;
    status?: RepostFormStatus;
    poster?: RepostPoster;
  } = {},
) => {
  const { values = {}, status = "draft", poster } = options;
  return render(
    <UIPrimitivesProvider>
      <LanguageChangeQuestionProvider>
        <PageTransitionProvider>
          <RepostForm
            heading="Repost tersimpan"
            competitionId={status === "new" ? null : "repost-1"}
            status={status}
            initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: "Lomba Desain", ...values }}
            apiBasePath={poster ? POSTER_API : STAFF_API}
            listHref="/admin/reposts"
            editHrefBase="/admin/reposts"
            poster={poster}
          />
        </PageTransitionProvider>
      </LanguageChangeQuestionProvider>
    </UIPrimitivesProvider>,
  );
};

const openButton = () => screen.getByRole("button", { name: "Isian AI" });
const dialog = () => screen.getByRole("dialog", { name: "Isian AI" });
const inDialog = () => within(dialog());
const captionInput = () =>
  inDialog().getByLabelText(/^Keterangan postingan/) as HTMLTextAreaElement;
const startButton = () => inDialog().getByRole("button", { name: "Baca postingan" });
const cancelButton = () => inDialog().getByRole("button", { name: "Batal" });
const readingPanel = () => screen.findByRole("region", { name: "Hasil baca postingan" });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const openDialog = () => fireEvent.click(openButton());

const typeCaption = (caption: string) =>
  fireEvent.change(captionInput(), { target: { value: caption } });

const startReading = () => {
  openDialog();
  fireEvent.click(startButton());
};

const callsTo = (url: string) => fetchMock.mock.calls.filter(([input]) => String(input) === url);

const initOfCall = (url: string): RequestInit => {
  const [, init] = callsTo(url)[0] as [string, RequestInit];
  return init;
};

const bodyOfCall = (url: string): Record<string, unknown> =>
  JSON.parse(String(initOfCall(url).body));

const alsoReadLine = () => inDialog().getByText(/^Ikut dibaca:/).textContent;

describe("the Isian AI dialog", () => {
  it("opens from the heading of Tentang lomba with focus on the caption", async () => {
    renderForm();
    const heading = screen.getByRole("heading", { name: "Tentang lomba" });
    expect(heading.closest(".section-heading")?.contains(openButton())).toBe(true);
    expect(openButton().getAttribute("data-variant")).toBe("primary");

    openDialog();

    await waitFor(() => expect(document.activeElement).toBe(captionInput()));
    expect(cancelButton()).toBeTruthy();
    expect(startButton().getAttribute("data-variant")).toBe("primary");
    expect(dialog().querySelector('input[type="file"]')).toBeNull();
    expect(dialog().querySelector('input[type="url"]')).toBeNull();
  });

  it("says what else is read", () => {
    renderForm();
    openDialog();
    expect(alsoReadLine()).toBe("Ikut dibaca: gambar poster yang sudah diunggah.");
    cleanup();

    renderForm({ values: VALUES_WITH_FILE_AND_WEBSITE });
    openDialog();

    expect(alsoReadLine()).toBe(
      "Ikut dibaca: gambar poster yang sudah diunggah, dokumen lomba panduan.pdf, dan Situs penyelenggara.",
    );
  });

  it.each([
    ["staff", undefined],
    ["a poster", { expectedUserId: POSTER_ID, postAsOptions: [], lockedOrganizerName: null }],
  ])(
    "sends the caption, the guidebook file of the list and the website of the form: %s",
    async (_name, poster) => {
      const url = `${poster ? POSTER_API : STAFF_API}/repost-1/reading`;
      answerByUrl({ [url]: READ });
      renderForm({ values: VALUES_WITH_FILE_AND_WEBSITE, poster });

      openDialog();
      typeCaption("Lomba esai untuk mahasiswa");
      fireEvent.click(startButton());
      await readingPanel();

      expect(bodyOfCall(url)).toEqual({
        caption: "Lomba esai untuk mahasiswa",
        guidebookFiles: [{ fileId: "file-1", name: "Dua" }],
        websiteUrl: WEBSITE,
      });
      const headers = new Headers(initOfCall(url).headers);
      expect(headers.get(EXPECTED_USER_HEADER)).toBe(poster ? POSTER_ID : null);
    },
  );

  it("sends the source post link of the form, and says when people register on the post", async () => {
    const sourcePost = "https://www.instagram.com/p/contoh/";
    answerByUrl({
      [READING_URL]: () => jsonResponse(200, readingResultOf({ sourcePostNeeded: true })),
    });
    renderForm({ values: { originalPostUrl: ` ${sourcePost} ` } });

    startReading();
    const panel = await readingPanel();

    expect(bodyOfCall(READING_URL)).toEqual({ caption: "", sourcePostUrl: sourcePost });
    const line = within(panel).getByText(/^Pendaftaran lewat postingan ini\./);
    expect(line.textContent).toBe(
      'Pendaftaran lewat postingan ini. Isi "Tautan postingan sumber" lalu baca lagi, atau isi sendiri tautan pendaftarannya.',
    );
    expect(line.className).toBe("form-help");
  });

  it("opens the panel for a reading that brings only what could not be filled in", async () => {
    const notFilledIn = [{ field: "locationCity", value: "Jakarta", cabangTitle: null }];
    answerByUrl({
      [READING_URL]: () => jsonResponse(200, readingResultOf({ proposal: {}, notFilledIn })),
    });
    renderForm({});

    startReading();
    const panel = await readingPanel();

    expect(within(panel).getByText("Tidak bisa diisi otomatis")).toBeTruthy();
    expect(within(panel).getByText("Tempat: Jakarta")).toBeTruthy();
  });

  it("keeps the event dates of a cabang that Pakai takes over from a reading", async () => {
    const answer = {
      competition_name: "Lomba Desain",
      cabang: [
        {
          competition_title: "Satu",
          registration_close: { day: 20, month: 1, year: 2027 },
          fee_state: "free",
          fee_waves: [],
        },
      ],
    };
    const proposal = buildProposal(answer, { year: 2026, month: 12 });
    answerByUrl({ [READING_URL]: () => jsonResponse(200, readingResultOf({ proposal })) });
    const held = {
      ...emptyRepostCabang("Satu"),
      eventStartDate: "2027-02-10",
      eventEndDate: "2027-02-12",
    };
    renderForm({ values: { categories: [held] } });

    startReading();
    const panel = await readingPanel();
    fireEvent.click(within(panel).getByRole("checkbox", { name: "Detail lomba" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    expect(screen.getByDisplayValue("2027-01-20")).toBeTruthy();
    expect(screen.getByText("Pelaksanaan: 10 Februari 2027 sampai 12 Februari 2027")).toBeTruthy();
  });

  it("sends the caption alone when there is no file and the website is blank", async () => {
    answerByUrl({ [READING_URL]: READ });
    renderForm({ values: { organizerWebsiteUrl: "   " } });

    startReading();
    await readingPanel();

    expect(bodyOfCall(READING_URL)).toEqual({ caption: "" });
  });

  it("shows the wait in the dialog", async () => {
    let answerReading: (response: Response) => void = () => {};
    answerByUrl({
      [READING_URL]: () => new Promise<Response>((resolve) => (answerReading = resolve)),
    });
    renderForm();

    startReading();

    const status = await screen.findByText(WAITING);
    expect(status.closest("[role=status]")).toBeTruthy();
    expect(startButton().getAttribute("aria-busy")).toBe("true");
    expect(captionInput().disabled).toBe(true);
    fireEvent.click(cancelButton());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog()).toBeTruthy();

    await act(async () => answerReading(refusal(502, "repost_reading_failed")));

    expect(screen.queryByText(WAITING)).toBeNull();
    expect(startButton().getAttribute("aria-busy")).toBeNull();
    expect(captionInput().disabled).toBe(false);
    fireEvent.click(cancelButton());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each<[string, () => Response | Promise<Response>, string]>([
    [
      "a failed reading",
      () => refusal(502, "repost_reading_failed"),
      "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
    ],
    [
      "a rate limit",
      () =>
        jsonResponse(
          429,
          { error: { code: "repost_reading_rate_limited" } },
          { "Retry-After": "1500" },
        ),
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 25 menit.",
    ],
    [
      "a refused website",
      () => refusal(400, "repost_invalid_value", "Alamat ditolak.", ["websiteUrl"]),
      "Situs penyelenggara: Alamat ditolak.",
    ],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("offline")),
      "Gagal mengirim permintaan karena gangguan koneksi.",
    ],
  ])("keeps the dialog and the caption after a refusal: %s", async (_name, answer, sentence) => {
    answerByUrl({ [READING_URL]: answer });
    renderForm();

    openDialog();
    typeCaption("Keterangan yang ditempel");
    fireEvent.click(startButton());

    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
    expect(captionInput().value).toBe("Keterangan yang ditempel");
    expect(screen.queryByRole("region", { name: "Hasil baca postingan" })).toBeNull();
  });

  it.each(["Abaikan", "Pakai"])(
    "opens the panel after the dialog and gives it focus, and %s gives focus back",
    async (decision) => {
      answerByUrl({ [READING_URL]: READ });
      renderForm({ values: { title: "" } });
      openButton().focus();

      startReading();
      const panel = await readingPanel();

      expect(screen.queryByRole("dialog")).toBeNull();
      const heading = within(panel).getByRole("heading", { name: "Hasil baca postingan" });
      expect(document.activeElement).toBe(heading);
      fireEvent.click(within(panel).getByRole("button", { name: decision }));
      expect(document.activeElement).toBe(openButton());
    },
  );

  it("closes an open panel when Isian AI is pressed again", async () => {
    answerByUrl({ [READING_URL]: READ });
    renderForm();
    startReading();
    await readingPanel();

    openDialog();

    expect(screen.queryByRole("region", { name: "Hasil baca postingan" })).toBeNull();
  });

  it.each([
    [null, NOTHING_FOUND],
    ["website_unreachable", `${NOTHING_FOUND} Situs tidak terbaca: halaman tidak bisa dibuka.`],
  ])(
    "closes with a notice when nothing was found, with the skip reason %s",
    async (websiteSkipReason, notice) => {
      answerByUrl({
        [READING_URL]: () =>
          jsonResponse(200, readingResultOf({ proposal: {}, websiteSkipReason })),
      });
      renderForm();

      startReading();

      expect(await screen.findByText(notice)).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByRole("region", { name: "Hasil baca postingan" })).toBeNull();
    },
  );

  it("says why when the draft cannot be made", async () => {
    answerByUrl({
      [STAFF_API]: () =>
        jsonResponse(409, {
          error: {
            code: "repost_link_exists",
            message: "x",
            details: { listingPath: "/competitions/info-lomba/lomba-ada" },
          },
        }),
    });
    renderForm({ status: "new" });

    startReading();

    expect((await inDialog().findByRole("alert")).textContent).toBe(
      "Draf repost belum bisa dibuat. Tekan Batal, lalu lihat pesan di formulir.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(cancelButton());
    expect(screen.getByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy();
  });

  it("keeps the caption for the next opening and never saves it", async () => {
    answerByUrl({ [REPOST_PATH]: SAVED });
    renderForm();
    openDialog();
    typeCaption("Keterangan yang ditempel");
    fireEvent.click(cancelButton());

    openDialog();
    expect(captionInput().value).toBe("Keterangan yang ditempel");
    fireEvent.click(cancelButton());
    press("Simpan");

    await waitFor(() => expect(callsTo(REPOST_PATH)).toHaveLength(1));
    expect(bodyOfCall(REPOST_PATH)).not.toHaveProperty("caption");
  });

  it("submits no save", async () => {
    answerByUrl({ [READING_URL]: READ });
    renderForm();
    openDialog();

    fireEvent.submit(dialog().querySelector("form")!);
    await readingPanel();

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([READING_URL]);
  });
});

const fileNamed = (id: string, fileName: string): RepostGuidebookFileValues => ({
  ...storedFile,
  id,
  fileName,
});

const listOfFiles = (fileNames: string[]): Partial<RepostFormValues> => ({
  guidebooks: fileNames.map((fileName, at) => guidebookOf("", fileNamed(`file-${at}`, fileName))),
});

const DEBATE_AND_ESSAY: Partial<RepostFormValues> = {
  categories: [emptyRepostCabang("Debat"), emptyRepostCabang("Esai")],
  guidebooks: [
    guidebookOf("Debat", fileNamed("file-debat", "debat.pdf")),
    guidebookOf("Esai", fileNamed("file-esai", "esai.pdf")),
  ],
};

const UNNAMED_FILE: Partial<RepostFormValues> = {
  guidebooks: [guidebookOf("", fileNamed("file-esai", "esai.pdf"))],
};

const NOT_PRINTED = { day: 0, month: 0, year: 0 };

// The proposal of a reading that found these cabang, built by the production proposal code.
const proposalOfCabang = (names: string[], namedFileIds: string[] = []) => {
  const cabang = names.map((name) => ({
    competition_title: name,
    registration_link: "",
    contacts: [],
    location_type: "online",
    city: "",
    registration_open: NOT_PRINTED,
    registration_close: NOT_PRINTED,
    registration_close_time: "",
    event_start: NOT_PRINTED,
    event_end: NOT_PRINTED,
    result_date: NOT_PRINTED,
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
  }));
  const answer = {
    competition_name: "Lomba Contoh Nasional",
    organizer_name: "",
    source_account: "",
    organizer_website: "",
    cabang,
    guidebooks: namedFileIds.map((_fileId, at) => `${names[at]} | file ${at + 1}`),
    reading_checks: [],
  };
  return buildProposal(answer, calendarMonthInWib(new Date()), namedFileIds);
};

const unreadResult = (unreadGuidebooks: UnreadGuidebook[], patch: Record<string, unknown> = {}) =>
  jsonResponse(200, readingResultOf({ unreadGuidebooks, ...patch }));

describe("the guidebook files of the list", () => {
  it("sends every file with the name its field holds now, in the order of the list", async () => {
    answerByUrl({ [READING_URL]: READ });
    renderForm({ values: DEBATE_AND_ESSAY });
    fireEvent.change(document.getElementById("repost-guidebooks-0-name")!, {
      target: { value: "Debat Bahasa" },
    });

    startReading();
    await readingPanel();

    expect(bodyOfCall(READING_URL)).toEqual({
      caption: "",
      guidebookFiles: [
        { fileId: "file-debat", name: "Debat Bahasa" },
        { fileId: "file-esai", name: "Esai" },
      ],
    });
  });

  it.each<[string, string[], string]>([
    ["one file", ["a.pdf"], "gambar poster yang sudah diunggah dan dokumen lomba a.pdf"],
    [
      "two files",
      ["a.pdf", "b.pdf"],
      "gambar poster yang sudah diunggah, dokumen lomba a.pdf, dan dokumen lomba b.pdf",
    ],
    [
      "three files",
      ["a.pdf", "b.pdf", "c.pdf"],
      "gambar poster yang sudah diunggah, dokumen lomba a.pdf, dokumen lomba b.pdf, dan dokumen lomba c.pdf",
    ],
    [
      "four files",
      ["a.pdf", "b.pdf", "c.pdf", "d.pdf"],
      "gambar poster yang sudah diunggah dan 4 dokumen lomba",
    ],
  ])("names what else is read with %s", (_name, fileNames, list) => {
    renderForm({ values: listOfFiles(fileNames) });

    openDialog();

    expect(alsoReadLine()).toBe(`Ikut dibaca: ${list}.`);
  });

  it("names the guidebooks that were not read in the panel, one with no name by its file", async () => {
    const unread = [
      { position: 0, title: "Debat" },
      { position: 1, title: "" },
    ];
    answerByUrl({ [READING_URL]: () => unreadResult(unread) });
    renderForm({ values: DEBATE_AND_ESSAY });

    startReading();
    const panel = await readingPanel();

    const line = within(panel).getByText(/^Dokumen lomba yang tidak terbaca:/);
    expect(line.textContent).toBe(
      "Dokumen lomba yang tidak terbaca: Debat dan esai.pdf. Isi datanya sendiri.",
    );
    expect(line.className).toBe("form-help");
  });

  it("names a guidebook with no name the same way in the notice when nothing was found", async () => {
    const unread = [{ position: 0, title: "" }];
    answerByUrl({ [READING_URL]: () => unreadResult(unread, { proposal: {} }) });
    renderForm({ values: UNNAMED_FILE });

    startReading();

    const notice = `${NOTHING_FOUND} Dokumen lomba yang tidak terbaca: esai.pdf. Isi datanya sendiri.`;
    expect(await screen.findByText(notice)).toBeTruthy();
  });

  it("shows no such line when every guidebook was read", async () => {
    answerByUrl({ [READING_URL]: READ });
    renderForm({ values: DEBATE_AND_ESSAY });

    startReading();
    const panel = await readingPanel();

    expect(within(panel).queryByText(/tidak terbaca/)).toBeNull();
  });

  it("names them in the notice when nothing else was found", async () => {
    const unread = [{ position: 0, title: "Debat" }];
    const patch = { proposal: {}, websiteSkipReason: "website_unreachable" };
    answerByUrl({ [READING_URL]: () => unreadResult(unread, patch) });
    renderForm({ values: DEBATE_AND_ESSAY });

    startReading();

    const notice = `${NOTHING_FOUND} Dokumen lomba yang tidak terbaca: Debat. Isi datanya sendiri. Situs tidak terbaca: halaman tidak bisa dibuka.`;
    expect(await screen.findByText(notice)).toBeTruthy();
  });

  it.each<[string, string[], string[]]>([
    ["names the files for other cabang", ["Esai Baru", "Debat Baru"], ["file-esai", "file-debat"]],
    ["leaves a cabang out", ["Esai"], ["file-esai"]],
  ])(
    "leaves the list as it was after Pakai when the answer %s",
    async (_name, cabangNames, namedFileIds) => {
      const proposal = proposalOfCabang(cabangNames, namedFileIds);
      answerByUrl({
        [READING_URL]: () => jsonResponse(200, readingResultOf({ proposal })),
        [REPOST_PATH]: SAVED,
      });
      renderForm({ values: DEBATE_AND_ESSAY });
      startReading();
      const panel = await readingPanel();
      for (const row of within(panel).getAllByRole("checkbox")) {
        if (!(row as HTMLInputElement).checked) fireEvent.click(row);
      }

      fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));
      press("Simpan");

      await waitFor(() => expect(callsTo(REPOST_PATH)).toHaveLength(1));
      const { guidebooks, categories } = bodyOfCall(REPOST_PATH) as {
        guidebooks: unknown;
        categories: { title: string }[];
      };
      expect(categories.map((cabang) => cabang.title)).toEqual(cabangNames);
      expect(guidebooks).toEqual([
        { name: "Debat", url: null, fileId: "file-debat" },
        { name: "Esai", url: null, fileId: "file-esai" },
      ]);
    },
  );

  it("keeps a file whose upload ends after Pakai replaced the cabang", async () => {
    let answerGrant: (response: Response) => void = () => {};
    const uploadUrl = "https://storage.example/guidebook";
    const proposal = proposalOfCabang(["Esai"]);
    answerStorageUploadsWithFetch();
    answerByUrl({
      [`${REPOST_PATH}/guidebook-upload-url`]: () =>
        new Promise<Response>((resolve) => (answerGrant = resolve)),
      [uploadUrl]: () => new Response(null, { status: 200 }),
      [`${REPOST_PATH}/guidebook-files`]: () =>
        jsonResponse(201, {
          file: { id: "file-late", fileName: "susulan.pdf", uploadedAt: storedFile.uploadedAt },
        }),
      [READING_URL]: () => jsonResponse(200, readingResultOf({ proposal })),
    });
    renderForm();
    const chosen = new File([new Uint8Array(10)], "susulan.pdf", { type: "application/pdf" });
    const fileInput = document.getElementById("repost-guidebooks-upload-input")!;
    fireEvent.change(fileInput, { target: { files: [chosen] } });
    startReading();
    const panel = await readingPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "Pakai" }));

    await act(async () =>
      answerGrant(jsonResponse(201, { uploadUrl, fileKey: "guidebook/key-1.pdf" })),
    );

    expect(await screen.findByText("susulan.pdf")).toBeTruthy();
  });

  it.each<[string, Partial<RepostFormValues> | undefined, string]>([
    ["with a guidebook", DEBATE_AND_ESSAY, WAITING_WITH_GUIDEBOOK],
    ["without one", undefined, WAITING],
  ])("says how long a reading %s can take", async (_name, values, waitingLine) => {
    let answerReading: (response: Response) => void = () => {};
    answerByUrl({
      [READING_URL]: () => new Promise<Response>((resolve) => (answerReading = resolve)),
    });
    renderForm({ values });

    startReading();

    expect(await screen.findByText(waitingLine)).toBeTruthy();
    await act(async () => answerReading(READ()));
  });
});
