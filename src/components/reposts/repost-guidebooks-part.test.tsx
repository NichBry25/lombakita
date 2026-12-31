// @vitest-environment jsdom
//
// The guidebooks of a repost, in the form that sends them, on a page of each language.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { stubStorageUploads, type FakeStorageUpload } from "@/test/fake-storage-upload";
import { RepostForm, type RepostFormStatus, type RepostPoster } from "./repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  newGuidebookKey,
  type RepostGuidebookFileValues,
  type RepostGuidebookValues,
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
const GRANT_URL = `${REPOST_PATH}/guidebook-upload-url`;
const ATTACH_URL = `${REPOST_PATH}/guidebook-files`;
const UPLOAD_URL = "https://storage.example/guidebook";
const EXPECTED_USER_HEADER = "x-expected-user-id";
const PDF_TYPE = "application/pdf";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_BYTES = 10 * 1024 * 1024;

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

const uploadAnswers = (repostPath = REPOST_PATH): Answers => ({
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

const linkEntry = (name: string, url: string): RepostGuidebookValues => ({
  key: newGuidebookKey(),
  name,
  url,
  file: null,
});

const fileEntry = (name: string, file = storedFile): RepostGuidebookValues => ({
  key: newGuidebookKey(),
  name,
  url: "",
  file,
});

const links = (count: number): RepostGuidebookValues[] =>
  Array.from({ length: count }, (_, at) => linkEntry("", `https://contoh.example/${at}`));

const renderForm = (
  options: {
    guidebooks?: RepostGuidebookValues[];
    status?: RepostFormStatus;
    poster?: RepostPoster;
    language?: AppLanguage;
  } = {},
) => {
  const { guidebooks = [], status = "draft", poster, language = "id" } = options;
  return render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <RepostForm
              heading="Repost tersimpan"
              competitionId={status === "new" ? null : "repost-1"}
              status={status}
              initialValues={{
                ...EMPTY_REPOST_FORM_VALUES,
                title: "Lomba Desain",
                categories: [emptyRepostCabang()],
                guidebooks,
              }}
              apiBasePath={poster ? POSTER_API : STAFF_API}
              listHref="/admin/reposts"
              editHrefBase="/admin/reposts"
              poster={poster}
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const part = () =>
  within(document.getElementById("repost-guidebooks-heading")!.closest("section")!);

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));
const uploadButton = () => button("Berkas");
const addLinkButton = () => button("Tautan");

const fieldById = (id: string) => document.getElementById(id) as HTMLInputElement;
const nameInput = (position: number) => fieldById(`repost-guidebooks-${position}-name`);
const urlInput = (position: number) => fieldById(`repost-guidebooks-${position}-url`);
const type = (input: HTMLInputElement, value: string) =>
  fireEvent.change(input, { target: { value } });

const counterText = () => part().getByText(/^\d+\/10$/).textContent;

const fileRows = () => Array.from(document.querySelectorAll(".file-row"));
const fileInput = () => fieldById("repost-guidebooks-upload-input");

const fileOfSize = (name: string, type: string, sizeBytes: number) =>
  new File([new Uint8Array(sizeBytes)], name, { type });

const guidebookPdf = () => fileOfSize("panduan.pdf", PDF_TYPE, 1234);

const chooseFile = (file: File = guidebookPdf()) =>
  fireEvent.change(fileInput(), { target: { files: [file] } });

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

const savedGuidebooks = async (saveNumber = 1): Promise<unknown> => {
  press("Simpan");
  await waitFor(() => expect(callsTo(REPOST_PATH)).toHaveLength(saveNumber));
  return bodyOfCall(REPOST_PATH, saveNumber - 1).guidebooks;
};

const sentFile = (name: string, fileId: string) => ({ name, url: null, fileId });

describe("adding, naming and removing a guidebook", () => {
  it("starts empty, with the two actions, their names and the rule of a file", () => {
    renderForm();

    expect(part().getByRole("heading", { level: 3, name: "Dokumen lomba" })).toBeTruthy();
    expect(counterText()).toBe("0/10");
    expect(addLinkButton().textContent).toBe("Tautan");
    expect(uploadButton().textContent).toBe("Berkas");
    expect(part().getByText("PDF atau DOCX, maksimal 10 MB.")).toBeTruthy();
    expect(part().queryByRole("list")).toBeNull();
  });

  it("adds links, names them and sends them in order", async () => {
    answerByUrl(uploadAnswers());
    renderForm();

    press("Tautan");
    type(nameInput(0), "Debat");
    type(urlInput(0), "https://contoh.example/debat");
    press("Tautan");
    type(urlInput(1), "https://contoh.example/esai");

    expect(counterText()).toBe("2/10");
    expect(nameInput(1).placeholder).toBe("Dokumen lomba");
    expect(nameInput(1).maxLength).toBe(80);
    expect(await savedGuidebooks()).toEqual([
      { name: "Debat", url: "https://contoh.example/debat", fileId: null },
      { name: "", url: "https://contoh.example/esai", fileId: null },
    ]);
  });

  it("sends a link entry with an empty link, for the server to refuse", async () => {
    answerByUrl(uploadAnswers());
    renderForm();

    press("Tautan");

    expect(await savedGuidebooks()).toEqual([{ name: "", url: null, fileId: null }]);
  });

  it("removes a row by its number and moves focus to the action that follows", () => {
    renderForm({
      guidebooks: [
        linkEntry("Debat", "https://contoh.example/1"),
        linkEntry("Esai", "https://contoh.example/2"),
      ],
    });

    press("Hapus dokumen lomba 1");

    expect(nameInput(0).value).toBe("Esai");
    expect(document.activeElement).toBe(button("Hapus dokumen lomba 1"));

    press("Hapus dokumen lomba 1");

    expect(counterText()).toBe("0/10");
    expect(document.activeElement).toBe(addLinkButton());
  });

  it("disables both actions at 10 entries and says why", () => {
    renderForm({ guidebooks: links(10) });

    expect(counterText()).toBe("10/10");
    const reason = part().getByText("Paling banyak 10 dokumen lomba");
    for (const action of [addLinkButton(), uploadButton()]) {
      expect(action.hasAttribute("disabled")).toBe(true);
      expect(action.getAttribute("aria-describedby")?.split(" ")).toContain(reason.id);
    }
  });

  it("moves the focus to the name of the row whose link fills the list", () => {
    renderForm({ guidebooks: links(9) });

    press("Tautan");

    expect(document.activeElement).toBe(nameInput(9));
  });

  it("moves the focus to the name of the row whose upload fills the list", async () => {
    answerByUrl(uploadAnswers());
    renderForm({ guidebooks: links(9) });

    chooseFile();
    await answerUpload(200);

    await waitFor(() => expect(document.activeElement).toBe(nameInput(9)));
  });

  it("leaves the focus in the field a person moved to while the upload filled the list", async () => {
    answerByUrl(uploadAnswers());
    renderForm({ guidebooks: links(9) });
    chooseFile();
    await sentUpload();
    urlInput(0).focus();

    await answerUpload(200);

    await waitFor(() => expect(counterText()).toBe("10/10"));
    expect(document.activeElement).toBe(urlInput(0));
  });

  it("leaves the focus on a button a person moved to while the upload filled the list", async () => {
    answerByUrl(uploadAnswers());
    renderForm({ guidebooks: links(9) });
    chooseFile();
    await sentUpload();
    button("Hapus dokumen lomba 1").focus();

    await answerUpload(200);

    await waitFor(() => expect(counterText()).toBe("10/10"));
    expect(document.activeElement).toBe(button("Hapus dokumen lomba 1"));
  });

  it("says nothing of the limit below it", () => {
    renderForm({ guidebooks: links(9) });

    expect(addLinkButton().hasAttribute("disabled")).toBe(false);
    expect(uploadButton().hasAttribute("disabled")).toBe(false);
    expect(part().queryByText("Paling banyak 10 dokumen lomba")).toBeNull();
  });
});

describe("uploading a guidebook", () => {
  it("uploads a chosen file, attaches it and adds it as an entry with no name", async () => {
    answerByUrl(uploadAnswers());
    renderForm();
    const file = guidebookPdf();

    chooseFile(file);

    const upload = await sentUpload();
    expect(bodyOfCall(GRANT_URL)).toEqual({ mimeType: PDF_TYPE, sizeBytes: 1234 });
    expect(upload.method).toBe("PUT");
    expect(upload.url).toBe(UPLOAD_URL);
    expect(upload.headers["Content-Type"]).toBe(PDF_TYPE);
    expect(upload.body).toBe(file);
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);

    await answerUpload(200);

    expect(await screen.findByText("panduan.pdf")).toBeTruthy();
    expect(bodyOfCall(ATTACH_URL)).toEqual({
      fileKey: "guidebook/key-1.pdf",
      fileName: "panduan.pdf",
    });
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(nameInput(0).value).toBe("");
    expect(urlInput(0)).toBeNull();
    expect(counterText()).toBe("1/10");
    await waitFor(() => expect(fileRows()[0]!.textContent).toContain("Diunggah 27 Des 2026"));
    expect(part().queryByRole("link")).toBeNull();
    expect(await savedGuidebooks()).toEqual([sentFile("", "file-1")]);
  });

  it("does not keep a file that lands on a full list", async () => {
    answerByUrl(uploadAnswers());
    renderForm({ guidebooks: links(9) });

    chooseFile();
    await sentUpload();
    press("Tautan");
    await answerUpload(200);

    const message =
      "Berkas panduan.pdf tidak tersimpan karena sudah ada 10 dokumen lomba. Hapus salah satu, lalu unggah lagi.";
    expect(await screen.findByText(message)).toBeTruthy();
    expect(counterText()).toBe("10/10");
    expect(fileRows()).toHaveLength(0);
  });

  const WRONG_TYPE = "Dokumen harus berupa PDF atau DOCX.";

  it.each([
    ["foto.png", "image/png", 10, WRONG_TYPE],
    ["catatan.txt", "", 10, WRONG_TYPE],
    ["panduan.pdf", PDF_TYPE, MAX_BYTES + 1, "Ukuran dokumen melebihi 10 MB."],
  ])(
    "refuses a file of another type or size before any request: %s",
    async (fileName, mimeType, sizeBytes, sentence) => {
      // Every call is answered, so an upload that does start runs to its end.
      stubStorageUploads((upload) => upload.answer(200));
      answerByUrl(uploadAnswers());
      renderForm();

      chooseFile(fileOfSize(fileName, mimeType, sizeBytes));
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
  ])("accepts %s", async (_name, fileName, mimeType, sizeBytes) => {
    answerByUrl({ [GRANT_URL]: () => new Promise<Response>(() => {}) });
    renderForm();

    chooseFile(fileOfSize(fileName, mimeType, sizeBytes));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["info-lomba.PDF", PDF_TYPE],
    ["info-lomba.Docx", DOCX_TYPE],
  ])("gives a typeless file the type its extension names: %s", async (fileName, mimeType) => {
    answerByUrl(uploadAnswers());
    renderForm();

    chooseFile(fileOfSize(fileName, "", 20));

    const upload = await sentUpload();
    expect(bodyOfCall(GRANT_URL)).toEqual({ mimeType, sizeBytes: 20 });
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

      chooseFile();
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
  const UPLOAD_FAILED = "Dokumen lomba gagal diunggah. Coba lagi.";

  type Failure = {
    answers?: Answers;
    endUpload?: (upload: FakeStorageUpload) => void;
    sentence: string;
  };

  it.each<[string, Failure]>([
    [
      "a refused grant",
      {
        answers: { [GRANT_URL]: () => refusal(409, "repost_field_locked", LOCKED) },
        sentence: LOCKED,
      },
    ],
    [
      "a rate limited grant",
      {
        answers: {
          [GRANT_URL]: () =>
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
          [ATTACH_URL]: () =>
            refusal(400, "repost_invalid_value", "Berkas belum selesai diunggah."),
        },
        endUpload: (upload) => upload.answer(200),
        sentence: "Berkas belum selesai diunggah.",
      },
    ],
    [
      "a broken connection of the grant",
      {
        answers: { [GRANT_URL]: () => Promise.reject(new TypeError("offline")) },
        sentence: UNSENT,
      },
    ],
  ])("keeps the list as it was when an upload fails: %s", async (_name, failure) => {
    answerByUrl({ ...uploadAnswers(), ...failure.answers });
    renderForm({ guidebooks: [fileEntry("Lama")] });

    chooseFile();
    if (failure.endUpload) {
      const upload = await sentUpload();
      await act(async () => failure.endUpload!(upload));
    }

    const error = await screen.findByRole("alert");
    expect(error.textContent).toBe(failure.sentence);
    expect(uploadButton().getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(await savedGuidebooks()).toEqual([sentFile("Lama", "file-old")]);
    expect(fileRows()).toHaveLength(1);
    expect(fileInput().value).toBe("");

    chooseFile();
    await waitFor(() => expect(callsTo(GRANT_URL)).toHaveLength(2));
  });

  it("creates the draft of a new form for the first file", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState").mockImplementation(() => {});
    answerByUrl({
      ...uploadAnswers(),
      [STAFF_API]: () => jsonResponse(201, { repost: { id: "repost-1" } }),
    });
    renderForm({ status: "new" });

    chooseFile();
    await answerUpload(200);
    await screen.findByText("panduan.pdf");

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      STAFF_API,
      GRANT_URL,
      ATTACH_URL,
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

    chooseFile();

    expect(await screen.findByText("Lomba ini sudah ada di Lombakita.")).toBeTruthy();
    await waitFor(() => expect(uploadButton().getAttribute("aria-busy")).toBeNull());
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(uploadButton().getAttribute("aria-describedby")?.split(" ")).toHaveLength(1);
    expect(uploads).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("opens a stored file and takes it out of the list", async () => {
    answerByUrl(uploadAnswers());
    renderForm({ guidebooks: [fileEntry("Lama")] });

    const view = screen.getByRole("link", { name: "Lihat berkas dokumen lomba 1" });
    expect(view.textContent).toBe("Lihat");
    expect(view.getAttribute("href")).toBe(storedFile.openPath);
    expect(view.getAttribute("target")).toBe("_blank");
    expect(view.getAttribute("rel")).toBe("noopener noreferrer");

    press("Hapus dokumen lomba 1");

    expect(fileRows()).toHaveLength(0);
    expect(document.activeElement).toBe(addLinkButton());
    expect(await savedGuidebooks()).toEqual([]);
  });

  it("counts a file as an unsaved change", async () => {
    answerByUrl(uploadAnswers());
    renderForm({ status: "published" });

    chooseFile();
    await answerUpload(200);
    await screen.findByText("panduan.pdf");
    press("Kembali ke daftar repost");

    expect(
      within(screen.getByRole("alertdialog")).getByText("Keluar tanpa menyimpan?"),
    ).toBeTruthy();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("does not lose a file that is on its way during a save", async () => {
    answerByUrl(uploadAnswers());
    renderForm();

    chooseFile();
    await sentUpload();
    expect(await savedGuidebooks()).toEqual([]);
    await screen.findByText("Repost tersimpan.");

    await answerUpload(200);
    await screen.findByText("panduan.pdf");

    expect(await savedGuidebooks(2)).toEqual([sentFile("", "file-1")]);
  });
});

describe("a refused guidebook", () => {
  const SENTENCE = "Dokumen lomba yang sama tidak boleh dicantumkan dua kali.";

  const refuseSaveAt = (field: string) =>
    answerByUrl({
      [REPOST_PATH]: () => refusal(400, "repost_invalid_value", SENTENCE, [field]),
    });

  const twoEntries = () => [fileEntry("Lama"), linkEntry("Esai", "https://contoh.example/esai")];

  const errorAt = async (id: string) =>
    waitFor(() => {
      const found = document.getElementById(id);
      expect(found?.textContent).toBe(SENTENCE);
      return found!;
    });

  it.each([
    ["the name", "guidebooks.1.name", () => nameInput(1)],
    ["the link", "guidebooks.1.url", () => urlInput(1)],
  ])("shows at %s of its row and takes the focus", async (_name, field, input) => {
    refuseSaveAt(field);
    renderForm({ guidebooks: twoEntries() });

    press("Simpan");

    const error = await errorAt(`repost-${field.replaceAll(".", "-")}-error`);
    expect(input().getAttribute("aria-invalid")).toBe("true");
    // The name input also describes itself by its character counter.
    expect(input().getAttribute("aria-describedby")?.split(" ")).toContain(error.id);
    await waitFor(() => expect(document.activeElement).toBe(input()));
  });

  it("shows under the file of its row and focuses the first control of the file", async () => {
    refuseSaveAt("guidebooks.0.fileId");
    renderForm({ guidebooks: twoEntries() });

    press("Simpan");

    await errorAt("repost-guidebooks-0-fileId-error");
    const view = screen.getByRole("link", { name: "Lihat berkas dokumen lomba 1" });
    await waitFor(() => expect(document.activeElement).toBe(view));
  });

  it("shows at the part when the list is refused, and focuses its first control", async () => {
    refuseSaveAt("guidebooks");
    renderForm({ guidebooks: twoEntries() });

    press("Simpan");

    await errorAt("repost-guidebooks-error");
    await waitFor(() => expect(document.activeElement).toBe(nameInput(0)));
  });

  it("drops the row errors once the list changes, because a position may name another row", async () => {
    refuseSaveAt("guidebooks.1.url");
    renderForm({ guidebooks: twoEntries() });
    press("Simpan");
    await errorAt("repost-guidebooks-1-url-error");

    press("Hapus dokumen lomba 1");

    expect(urlInput(0).getAttribute("aria-invalid")).toBeNull();
    expect(document.getElementById("repost-guidebooks-1-url-error")).toBeNull();
  });

  it("is named in the list of fields to fill in", async () => {
    answerByUrl({
      [REPOST_PATH]: SAVED,
      [`${REPOST_PATH}/publish`]: () =>
        refusal(400, "repost_publish_incomplete", "Lengkapi isian yang wajib diisi.", [
          "guidebooks.0.url",
        ]),
    });
    renderForm({ guidebooks: [linkEntry("", "")] });

    press("Tayangkan");

    expect(
      await screen.findByText("Lengkapi isian yang wajib diisi: Tautan dokumen lomba."),
    ).toBeTruthy();
  });

  it("is named in an English refusal of its value", async () => {
    answerByUrl({
      [REPOST_PATH]: () => refusal(400, "repost_invalid_value", SENTENCE, ["guidebooks.0.url"]),
    });
    renderForm({ guidebooks: [linkEntry("", "bukan tautan")], language: "en" });

    press("Save");

    const sentences = await screen.findAllByText(
      "The value of Competition document link is not valid.",
    );
    expect(sentences.length).toBeGreaterThan(0);
  });
});

describe("the guidebooks in English", () => {
  it("names the part, its fields and its buttons", async () => {
    renderForm({
      guidebooks: [fileEntry("Old"), linkEntry("Essay", "https://contoh.example/essay")],
      language: "en",
    });

    expect(part().getByRole("heading", { level: 3, name: "Competition documents" })).toBeTruthy();
    expect(
      part().getByText(
        "These hold for the whole competition, for example a guidebook, technical guidelines or a twibbon. Name each document when there is more than one, for example after its branch.",
      ),
    ).toBeTruthy();
    expect(button("Link").textContent).toBe("Link");
    expect(button("File").textContent).toBe("File");
    expect(part().getByText("PDF or DOCX. Max. 10 MB.")).toBeTruthy();
    expect(nameInput(0).placeholder).toBe("Competition document");
    expect(nameInput(0).labels?.[0]?.textContent).toContain("Name");
    expect(urlInput(1).labels?.[0]?.textContent).toContain("Link");
    expect(screen.getByRole("link", { name: "View competition document file 1" }).textContent).toBe(
      "View",
    );
    expect(button("Delete competition document 1")).toBeTruthy();
    expect(button("Delete competition document 2")).toBeTruthy();
    const row = document.querySelector(".file-row")!;
    await waitFor(() => expect(row.textContent).toContain("Uploaded 26 Dec 2026"));
  });

  it("says why the actions are disabled", () => {
    renderForm({ guidebooks: links(10), language: "en" });

    expect(part().getByText("Up to 10 competition documents")).toBeTruthy();
  });

  it("says that a file on a full list was not kept", async () => {
    answerByUrl(uploadAnswers());
    renderForm({ guidebooks: links(9), language: "en" });

    chooseFile();
    await sentUpload();
    press("Link");
    await answerUpload(200);

    const message =
      "The file panduan.pdf was not kept because there are already 10 competition documents. Delete one, then upload it again.";
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("refuses a wrong file", () => {
    renderForm({ language: "en" });

    chooseFile(fileOfSize("foto.png", "image/png", 10));
    expect(screen.getByRole("alert").textContent).toBe(
      "The document must be in one of these formats: PDF or DOCX.",
    );
    chooseFile(fileOfSize("panduan.pdf", PDF_TYPE, MAX_BYTES + 1));
    expect(screen.getByRole("alert").textContent).toBe("The document is larger than 10 MB.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each<[string, () => Response | Promise<Response>, number | null, string, string]>([
    [
      "storage refuses the put",
      UPLOAD,
      403,
      "Dokumen lomba gagal diunggah. Coba lagi.",
      "Could not upload the competition document. Try again.",
    ],
    [
      "the grant fails without a code",
      () => jsonResponse(500, {}),
      null,
      "Dokumen lomba gagal diunggah. Coba lagi.",
      "Could not upload the competition document. Try again.",
    ],
    [
      "storage is unavailable",
      () => jsonResponse(503, { error: { code: "repost_storage_unavailable" } }),
      null,
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File upload is not available right now. Try again later.",
    ],
    [
      "the connection is broken",
      () => Promise.reject(new TypeError("offline")),
      null,
      "Gagal mengirim permintaan karena gangguan koneksi.",
      "Could not send the request because of a connection problem.",
    ],
  ])(
    "words a failed upload in both languages: %s",
    async (_name, grant, putStatus, indonesian, english) => {
      const sentences = { id: indonesian, en: english };
      for (const language of ["id", "en"] as const) {
        uploads.length = 0;
        answerByUrl({ [GRANT_URL]: grant });
        renderForm({ language });

        chooseFile();
        if (putStatus !== null) await answerUpload(putStatus);

        expect((await screen.findByRole("alert")).textContent).toBe(sentences[language]);
        cleanup();
      }
    },
  );

  const SERVER_SENTENCE = "Kolom ini hanya bisa diubah oleh tim Lombakita.";

  it.each([
    ["id", SERVER_SENTENCE],
    ["en", "Could not upload the competition document. Try again."],
  ] as const)(
    "answers a code without words with the server's sentence or the fallback, in %s",
    async (language, sentence) => {
      answerByUrl({
        [GRANT_URL]: UPLOAD,
        [ATTACH_URL]: () => refusal(409, "repost_field_locked", SERVER_SENTENCE),
      });
      renderForm({ language });

      chooseFile();
      await answerUpload(200);

      expect((await screen.findByRole("alert")).textContent).toBe(sentence);
    },
  );
});
