// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";
import { deleteUploadedImage, uploadCroppedImage } from "./upload-cropped-image";
import { createUploadProgress } from "./upload-progress";

const fetchMock = vi.fn();

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  answerStorageUploadsWithFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("asks for the presigned address at the upload-url path under the base path", async () => {
  const rules = { mimeTypes: ["image/png"], maxBytes: 1000 };
  const file = new File(["x"], "logo.png", { type: "image/png" });
  fetchMock
    .mockResolvedValueOnce(
      jsonResponse(201, {
        uploadUrl: "https://upload.example.test/put",
        fileKey: "institution-logos/inst_1/key",
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(jsonResponse(200, {}));

  await uploadCroppedImage(
    "user-42",
    "/api/v1/institutions/academy/profile/logo",
    rules,
    file,
    createUploadProgress(),
    "id",
  );

  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    "/api/v1/institutions/academy/profile/logo/upload-url",
    expect.objectContaining({ method: "POST" }),
  );
  expect(fetchMock).toHaveBeenNthCalledWith(
    3,
    "/api/v1/institutions/academy/profile/logo",
    expect.objectContaining({ method: "PUT" }),
  );
});

it("deletes at the base path", async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse(200, {}));

  await deleteUploadedImage("user-42", "/api/v1/institutions/academy/profile/logo", "id");

  expect(fetchMock).toHaveBeenCalledWith(
    "/api/v1/institutions/academy/profile/logo",
    expect.objectContaining({ method: "DELETE" }),
  );
});

const AVATAR_PATH = "/api/v1/users/me/profile/uploads/avatar";
const RULES = { mimeTypes: ["image/png"], maxBytes: 4 };
const PICTURE = new File(["x"], "logo.png", { type: "image/png" });

// An answer of null stands for a connection that cannot be made.
const answerInTurn = (...answers: Array<Response | null>) => {
  fetchMock.mockReset();
  for (const answer of answers) {
    if (answer) fetchMock.mockResolvedValueOnce(answer);
    else fetchMock.mockRejectedValueOnce(new Error("offline"));
  }
};

const granted = () =>
  jsonResponse(200, { uploadUrl: "https://upload.example.test/put", fileKey: "key-1" });

const uploadIn = (language: AppLanguage, file: File = PICTURE) =>
  uploadCroppedImage("user-42", AVATAR_PATH, RULES, file, createUploadProgress(), language);

describe("the sentence of each refusal code of a picture, in both languages", () => {
  it.each([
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
      "profile_file_invalid_key",
      "Unggahan tidak cocok dengan akun ini. Unggah ulang berkas Anda.",
      "The upload does not match this account. Upload your file again.",
    ],
    [
      "profile_file_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File uploads are not available right now. Try again later.",
    ],
    [
      "institution_profile_invalid_value",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
      "Reload the page, then upload the file again.",
    ],
    [
      "profile_file_invalid_payload",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
      "Reload the page, then upload the file again.",
    ],
    [
      "institution_profile_storage_unavailable",
      "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
      "File uploads are not available right now. Try again later.",
    ],
    [
      "forbidden",
      "Hanya pemilik institusi yang dapat mengubah gambar institusi.",
      "Only an owner of the institution can change its pictures.",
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

      expect(await uploadIn(language)).toEqual({ ok: false, message });
    }
  });
});

describe("a failure of a picture that has no code, in both languages", () => {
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
      "Gagal mengunggah gambar. Coba lagi.",
      "Could not upload the picture. Try again.",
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
      answerInTurn(...statuses.map((status) => (status ? jsonResponse(status, {}) : null)));

      expect(await uploadIn(language)).toEqual({ ok: false, message });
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
      "Gagal mengunggah gambar. Coba lagi.",
      "Could not upload the picture. Try again.",
    ],
  ])("names %s", async (_case, statuses, indonesian, english) => {
    for (const [language, message] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      answerInTurn(
        granted(),
        ...statuses.map((status) => (status ? jsonResponse(status, {}) : null)),
      );

      expect(await uploadIn(language)).toEqual({ ok: false, message });
    }
  });

  it.each([
    [
      "a file of another type",
      new File(["x"], "logo.gif", { type: "image/gif" }),
      "Tipe berkas tidak didukung.",
      "This file type is not supported.",
    ],
    [
      "a file over the limit",
      new File(["12345"], "logo.png", { type: "image/png" }),
      "Ukuran berkas melebihi batas.",
      "The file is larger than the limit.",
    ],
  ])("refuses %s before any request", async (_case, file, indonesian, english) => {
    expect(await uploadIn("id", file)).toEqual({ ok: false, message: indonesian });
    expect(await uploadIn("en", file)).toEqual({ ok: false, message: english });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["no connection", null, "Gagal terhubung ke server.", "Could not reach the server."],
    [
      "a refused delete",
      500,
      "Gagal menghapus gambar. Coba lagi.",
      "Could not delete the picture. Try again.",
    ],
  ])("names %s of a delete", async (_case, status, indonesian, english) => {
    for (const [language, message] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      answerInTurn(status ? jsonResponse(status, {}) : null);

      const outcome = await deleteUploadedImage("user-42", AVATAR_PATH, language);

      expect(outcome).toEqual({ ok: false, message });
    }
  });
});

const rulesForPng = { mimeTypes: ["image/png"], maxBytes: 1000 };

it("asks for the address with the size of the very file that goes to storage", async () => {
  const file = new File(["0123456789"], "logo.png", { type: "image/png" });
  fetchMock
    .mockResolvedValueOnce(
      jsonResponse(201, { uploadUrl: "https://upload.example.test/put", fileKey: "key" }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(jsonResponse(200, {}));

  await uploadCroppedImage(
    "user-42",
    "/api/v1/institutions/academy/profile/logo",
    rulesForPng,
    file,
    createUploadProgress(),
    "id",
  );

  expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toEqual({
    fileName: "logo.png",
    mimeType: "image/png",
    sizeBytes: 10,
  });
  expect(fetchMock.mock.calls[1]![1].body).toBe(file);
});

it.each(["institution_profile_invalid_value", "profile_file_invalid_payload"])(
  "says to load the page again when the address is refused with %s",
  async (code) => {
    const file = new File(["x"], "logo.png", { type: "image/png" });
    fetchMock.mockResolvedValueOnce(jsonResponse(400, { error: { code } }));

    const outcome = await uploadCroppedImage(
      "user-42",
      "/api/v1/institutions/academy/profile/logo",
      rulesForPng,
      file,
      createUploadProgress(),
      "id",
    );

    expect(outcome).toEqual({
      ok: false,
      message: "Muat ulang halaman, lalu unggah berkas sekali lagi.",
    });
  },
);

describe("a refusal that any route can send, on a picture", () => {
  it("is said in the language it is handed", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: { code: "unauthenticated" } }));

    const outcome = await deleteUploadedImage("user-42", "/api/v1/users/me/profile/avatar", "en");

    expect(outcome).toEqual({
      ok: false,
      message: "Your session has ended. Sign in again, then try again.",
    });
  });
});
