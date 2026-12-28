// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { stubStorageUploads, type FakeStorageUpload } from "@/test/fake-storage-upload";
import { RepostForm, type RepostFormStatus, type RepostPoster } from "./repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostCabangValues,
  type RepostGuidebookFileValues,
} from "./repost-form-values";

const routerPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
}));

const STAFF_API = "/api/platform-ops/reposts";
const POSTER_API = "/api/v1/reposts";
const POSTER_ID = "poster-1";
const REPOST_PATH = `${STAFF_API}/repost-1`;
const UPLOAD_URL = "https://storage.example/guidebook";
const EXPECTED_USER_HEADER = "x-expected-user-id";
const PDF_TYPE = "application/pdf";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_BYTES = 10 * 1024 * 1024;
const UPLOAD_NAME = "Unggah berkas buku panduan";

const fetchMock = vi.fn();
let uploads: FakeStorageUpload[] = [];

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  uploads = stubStorageUploads();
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

const refusal = (status: number, code: string, message: string, fields?: string[]) =>
  jsonResponse(status, { error: { code, message, details: { fields } } });

const UPLOAD = () =>
  jsonResponse(201, { uploadUrl: UPLOAD_URL, fileKey: "guidebook/key-1.pdf", expiresAt: "x" });

const ATTACH = () =>
  jsonResponse(201, {
    file: {
      id: "file-1",
      fileName: "panduan.pdf",
      contentType: PDF_TYPE,
      byteSize: 1234,
      uploadedAt: "2026-12-27T03:00:00.000Z",
    },
  });

const SAVED = () => jsonResponse(200, { repost: { id: "repost-1" } });

type Answers = Record<string, () => Response | Promise<Response>>;

const uploadAnswers = (repostPath: string): Answers => ({
  [`${repostPath}/guidebook-upload-url`]: UPLOAD,
  [`${repostPath}/guidebook-files`]: ATTACH,
  [repostPath]: SAVED,
});

const answerByUrl = (answers: Answers) => {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const answer = answers[String(input)];
    if (!answer) throw new Error(`unexpected request to ${String(input)}`);
    return answer();
  });
};

const storedFile: RepostGuidebookFileValues = {
  id: "file-old",
  fileName: "lama.pdf",
  uploadedAt: "2026-12-26T03:00:00.000Z",
  openPath: "/competitions/info-lomba/lomba/guidebook/file-old",
};

const cabangWith = (patch: Partial<RepostCabangValues>): RepostCabangValues => ({
  ...emptyRepostCabang(),
  ...patch,
});

const renderForm = (
  options: {
    categories?: RepostCabangValues[];
    status?: RepostFormStatus;
    poster?: RepostPoster;
  } = {},
) => {
  const { categories = [emptyRepostCabang()], status = "draft", poster } = options;
  return render(
    <UIPrimitivesProvider>
      <LanguageChangeQuestionProvider>
        <PageTransitionProvider>
          <RepostForm
            heading="Repost tersimpan"
            competitionId={status === "new" ? null : "repost-1"}
            status={status}
            initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: "Lomba Desain", categories }}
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

const guidebookInput = (position = 0) =>
  document.getElementById(
    `repost-categories-${position}-guidebookFileId-input`,
  ) as HTMLInputElement;

const chooseFile = (file: File, position = 0) =>
  fireEvent.change(guidebookInput(position), { target: { files: [file] } });

const fileOfSize = (name: string, type: string, sizeBytes: number) =>
  new File([new Uint8Array(sizeBytes)], name, { type });

const guidebookPdf = () => fileOfSize("panduan.pdf", PDF_TYPE, 1234);

const uploadButton = () => screen.getByRole("button", { name: UPLOAD_NAME });

const fileRows = () => Array.from(document.querySelectorAll(".file-row"));

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const sentUpload = async (index = 0): Promise<FakeStorageUpload> => {
  await waitFor(() => expect(uploads.length).toBeGreaterThan(index));
  return uploads[index]!;
};

const answerUpload = async (status: number, index = 0) => {
  const upload = await sentUpload(index);
  await act(async () => upload.answer(status));
};

const callsTo = (url: string) => fetchMock.mock.calls.filter(([input]) => String(input) === url);

const bodyOfCall = (url: string, index = 0): Record<string, unknown> => {
  const [, init] = callsTo(url)[index] as [string, RequestInit];
  return JSON.parse(String(init.body));
};

const expectedUserOfCall = (url: string): string | null => {
  const [, init] = callsTo(url)[0] as [string, RequestInit];
  return new Headers(init.headers).get(EXPECTED_USER_HEADER);
};

