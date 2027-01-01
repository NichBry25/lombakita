// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";
import { SubmissionShell } from "./submission-shell";

const PUT_URL = "https://storage.example.test/put";
const OPEN_URL = "https://storage.example.test/signed-link";
const ENTRY = {
  fileName: "karya.pdf",
  fileErased: false,
  version: 1,
  submittedAt: "2026-11-02T10:00:00.000Z",
  description: null,
};

type ShellOverrides = {
  windowOpen?: boolean;
  windowClosedMessage?: string | null;
  registrationCancelled?: boolean;
  uploadsPaused?: boolean;
  hasEntry?: boolean;
  fileName?: string;
  fileErased?: boolean;
  description?: string | null;
};

const renderShell = (
  language: AppLanguage,
  {
    windowOpen = true,
    windowClosedMessage = null,
    registrationCancelled = false,
    uploadsPaused = false,
    hasEntry = true,
    fileName = ENTRY.fileName,
    fileErased = false,
    description = null,
  }: ShellOverrides = {},
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <SubmissionShell
          step={1}
          expectedUserId="user-1"
          competitionId="comp-1"
          registrationId="reg-1"
          windowOpen={windowOpen}
          windowClosedMessage={windowClosedMessage}
          registrationCancelled={registrationCancelled}
          uploadsPaused={uploadsPaused}
          initialSubmission={hasEntry ? { ...ENTRY, fileName, fileErased, description } : null}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const VIEW_NAMES: Record<AppLanguage, string> = {
  id: "Lihat berkas karya.pdf",
  en: "View file karya.pdf",
};
const SEND_NAMES: Record<AppLanguage, string> = { id: "Kirim", en: "Send" };
const SAVE_NAMES: Record<AppLanguage, string> = { id: "Simpan", en: "Save" };
const DESCRIPTION_NAMES: Record<AppLanguage, RegExp> = { id: /Deskripsi/, en: /Description/ };

const chooseFile = (file: File) => {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
};

const entryFile = () => new File(["%PDF-1.4"], "karya-baru.pdf", { type: "application/pdf" });

type RequestName = "upload address" | "record" | "description" | "open";

const ACTIONS: Record<RequestName, (language: AppLanguage) => void> = {
  "upload address": (language) => {
    chooseFile(entryFile());
    fireEvent.click(screen.getByRole("button", { name: SEND_NAMES[language] }));
  },
  record: (language) => {
    chooseFile(entryFile());
    fireEvent.click(screen.getByRole("button", { name: SEND_NAMES[language] }));
  },
  description: (language) => {
    fireEvent.change(screen.getByLabelText(DESCRIPTION_NAMES[language]), {
      target: { value: "Video demo" },
    });
    fireEvent.click(screen.getByRole("button", { name: SAVE_NAMES[language] }));
  },
  open: (language) => fireEvent.click(screen.getByRole("button", { name: VIEW_NAMES[language] })),
};

const uploadAddress = () =>
  new Response(
    JSON.stringify({
      uploadUrl: PUT_URL,
      fileKey: "entry-key-2",
      contentType: "application/pdf",
    }),
  );

// The requests before the refused one succeed.
const refuseRequest = (request: RequestName, code: string) => {
  const refusal = () => new Response(JSON.stringify({ error: { code } }), { status: 409 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === PUT_URL) return new Response(null, { status: 200 });
      if (url.endsWith("/upload-url") && request === "record") return uploadAddress();
      return refusal();
    }),
  );
  answerStorageUploadsWithFetch();
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("every refusal in both languages", () => {
  const REQUESTS: RequestName[] = ["upload address", "record", "description", "open"];

  // The sentences every request shares, as [code, Indonesian, English].
  const SHARED_REFUSALS = [
    [
      "forbidden",
      "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
      "Your account is not a candidate account. Sign in with a candidate account to continue.",
    ],
    [
      "submission_invalid_file_key",
      "Unggahan tidak cocok dengan pendaftaran ini. Muat ulang halaman lalu unggah ulang.",
      "The upload does not match this registration. Reload the page, then upload again.",
    ],
    [
      "submission_registration_not_found",
      "Pendaftaran tidak ditemukan.",
      "The registration was not found.",
    ],
    [
      "submission_registration_cancelled",
      "Pendaftaran dibatalkan, jadi pengumpulan karya ditutup.",
      "The registration was canceled, so submissions are closed.",
    ],
    [
      "submission_window_closed",
      "Jendela pengumpulan karya belum dibuka atau sudah ditutup.",
      "Submissions have not opened yet or have closed.",
    ],
    [
      "submission_file_missing",
      "Berkas belum selesai terunggah. Unggah ulang berkas Anda.",
      "The file has not finished uploading. Upload your file again.",
    ],
    [
      "submission_upload_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File uploads are not available right now. Try again later.",
    ],
    [
      "competition_frozen",
      "Unggahan dijeda selama pemeriksaan. Berkas yang sudah Anda kirim tetap tersimpan.",
      "Uploads are paused during the check. The files you have already sent stay saved.",
    ],
    [
      "submission_description_too_long",
      "Deskripsi maksimal 2.000 karakter.",
      "A description has 2,000 characters at most.",
    ],
    [
      "submission_not_found",
      "Berkas karya tidak ditemukan. Muat ulang halaman.",
      "The submission file was not found. Reload the page.",
    ],
    [
      "submission_download_unavailable",
      "Berkas sedang tidak dapat dibuka. Coba lagi nanti.",
      "The file cannot be opened right now. Try again later.",
    ],
  ] as const;

  // As [request, code, Indonesian, English].
  const REFUSALS: ReadonlyArray<readonly [RequestName, string, string, string]> = [
    ...REQUESTS.flatMap((request) => SHARED_REFUSALS.map((row) => [request, ...row] as const)),
    [
      "upload address",
      "submission_invalid_payload",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
      "Reload the page, then upload the file again.",
    ],
    ...(["record", "description", "open"] as const).map(
      (request) =>
        [
          request,
          "submission_invalid_payload",
          "Data berkas tidak lengkap. Unggah berkas lagi lalu kirim ulang.",
          "The file details are incomplete. Choose the file again, then send it.",
        ] as const,
    ),
    [
      "description",
      "submission_changed_since_seen",
      "Karya ini sudah berubah. Salin deskripsi Anda, lalu muat ulang halaman.",
      "This submission has changed. Copy your description, then reload the page.",
    ],
    [
      "upload address",
      "rate_limited",
      "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      "Too many upload requests. Try again in a few minutes.",
    ],
    [
      "upload address",
      "submission_invalid_file_type",
      "Format tidak didukung. Unggah PDF, ZIP, DOCX, PPTX, XLSX, JPG, JPEG, PNG, WEBP, GIF, MP4, atau kemas berkas Anda sebagai ZIP.",
      "This format is not supported. Upload PDF, ZIP, DOCX, PPTX, XLSX, JPG, JPEG, PNG, WEBP, GIF, MP4, or pack your file as a ZIP.",
    ],
    [
      "record",
      "submission_invalid_file_type",
      "Berkas tidak lolos pemeriksaan. Pastikan formatnya didukung, tidak kosong, dan tidak melebihi 50 MB.",
      "The file did not pass the check. Make sure that its format is supported, that it is not empty and that it is not larger than 50 MB.",
    ],
    [
      "upload address",
      "a_code_without_a_sentence",
      "Gagal menyiapkan unggahan. Coba lagi.",
      "Could not prepare the upload. Try again.",
    ],
    [
      "record",
      "a_code_without_a_sentence",
      "Gagal menyimpan berkas. Coba lagi.",
      "Could not save the file. Try again.",
    ],
    [
      "description",
      "a_code_without_a_sentence",
      "Gagal menyimpan deskripsi. Coba lagi.",
      "Could not save the description. Try again.",
    ],
    [
      "open",
      "a_code_without_a_sentence",
      "Gagal membuka berkas. Coba lagi.",
      "Could not open the file. Try again.",
    ],
  ];

  const CASES = REFUSALS.flatMap(([request, code, indonesian, english]) => [
    ["id", request, code, indonesian] as const,
    ["en", request, code, english] as const,
  ]);

  it.each(CASES)(
    "says in %s what the %s answered with %s",
    async (language, request, code, sentence) => {
      refuseRequest(request, code);
      renderShell(language);

      ACTIONS[request](language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});

const termNames = () => Array.from(document.querySelectorAll("dt"), (term) => term.textContent);

describe("the submission card in English", () => {
  it("asks for a first upload where there is no submission", () => {
    renderShell("en", { hasEntry: false });

    expect(screen.getByRole("heading", { name: "Submission status" })).toBeTruthy();
    expect(
      screen.getByText(
        "Upload your submission while submissions are open. The last one uploaded is the one that is judged.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("No submission yet.")).toBeTruthy();
    expect(screen.getByText("Upload your submission", { selector: "label" })).toBeTruthy();
    expect(
      screen.getByText(
        "PDF, ZIP, DOCX, PPTX, XLSX, JPG, JPEG, PNG, WEBP, GIF, MP4 (max. 50 MB). Put several files into one ZIP.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("No file chosen")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    expect(screen.getByLabelText(/Description/)).toBeTruthy();
    expect(
      screen.getByText(
        "Describe your submission for the organizer, max. 2,000 characters. Links with http and https can be clicked.",
      ),
    ).toBeTruthy();
  });

  it("shows the current submission and how to replace it", () => {
    renderShell("en");

    expect(termNames()).toEqual(["File name", "Version"]);
    expect(screen.getByRole("button", { name: "View file karya.pdf" }).textContent).toBe("View");
    expect(screen.getByText("Replace file", { selector: "label" })).toBeTruthy();
    expect(
      screen.getByText("A new file replaces the previous one until submissions close."),
    ).toBeTruthy();
  });

  it("heads the description of a closed submission", () => {
    renderShell("en", { windowOpen: false, description: "Video demo" });

    expect(termNames()).toEqual(["File name", "Version", "Description"]);
  });

  it("shows the dated sentence the page hands it", () => {
    const sentence = "Submissions closed on 20 November 2026 at 23:30.";

    renderShell("en", { windowOpen: false, windowClosedMessage: sentence });

    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it.each([
    ["with a submission", true, "Submissions have closed."],
    ["without one", false, "Submissions have not opened yet or have closed."],
  ])("says after the close without a date, %s", (_case, hasEntry, sentence) => {
    renderShell("en", { windowOpen: false, hasEntry });

    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("says that uploads are paused", () => {
    renderShell("en", { uploadsPaused: true });

    expect(
      screen.getByText(
        "Uploads are paused during the check. The files you have already sent stay saved.",
      ),
    ).toBeTruthy();
  });

  it("says that a canceled registration takes no submission", async () => {
    renderShell("en", { registrationCancelled: true });

    expect(
      await screen.findByText("The registration was canceled, so submissions are closed."),
    ).toBeTruthy();
  });

  it.each([
    [
      "a file of a wrong type",
      new File(["isi"], "index.html"),
      "This format is not supported. Upload PDF, ZIP, DOCX, PPTX, XLSX, JPG, JPEG, PNG, WEBP, GIF, MP4, or pack your file as a ZIP.",
    ],
    ["an empty file", new File([], "karya.pdf"), "The file is empty. Choose another file."],
  ])("refuses %s as it is chosen", async (_case, file, sentence) => {
    renderShell("en");

    chooseFile(file);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a submission whose file name a deletion replaced", () => {
  it.each([
    ["id", "[dihapus]", "Lihat berkas [dihapus]"],
    ["en", "[deleted]", "View file [deleted]"],
  ] as const)("names the file and its control in %s", (language, shownName, view) => {
    renderShell(language, { fileName: "[dihapus]" });

    expect(screen.getByText(shownName)).toBeTruthy();
    expect(screen.getByRole("button", { name: view })).toBeTruthy();
  });
});

describe("what a candidate does on the submission card in English", () => {
  const answerEveryRequest = (storageStatus: number) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === PUT_URL) return new Response(null, { status: storageStatus });
        if (url.endsWith("/upload-url")) return uploadAddress();
        return new Response(JSON.stringify({ submission: ENTRY }));
      }),
    );
    answerStorageUploadsWithFetch();
  };

  it.each([
    ["that the file is uploaded", 200, "File uploaded."],
    ["that the upload to storage failed", 403, "The upload failed. Try again."],
  ])("says %s", async (_case, storageStatus, sentence) => {
    answerEveryRequest(storageStatus);
    renderShell("en");

    ACTIONS.record("en");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("says that the description is saved", async () => {
    answerEveryRequest(200);
    renderShell("en");

    ACTIONS.description("en");

    expect(await screen.findByText("Description saved.")).toBeTruthy();
  });

  it("opens the file the server links", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ url: OPEN_URL }))),
    );
    const openMock = vi.fn();
    vi.stubGlobal("open", openMock);
    renderShell("en");

    ACTIONS.open("en");

    await vi.waitFor(() =>
      expect(openMock).toHaveBeenCalledWith(OPEN_URL, "_blank", "noopener,noreferrer"),
    );
  });

  it.each([
    ["upload address", "Connection problem. Try again."],
    ["description", "Connection problem. Try again."],
    ["open", "Could not open the file because of a connection problem."],
  ] as const)("says that the connection broke at the %s", async (request, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network down");
      }),
    );
    renderShell("en");

    ACTIONS[request]("en");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a sentence any route can send, on the submission card in English", () => {
  it.each(["upload address", "record", "description", "open"] as const)(
    "reads in English from the %s request",
    async (request) => {
      refuseRequest(request, "unauthenticated");
      renderShell("en");

      ACTIONS[request]("en");

      expect(
        await screen.findByText("Your session has ended. Sign in again, then try again."),
      ).toBeTruthy();
    },
  );
});

describe("the view control of an erased file on the candidate page", () => {
  const ERASED_NAMES = {
    id: { shownName: "[dihapus]", view: "Lihat berkas [dihapus]" },
    en: { shownName: "[deleted]", view: "View file [deleted]" },
  } as const;

  it.each(["id", "en"] as const)("is absent only for an erased file in %s", (language) => {
    const { shownName, view } = ERASED_NAMES[language];
    const erased = renderShell(language, { fileName: "[dihapus]", fileErased: true });

    expect(screen.getByText(shownName)).toBeTruthy();
    expect(screen.queryByRole("button", { name: view })).toBeNull();

    erased.unmount();
    renderShell(language, { fileName: "[dihapus]", fileErased: false });

    expect(screen.getByText(shownName)).toBeTruthy();
    expect(screen.getByRole("button", { name: view })).toBeTruthy();
  });

  it.each(["id", "en"] as const)("returns after a new file is saved in %s", async (language) => {
    const saved = { ...ENTRY, fileName: "karya-baru.pdf", fileErased: false, version: 2 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === PUT_URL) return new Response(null, { status: 200 });
        if (url.endsWith("/upload-url")) return uploadAddress();
        return new Response(JSON.stringify({ submission: saved }));
      }),
    );
    answerStorageUploadsWithFetch();
    renderShell(language, { fileName: "[dihapus]", fileErased: true });

    ACTIONS.record(language);

    const viewName = VIEW_NAMES[language].replace("karya.pdf", "karya-baru.pdf");
    expect(await screen.findByRole("button", { name: viewName })).toBeTruthy();
  });
});
