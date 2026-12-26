// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import {
  PaymentInstructionsSection,
  type PaymentInstructionsHandle,
} from "./payment-instructions-section";

afterEach(() => {
  vi.unstubAllGlobals();
});

const startUploadingAQris = async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/qris-upload-url")
        ? new Response(
            JSON.stringify({
              uploadUrl: "https://storage.example.test/put",
              r2Key: "qris-1",
              contentType: "image/png",
            }),
          )
        : new Response(JSON.stringify({ instructions: null })),
    ),
  );
  const uploads = stubStorageUploads();
  renderSection();
  const { pick, file } = await chooseAQris();
  await waitFor(() => expect(uploads).toHaveLength(1));
  return { upload: uploads[0]!, pick, file };
};

const renderSection = () =>
  render(
    <UIPrimitivesProvider>
      <PaymentInstructionsSection
        institutionSlug="institusi-contoh"
        expectedUserId="user-1"
        handleRef={createRef<PaymentInstructionsHandle>()}
        onUnsavedChange={vi.fn()}
      />
    </UIPrimitivesProvider>,
  );

const chooseAQris = async () => {
  const pick = await screen.findByRole("button", { name: "Unggah" });
  const file = new File(["0123456789"], "qris.png", { type: "image/png" });
  fireEvent.change(document.getElementById("pi-qris")!, { target: { files: [file] } });
  return { pick, file };
};

describe("the progress of a QRIS upload", () => {
  it.each([
    [200, "QRIS terunggah. Simpan untuk menerapkannya."],
    [403, "QRIS gagal diunggah ke penyimpanan."],
  ])("shows one bar until the upload answered %i is over", async (status, sentence) => {
    const { upload, pick } = await startUploadingAQris();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(pick.getAttribute("aria-busy")).toBe("true");

    act(() => upload.answer(status));

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("sends the file with the content type the server signed", async () => {
    const { upload } = await startUploadingAQris();

    expect(upload.headers).toEqual({ "Content-Type": "image/png" });
  });
});

describe("asking for the upload address of a QRIS", () => {
  it("names the size of the very file that goes to storage", async () => {
    const { upload, file } = await startUploadingAQris();
    const [, init] = vi
      .mocked(fetch)
      .mock.calls.find(([url]) => String(url).endsWith("/qris-upload-url"))!;

    expect(JSON.parse(String(init?.body))).toEqual({ fileName: "qris.png", sizeBytes: 10 });
    expect(upload.body).toBe(file);
  });

  it.each([
    [
      "payment_instructions_qris_size_invalid",
      "Muat ulang halaman, lalu unggah berkas sekali lagi.",
    ],
    ["payment_instructions_qris_too_large", "Berkas terlalu besar (1 KB). Maksimal 5.0 MB."],
  ])("says what to do when the request is refused with %s", async (code, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/qris-upload-url")
          ? new Response(JSON.stringify({ error: { code } }), { status: 422 })
          : new Response(JSON.stringify({ instructions: null })),
      ),
    );
    renderSection();

    await chooseAQris();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("choosing an empty QRIS file", () => {
  it("refuses it before any request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/qris-upload-url")
          ? new Response("{}", { status: 400 })
          : new Response(JSON.stringify({ instructions: null })),
      ),
    );
    renderSection();
    await screen.findByRole("button", { name: "Unggah" });
    const file = new File([], "qris.png", { type: "image/png" });

    fireEvent.change(document.getElementById("pi-qris")!, { target: { files: [file] } });
    await act(async () => {});

    const askedAddresses = vi
      .mocked(fetch)
      .mock.calls.map(([url]) => String(url))
      .filter((url) => url.endsWith("/qris-upload-url"));
    expect(askedAddresses).toEqual([]);
    expect(screen.getByText("Berkas kosong. Pilih berkas lain.")).toBeTruthy();
  });
});
