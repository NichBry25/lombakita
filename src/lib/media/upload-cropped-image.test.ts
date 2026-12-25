// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

  await deleteUploadedImage("user-42", "/api/v1/institutions/academy/profile/logo");

  expect(fetchMock).toHaveBeenCalledWith(
    "/api/v1/institutions/academy/profile/logo",
    expect.objectContaining({ method: "DELETE" }),
  );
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
    );

    expect(outcome).toEqual({
      ok: false,
      message: "Muat ulang halaman, lalu unggah berkas sekali lagi.",
    });
  },
);
