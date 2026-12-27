// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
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
  imageCutOff: false,
  imagesSent: 0,
  leftOutImagePositions: [],
  documentRead: false,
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

const VALUES_WITH_FILE_AND_WEBSITE: Partial<RepostFormValues> = {
  organizerWebsiteUrl: `  ${WEBSITE}  `,
  categories: [
    emptyRepostCabang("Satu"),
    { ...emptyRepostCabang("Dua"), guidebookFile: storedFile },
  ],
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
    expect(openButton().getAttribute("data-variant")).toBe("outline");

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
      "Ikut dibaca: gambar poster yang sudah diunggah, buku panduan panduan.pdf, dan Situs penyelenggara.",
    );
  });

  it.each([
    ["staff", undefined],
    ["a poster", { expectedUserId: POSTER_ID, postAsOptions: [], lockedOrganizerName: null }],
  ])(
    "sends the caption, the first guidebook file and the website of the form: %s",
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
        guidebookFileId: "file-1",
        websiteUrl: WEBSITE,
      });
      const headers = new Headers(initOfCall(url).headers);
      expect(headers.get(EXPECTED_USER_HEADER)).toBe(poster ? POSTER_ID : null);
    },
  );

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
