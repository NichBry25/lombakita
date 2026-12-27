// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createUploadProgress } from "@/lib/media/upload-progress";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch, stubStorageUploads } from "@/test/fake-storage-upload";
import { ownerFetch, readStoredResume, uploadProfileFile } from "./profile-file-upload";

afterEach(() => {
  vi.unstubAllGlobals();
});

const startUploadingAResume = async () => {
  const fetchMock = vi.fn(async (url: string) =>
    url.endsWith("/upload-url")
      ? new Response(
          JSON.stringify({ uploadUrl: "https://storage.example.test/put", fileKey: "resume-1" }),
        )
      : new Response("{}"),
  );
  vi.stubGlobal("fetch", fetchMock);
  const uploads = stubStorageUploads();
  const progress = createUploadProgress();
  const file = new File(["0123456789"], "cv.pdf", { type: "application/pdf" });
  progress.begin([file]);
  const outcome = uploadProfileFile(
    "user-1",
    "resume",
    { uploadUrlPath: "/uploads/resume/upload-url", recordPath: "/uploads/resume" },
    file,
    progress,
    "id",
  );
  await vi.waitFor(() => expect(uploads).toHaveLength(1));
  return { upload: uploads[0]!, progress, outcome, fetchMock, file };
};

describe("uploading a profile file", () => {
  it("hands the sent bytes to the progress and records the file after it", async () => {
    const { upload, progress, outcome, fetchMock } = await startUploadingAResume();
    expect(upload.headers).toEqual({ "Content-Type": "application/pdf" });

    upload.sendBytes(7);
    expect(progress.getPercent()).toBe(70);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    upload.answer(200);
    expect(await outcome).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["answers 403", "breaks"])(
    "records nothing and names storage when the connection %s",
    async (ending) => {
      const { upload, outcome, fetchMock } = await startUploadingAResume();

      if (ending === "breaks") upload.breakConnection();
      else upload.answer(403);

      expect(await outcome).toEqual({
        ok: false,
        message: "Gagal mengunggah berkas ke penyimpanan.",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );
});

const jsonResponse = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// An answer of null stands for a connection that cannot be made.
const answerInTurn = (...answers: Array<Response | null>) => {
  const fetchMock = vi.fn();
  for (const answer of answers) {
    if (answer) fetchMock.mockResolvedValueOnce(answer);
    else fetchMock.mockRejectedValueOnce(new Error("offline"));
  }
  vi.stubGlobal("fetch", fetchMock);
};

const granted = () =>
  jsonResponse(200, { uploadUrl: "https://storage.example.test/put", fileKey: "resume-1" });

const RESUME = new File(["0123456789"], "cv.pdf", { type: "application/pdf" });

const uploadResumeIn = (language: AppLanguage, file: File = RESUME) =>
  uploadProfileFile(
    "user-1",
    "resume",
    { uploadUrlPath: "/uploads/resume/upload-url", recordPath: "/uploads/resume" },
    file,
    createUploadProgress(),
    language,
  );

describe("the sentence of each refusal code of a profile file, in both languages", () => {
  it.each([
    [
      "profile_resume_doc_unsupported",
      "Simpan ulang sebagai .docx atau PDF.",
      "This file type is not supported. Save the file as .docx or PDF, then upload it.",
    ],
    [
      "profile_resume_signature_mismatch",
      "Berkas CV tidak sesuai dengan jenisnya.",
      "The content of the CV file does not match its file type.",
    ],
    [
      "profile_resume_not_found",
      "CV tidak ditemukan. Unggah ulang CV Anda.",
      "The CV was not found. Upload your CV again.",
    ],
    [
      "profile_file_invalid_payload",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
      "Reload the page, then upload the file again.",
    ],
    [
      "profile_file_type_not_allowed",
      "Tipe berkas tidak didukung.",
      "This file type is not supported.",
    ],
    [
      "profile_file_too_large",
      "Ukuran berkas melebihi batas.",
      "The file is larger than the limit.",
    ],
    [
      "profile_file_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File uploads are not available right now. Try again later.",
    ],
    [
      "profile_file_invalid_key",
      "Unggahan tidak cocok dengan akun ini. Unggah ulang berkas Anda.",
      "The upload does not match this account. Upload your file again.",
    ],
    [
      "profile_file_not_found",
      "Sertifikat ini sudah tidak ada. Muat ulang halaman.",
      "This certificate no longer exists. Reload the page.",
    ],
    [
      "profile_collection_limit_reached",
      "Satu bagian paling banyak berisi 50 entri.",
      "One section holds 50 entries at most.",
    ],
    [
      "rate_limited",
      "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
      "Too many upload requests. Try again in a few minutes.",
    ],
  ])("says the sentence of %s", async (code, indonesian, english) => {
    for (const [language, message] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      answerInTurn(jsonResponse(409, { error: { code } }));

      const outcome = await ownerFetch("user-1", "/uploads/resume", {}, "fallback", language);

      expect(outcome).toEqual({ ok: false, message });
    }
  });
});

describe("a failure of a profile file that has no code, in both languages", () => {
  it.each([
    [
      "no connection for the address",
      [null],
      "Gagal terhubung ke server.",
      "Could not reach the server.",
    ],
    [
      "a refused address",
      [500],
      "Gagal mengunggah berkas. Coba lagi.",
      "Could not upload the file. Try again.",
    ],
    [
      "an answer without an address",
      [200],
      "Respons unggahan tidak valid.",
      "The upload failed because the server sent an invalid response.",
    ],
  ])("names %s", async (_case, statuses, indonesian, english) => {
    for (const [language, message] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      answerInTurn(...statuses.map((status) => (status ? jsonResponse(status) : null)));

      expect(await uploadResumeIn(language)).toEqual({ ok: false, message });
    }
  });

  it.each([
    [
      "storage that refuses the bytes",
      [403],
      "Gagal mengunggah berkas ke penyimpanan.",
      "Could not upload the file to storage.",
    ],
    [
      "no connection for the record",
      [200, null],
      "Gagal terhubung ke server.",
      "Could not reach the server.",
    ],
    [
      "a refused record",
      [200, 500],
      "Gagal mengunggah berkas. Coba lagi.",
      "Could not upload the file. Try again.",
    ],
  ])("names %s", async (_case, statuses, indonesian, english) => {
    for (const [language, message] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      answerInTurn(granted(), ...statuses.map((status) => (status ? jsonResponse(status) : null)));
      answerStorageUploadsWithFetch();

      expect(await uploadResumeIn(language)).toEqual({ ok: false, message });
    }
  });

  it.each([
    [
      "a .doc file",
      new File(["x"], "cv.doc", { type: "application/msword" }),
      "Simpan ulang sebagai .docx atau PDF.",
      "This file type is not supported. Save the file as .docx or PDF, then upload it.",
    ],
    [
      "a file of another type",
      new File(["x"], "cv.txt", { type: "text/plain" }),
      "Tipe berkas tidak didukung.",
      "This file type is not supported.",
    ],
    [
      "an empty file",
      new File([], "cv.pdf", { type: "application/pdf" }),
      "Berkas kosong. Pilih berkas lain.",
      "The file is empty. Choose another file.",
    ],
    [
      "a file over the limit",
      new File([new Uint8Array(10 * 1024 * 1024 + 1)], "cv.pdf", { type: "application/pdf" }),
      "Ukuran berkas melebihi batas.",
      "The file is larger than the limit.",
    ],
  ])("refuses %s before any request", async (_case, file, indonesian, english) => {
    answerInTurn();

    expect(await uploadResumeIn("id", file)).toEqual({ ok: false, message: indonesian });
    expect(await uploadResumeIn("en", file)).toEqual({ ok: false, message: english });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["no connection", null, "Gagal terhubung ke server.", "Could not reach the server."],
    [
      "a failed reading",
      500,
      "Gagal membaca CV. Isi profil secara manual.",
      "Could not read the CV. Fill in your profile yourself.",
    ],
  ])("names %s of a CV", async (_case, status, indonesian, english) => {
    for (const [language, message] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      answerInTurn(status ? jsonResponse(status) : null);

      expect(await readStoredResume("user-1", language)).toEqual({ ok: false, message });
    }
  });

  it("says in English why the record of an uploaded file was refused", async () => {
    const refusal = jsonResponse(409, { error: { code: "profile_resume_signature_mismatch" } });
    answerInTurn(granted(), jsonResponse(200), refusal);
    answerStorageUploadsWithFetch();

    expect(await uploadResumeIn("en")).toEqual({
      ok: false,
      message: "The content of the CV file does not match its file type.",
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("names no connection of an owner request", async () => {
    for (const [language, message] of [
      ["id", "Gagal terhubung ke server."],
      ["en", "Could not reach the server."],
    ] as const) {
      answerInTurn(null);

      const outcome = await ownerFetch("user-1", "/uploads/resume", {}, "fallback", language);

      expect(outcome).toEqual({ ok: false, message });
    }
  });
});

describe("asking for the upload address of a profile file", () => {
  it("names the size of the very file that goes to storage", async () => {
    const { upload, fetchMock, file, outcome } = await startUploadingAResume();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];

    expect(JSON.parse(String(init.body))).toEqual({
      fileName: "cv.pdf",
      mimeType: "application/pdf",
      sizeBytes: 10,
    });
    expect(upload.body).toBe(file);

    upload.answer(200);
    await outcome;
  });

  it("says to load the page again when the request is refused as incomplete", async () => {
    answerInTurn(jsonResponse(400, { error: { code: "profile_file_invalid_payload" } }));

    expect(await uploadResumeIn("id")).toEqual({
      ok: false,
      message: "Muat ulang halaman, lalu unggah berkas sekali lagi.",
    });
  });
});

describe("choosing an empty profile file", () => {
  it.each([
    ["avatar", "image/png", "me.png"],
    ["banner", "image/png", "cover.png"],
    ["resume", "application/pdf", "cv.pdf"],
    ["certification", "application/pdf", "proof.pdf"],
  ] as const)("refuses it for the %s before any request", async (kind, mimeType, fileName) => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await uploadProfileFile(
      "user-1",
      kind,
      { uploadUrlPath: "/uploads/resume/upload-url", recordPath: "/uploads/resume" },
      new File([], fileName, { type: mimeType }),
      createUploadProgress(),
      "id",
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ok: false, message: "Berkas kosong. Pilih berkas lain." });
  });
});

describe("a refusal that any route can send, on a profile file", () => {
  it("is said in the language it is handed", async () => {
    answerInTurn(jsonResponse(401, { error: { code: "unauthenticated" } }));

    const outcome = await ownerFetch("user-1", "/resume", { method: "DELETE" }, "Gagal.", "en");

    expect(outcome).toEqual({
      ok: false,
      message: "Your session has ended. Sign in again, then try again.",
    });
  });
});
