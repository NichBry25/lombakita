// @vitest-environment jsdom
//
// The guidebook file of a cabang, on a page of each language.

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { stubStorageUploads, type FakeStorageUpload } from "@/test/fake-storage-upload";
import { RepostForm } from "./repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostGuidebookFileValues,
} from "./repost-form-values";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
}));

const REPOST_PATH = "/api/platform-ops/reposts/repost-1";
const GRANT_URL = `${REPOST_PATH}/guidebook-upload-url`;
const ATTACH_URL = `${REPOST_PATH}/guidebook-files`;
const UPLOAD_URL = "https://storage.example/guidebook";
const MAX_BYTES = 10 * 1024 * 1024;
const LANGUAGES = ["id", "en"] as const;
const UPLOAD_NAME = {
  id: "Unggah berkas buku panduan",
  en: "Choose file to upload a guidebook",
};

const fetchMock = vi.fn();
let uploads: FakeStorageUpload[] = [];

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  uploads = stubStorageUploads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const refusal = (status: number, code: string, message = "server text") =>
  jsonResponse(status, { error: { code, message } });

const UPLOAD = () =>
  jsonResponse(201, { uploadUrl: UPLOAD_URL, fileKey: "guidebook/key-1.pdf", expiresAt: "x" });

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
  openPath: "/competitions/info-lomba/lomba/guidebook/file-1",
};

const renderForm = (
  language: AppLanguage,
  guidebookFile: RepostGuidebookFileValues | null = null,
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <RepostForm
              heading="Repost"
              competitionId="repost-1"
              status="draft"
              initialValues={{
                ...EMPTY_REPOST_FORM_VALUES,
                title: "Lomba Desain",
                categories: [{ ...emptyRepostCabang(), guidebookFile }],
              }}
              apiBasePath="/api/platform-ops/reposts"
              listHref="/admin/reposts"
              editHrefBase="/admin/reposts"
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const chooseFile = (name: string, type: string, sizeBytes: number) => {
  const input = document.getElementById("repost-categories-0-guidebookFileId-input")!;
  const file = new File([new Uint8Array(sizeBytes)], name, { type });
  fireEvent.change(input, { target: { files: [file] } });
};

const choosePdf = () => chooseFile("panduan.pdf", "application/pdf", 1234);

const answerUpload = async (status: number) => {
  await waitFor(() => expect(uploads).toHaveLength(1));
  await act(async () => uploads[0]!.answer(status));
};

const refusalText = async () => (await screen.findByRole("alert")).textContent;

describe("the guidebook file of a cabang in both languages", () => {
  it("names the control and a stored file in English", async () => {
    renderForm("en", storedFile);

    const upload = screen.getByRole("button", { name: UPLOAD_NAME.en });
    expect(upload.textContent).toBe("Choose file");
    expect(
      screen.getByText("Optional file in one of these formats: PDF or DOCX. Max. 10 MB."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "View guidebook file" }).textContent).toBe("View");
    expect(screen.getByRole("button", { name: "Delete guidebook file" })).toBeTruthy();
    const row = document.querySelector(".file-row")!;
    await waitFor(() => expect(row.textContent).toContain("Uploaded 27 Dec 2026"));
  });

  it("refuses a wrong file in English", () => {
    renderForm("en");

    chooseFile("foto.png", "image/png", 10);
    expect(screen.getByRole("alert").textContent).toBe(
      "The document must be in one of these formats: PDF or DOCX.",
    );
    chooseFile("panduan.pdf", "application/pdf", MAX_BYTES + 1);
    expect(screen.getByRole("alert").textContent).toBe("The document is larger than 10 MB.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each<[string, () => Response | Promise<Response>, number | null, string, string]>([
    [
      "storage refuses the put",
      UPLOAD,
      403,
      "Buku panduan gagal diunggah. Coba lagi.",
      "Could not upload the guidebook. Try again.",
    ],
    [
      "the grant fails without a code",
      () => jsonResponse(500, {}),
      null,
      "Buku panduan gagal diunggah. Coba lagi.",
      "Could not upload the guidebook. Try again.",
    ],
    [
      "storage is unavailable",
      () => refusal(503, "repost_storage_unavailable"),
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
      for (const language of LANGUAGES) {
        uploads.length = 0;
        answerByUrl({ [GRANT_URL]: grant });
        renderForm(language);

        choosePdf();
        if (putStatus !== null) await answerUpload(putStatus);

        expect(await refusalText()).toBe(sentences[language]);
        cleanup();
      }
    },
  );

  const SERVER_SENTENCE = "Kolom ini hanya bisa diubah oleh tim Lombakita.";

  it.each([
    ["id", SERVER_SENTENCE],
    ["en", "Could not upload the guidebook. Try again."],
  ] as const)(
    "answers a code without words with the server's sentence or the fallback, in %s",
    async (language, sentence) => {
      answerByUrl({
        [GRANT_URL]: UPLOAD,
        [ATTACH_URL]: () => refusal(409, "repost_field_locked", SERVER_SENTENCE),
      });
      renderForm(language);

      choosePdf();
      await answerUpload(200);

      expect(await refusalText()).toBe(sentence);
      expect(screen.getByRole("button", { name: UPLOAD_NAME[language] })).toBeTruthy();
    },
  );
});
