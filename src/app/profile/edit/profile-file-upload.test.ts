// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createUploadProgress } from "@/lib/media/upload-progress";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { uploadProfileFile } from "./profile-file-upload";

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
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "profile_file_invalid_payload" } }), {
            status: 400,
          }),
      ),
    );
    const file = new File(["0123456789"], "cv.pdf", { type: "application/pdf" });

    const outcome = await uploadProfileFile(
      "user-1",
      "resume",
      { uploadUrlPath: "/uploads/resume/upload-url", recordPath: "/uploads/resume" },
      file,
      createUploadProgress(),
    );

    expect(outcome).toEqual({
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
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(outcome).toEqual({ ok: false, message: "Berkas kosong. Pilih berkas lain." });
  });
});
