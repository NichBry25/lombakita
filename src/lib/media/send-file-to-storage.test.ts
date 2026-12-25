// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { sendFileToStorage } from "./send-file-to-storage";
import { createUploadProgress } from "./upload-progress";

const UPLOAD_URL = "https://storage.example.test/put?signed=1";
const FILE = new File(["0123456789"], "bukti.pdf", { type: "application/pdf" });

const sendFile = () => {
  const progress = { ...createUploadProgress(), reportSentBytes: vi.fn() };
  const answer = sendFileToStorage({
    uploadUrl: UPLOAD_URL,
    contentType: "application/pdf",
    file: FILE,
    progress,
  });
  return { answer, progress };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sending a file to storage", () => {
  it("puts the file at the address with the content type as the one header and no credentials", () => {
    const uploads = stubStorageUploads();

    void sendFile();

    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.method).toBe("PUT");
    expect(uploads[0]!.url).toBe(UPLOAD_URL);
    expect(uploads[0]!.headers).toEqual({ "Content-Type": "application/pdf" });
    expect(uploads[0]!.withCredentials).toBe(false);
    expect(uploads[0]!.body).toBe(FILE);
  });

  it("reports the sent bytes of the file in order", () => {
    const uploads = stubStorageUploads();
    const { progress } = sendFile();

    uploads[0]!.sendBytes(3);
    uploads[0]!.sendBytes(7);
    uploads[0]!.sendBytes(10);

    expect(progress.reportSentBytes.mock.calls).toEqual([
      [FILE, 3],
      [FILE, 7],
      [FILE, 10],
    ]);
  });

  it.each([
    [200, true],
    [299, true],
    [403, false],
    [300, false],
  ])("answers the status %i with ok %s", async (status, ok) => {
    const uploads = stubStorageUploads();
    const { answer } = sendFile();

    uploads[0]!.answer(status);

    expect(await answer).toEqual({ ok });
  });

  it("rejects when the connection breaks", async () => {
    const uploads = stubStorageUploads();
    const { answer } = sendFile();

    uploads[0]!.breakConnection();

    await expect(answer).rejects.toThrow(TypeError);
  });

  it("rejects when the browser aborts the request", async () => {
    const uploads = stubStorageUploads();
    const { answer } = sendFile();

    uploads[0]!.onabort?.();

    await expect(answer).rejects.toThrow(TypeError);
  });
});
