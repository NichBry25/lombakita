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
  return { upload: uploads[0]!, progress, outcome, fetchMock };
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
