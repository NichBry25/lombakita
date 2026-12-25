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
  const pick = await screen.findByRole("button", { name: "Unggah" });
  const file = new File(["0123456789"], "qris.png", { type: "image/png" });
  fireEvent.change(document.getElementById("pi-qris")!, { target: { files: [file] } });
  await waitFor(() => expect(uploads).toHaveLength(1));
  return { upload: uploads[0]!, pick };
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