type SentCabang = { title: string; guidebookFileId: string | null };

const savedCabang = async (saveNumber = 1, repostPath = REPOST_PATH): Promise<SentCabang[]> => {
  press("Simpan");
  await waitFor(() => expect(callsTo(repostPath)).toHaveLength(saveNumber));
  const body = bodyOfCall(repostPath, saveNumber - 1);
  return body.categories as SentCabang[];
};

const savedIds = async (saveNumber = 1): Promise<Array<string | null>> => {
  const cabang = await savedCabang(saveNumber);
  return cabang.map((entry) => entry.guidebookFileId);
};

describe("the guidebook file of a cabang", () => {
  it("uploads a chosen file, attaches it and sends its id with Simpan", async () => {
    answerByUrl(uploadAnswers(REPOST_PATH));
    renderForm();
    const file = guidebookPdf();

    chooseFile(file);

    const upload = await sentUpload();
    expect(bodyOfCall(`${REPOST_PATH}/guidebook-upload-url`)).toEqual({
      mimeType: PDF_TYPE,
      sizeBytes: 1234,
    });
    expect(upload.method).toBe("PUT");
    expect(upload.url).toBe(UPLOAD_URL);
    expect(upload.headers["Content-Type"]).toBe(PDF_TYPE);
    expect(upload.body).toBe(file);
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);

    await answerUpload(200);

    expect(await screen.findByText("panduan.pdf")).toBeTruthy();
    expect(bodyOfCall(`${REPOST_PATH}/guidebook-files`)).toEqual({
      fileKey: "guidebook/key-1.pdf",
      fileName: "panduan.pdf",
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
    await waitFor(() => expect(fileRows()[0]!.textContent).toContain("Diunggah 27 Des 2026"));
    expect(screen.queryByRole("link", { name: "Lihat berkas buku panduan" })).toBeNull();
    expect(await savedIds()).toEqual(["file-1"]);
  });

  const WRONG_TYPE = "Dokumen harus berupa PDF atau DOCX.";

  it.each([
    ["foto.png", "image/png", 10, WRONG_TYPE],
    ["catatan.txt", "", 10, WRONG_TYPE],
    ["panduan.pdf", PDF_TYPE, MAX_BYTES + 1, "Ukuran dokumen melebihi 10 MB."],
  ])(
    "refuses a file of another type or size before any request: %s",
    async (fileName, type, sizeBytes, sentence) => {
      // Every call is answered, so an upload that does start runs to its end.
      stubStorageUploads((upload) => upload.answer(200));
      answerByUrl(uploadAnswers(REPOST_PATH));
      renderForm();

      chooseFile(fileOfSize(fileName, type, sizeBytes));
      await waitFor(() => expect(uploadButton().getAttribute("aria-busy")).toBeNull());

      const shown = screen.queryByRole("alert")?.textContent;
      expect({ requests: fetchMock.mock.calls.length, shown }).toEqual({
        requests: 0,
        shown: sentence,
      });
    },
  );

  it.each([
    ["a PDF of exactly 10 MB", "panduan.pdf", PDF_TYPE, MAX_BYTES],
    ["a DOCX", "info.docx", DOCX_TYPE, 10],
  ])("accepts %s", async (_name, fileName, type, sizeBytes) => {
    answerByUrl({ [`${REPOST_PATH}/guidebook-upload-url`]: () => new Promise<Response>(() => {}) });
    renderForm();

    chooseFile(fileOfSize(fileName, type, sizeBytes));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["info-lomba.PDF", PDF_TYPE],
    ["info-lomba.Docx", DOCX_TYPE],
  ])("gives a typeless file the type its extension names: %s", async (fileName, mimeType) => {
    answerByUrl(uploadAnswers(REPOST_PATH));
    renderForm();

    chooseFile(fileOfSize(fileName, "", 20));

    const upload = await sentUpload();
    expect(bodyOfCall(`${REPOST_PATH}/guidebook-upload-url`)).toEqual({ mimeType, sizeBytes: 20 });
    expect(upload.headers["Content-Type"]).toBe(mimeType);
  });

  it.each([
    ["a poster", { expectedUserId: POSTER_ID, postAsOptions: [], lockedOrganizerName: null }],
    ["staff", undefined],
  ])(
    "carries the session match header on both calls of a poster and on none of staff, and never on the put: %s",
    async (_name, poster) => {
      const repostPath = `${poster ? POSTER_API : STAFF_API}/repost-1`;
      answerByUrl(uploadAnswers(repostPath));
      renderForm({ poster });

      chooseFile(guidebookPdf());
      const upload = await sentUpload();
      await answerUpload(200);
      await screen.findByText("panduan.pdf");

      const expectedUser = poster ? POSTER_ID : null;
      expect(expectedUserOfCall(`${repostPath}/guidebook-upload-url`)).toBe(expectedUser);
      expect(expectedUserOfCall(`${repostPath}/guidebook-files`)).toBe(expectedUser);
      expect(upload.headers).toEqual({ "Content-Type": PDF_TYPE });
    },
  );

  const LOCKED = "Kolom ini hanya bisa diubah oleh tim Lombakita.";
  const UNSENT = "Gagal mengirim permintaan karena gangguan koneksi.";
  const UPLOAD_FAILED = "Buku panduan gagal diunggah. Coba lagi.";

  type Failure = {
    answers?: Answers;
    endUpload?: (upload: FakeStorageUpload) => void;
    sentence: string;
  };

  it.each<[string, Failure]>([
    [
      "a refused grant",
      {
        answers: {
          [`${REPOST_PATH}/guidebook-upload-url`]: () =>
            refusal(409, "repost_field_locked", LOCKED),
        },
        sentence: LOCKED,
      },
    ],
    [
      "a rate limited grant",
      {
        answers: {
          [`${REPOST_PATH}/guidebook-upload-url`]: () =>
            jsonResponse(429, { error: { code: "rate_limited" } }, { "Retry-After": "90" }),
        },
        sentence: "Terlalu banyak permintaan. Coba lagi dalam 2 menit.",
      },
    ],
    ["a refused put", { endUpload: (upload) => upload.answer(403), sentence: UPLOAD_FAILED }],
    [
      "a broken connection of the put",
      { endUpload: (upload) => upload.breakConnection(), sentence: UNSENT },
    ],
    [
      "a refused attach",
      {
        answers: {
          [`${REPOST_PATH}/guidebook-files`]: () =>
            refusal(400, "repost_invalid_value", "Berkas belum selesai diunggah."),
        },
        endUpload: (upload) => upload.answer(200),
        sentence: "Berkas belum selesai diunggah.",
      },
    ],
    [
      "a broken connection of the grant",
      {
        answers: {
          [`${REPOST_PATH}/guidebook-upload-url`]: () => Promise.reject(new TypeError("offline")),
        },
        sentence: UNSENT,
      },
    ],
  ])("keeps the file that was there when an upload fails: %s", async (_name, failure) => {
    answerByUrl({ ...uploadAnswers(REPOST_PATH), ...failure.answers });
    renderForm({ categories: [cabangWith({ guidebookFile: storedFile })] });
    const grantUrl = `${REPOST_PATH}/guidebook-upload-url`;

    chooseFile(guidebookPdf());
    if (failure.endUpload) {
      const upload = await sentUpload();
      await act(async () => failure.endUpload!(upload));
    }

    const error = await screen.findByRole("alert");
    expect(error.textContent).toBe(failure.sentence);
    expect(uploadButton().getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(await savedIds()).toEqual(["file-old"]);
    expect(fileRows()[0]!.textContent).toContain("lama.pdf");
    expect(guidebookInput().value).toBe("");

    chooseFile(guidebookPdf());
    await waitFor(() => expect(callsTo(grantUrl)).toHaveLength(2));
  });

  const twoCabang = () => [emptyRepostCabang("Satu"), emptyRepostCabang("Dua")];

  it("lands on its cabang after the cabang were moved", async () => {
    answerByUrl(uploadAnswers(REPOST_PATH));
    renderForm({ categories: twoCabang() });

    chooseFile(guidebookPdf());
    await sentUpload();
    press("Geser cabang ke kanan");
    await answerUpload(200);
    await screen.findByText("panduan.pdf");

    const cabang = await savedCabang();
    expect(cabang.map((entry) => [entry.title, entry.guidebookFileId])).toEqual([
      ["Dua", null],
      ["Satu", "file-1"],
    ]);
  });

  it("is dropped when its cabang was removed meanwhile", async () => {
    answerByUrl(uploadAnswers(REPOST_PATH));
    renderForm({ categories: twoCabang() });

    chooseFile(guidebookPdf());
    await sentUpload();
    press("Hapus cabang 1");
    const confirmation = within(screen.getByRole("alertdialog"));
    fireEvent.click(confirmation.getByRole("button", { name: "Hapus cabang" }));
    await answerUpload(200);
    await waitFor(() => expect(callsTo(`${REPOST_PATH}/guidebook-files`)).toHaveLength(1));

    const message =
      "Berkas panduan.pdf tidak tersimpan karena cabangnya sudah berubah. Unggah lagi di cabang yang benar.";
    expect(await screen.findByText(message)).toBeTruthy();
    expect(await savedIds()).toEqual([null]);
  });

  it("a new form creates its draft for the first file", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    answerByUrl({
      ...uploadAnswers(REPOST_PATH),
      [STAFF_API]: () => jsonResponse(201, { repost: { id: "repost-1" } }),
    });
    renderForm({ status: "new" });

    chooseFile(guidebookPdf());
    await answerUpload(200);
    await screen.findByText("panduan.pdf");

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      STAFF_API,
      `${REPOST_PATH}/guidebook-upload-url`,
      `${REPOST_PATH}/guidebook-files`,
    ]);
    expect(replaceState).toHaveBeenCalledWith(null, "", "/admin/reposts/repost-1");
  });

  it("says nothing at the file when the draft is refused", async () => {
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

    chooseFile(guidebookPdf());

    expect(await screen.findByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy();
    await waitFor(() => expect(uploadButton().getAttribute("aria-busy")).toBeNull());
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(uploadButton().getAttribute("aria-describedby")?.split(" ")).toHaveLength(1);
    expect(uploads).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("opens a stored file and takes it off the cabang", async () => {
    answerByUrl(uploadAnswers(REPOST_PATH));
    renderForm({ categories: [cabangWith({ guidebookFile: storedFile })] });

    const view = screen.getByRole("link", { name: "Lihat berkas buku panduan" });
    expect(view.getAttribute("href")).toBe(storedFile.openPath);
    expect(view.getAttribute("target")).toBe("_blank");
    expect(view.getAttribute("rel")).toBe("noopener noreferrer");

    press("Hapus berkas buku panduan");

    expect(fileRows()).toHaveLength(0);
    expect(document.activeElement).toBe(uploadButton());
    expect(await savedIds()).toEqual([null]);
  });

  it("a file is an unsaved change", async () => {
    answerByUrl(uploadAnswers(REPOST_PATH));
    renderForm({ status: "published" });

    chooseFile(guidebookPdf());
    await answerUpload(200);
    await screen.findByText("panduan.pdf");
    press("Kembali ke daftar repost");

    expect(
      within(screen.getByRole("alertdialog")).getByText("Keluar tanpa menyimpan?"),
    ).toBeTruthy();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("a file clears the message that a cabang needs a source", async () => {
    answerByUrl({
      ...uploadAnswers(REPOST_PATH),
      [`${REPOST_PATH}/publish`]: () =>
        refusal(400, "repost_publish_incomplete", "Lengkapi isian yang wajib diisi.", [
          "categories.0.registrationUrl",
        ]),
    });
    renderForm();
    const signUpError = () => document.getElementById("repost-categories-0-registrationUrl-error");
    press("Tayangkan");
    await waitFor(() =>
      expect(signUpError()?.textContent).toBe("Isi tautan pendaftaran atau cara mendaftar."),
    );

    chooseFile(guidebookPdf());
    await answerUpload(200);

    await screen.findByText("panduan.pdf");
    expect(signUpError()).toBeNull();
  });

  it("a save without the file on its way does not lose it", async () => {
    answerByUrl(uploadAnswers(REPOST_PATH));
    renderForm();

    chooseFile(guidebookPdf());
    await sentUpload();
    expect(await savedIds()).toEqual([null]);
    await screen.findByText("Repost tersimpan.");

    await answerUpload(200);
    await screen.findByText("panduan.pdf");

    expect(await savedIds(2)).toEqual(["file-1"]);
  });

  it("shows a refused file id at its control", async () => {
    const sentence = "Berkas buku panduan tidak ditemukan pada repost ini.";
    answerByUrl({
      [REPOST_PATH]: () =>
        refusal(400, "repost_invalid_value", sentence, ["categories.0.guidebookFileId"]),
    });
    renderForm({ categories: [cabangWith({ guidebookFile: storedFile })] });

    press("Simpan");

    const error = await waitFor(() => {
      const found = document.getElementById("repost-categories-0-guidebookFileId-error");
      expect(found?.textContent).toBe(sentence);
      return found!;
    });
    expect(uploadButton().getAttribute("aria-invalid")).toBe("true");
    expect(uploadButton().getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    await waitFor(() => expect(document.activeElement).toBe(uploadButton()));
  });
});
