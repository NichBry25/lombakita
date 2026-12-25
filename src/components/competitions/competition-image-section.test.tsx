// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { CompetitionImageSection } from "./competition-image-section";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderSectionWithOneImage = () =>
  render(
    <UIPrimitivesProvider>
      <CompetitionImageSection
        competitionId="competition-1"
        apiBasePath="/api/v1/reposts"
        heading="Gambar"
        helpText="Poster lomba."
        initialImages={[{ id: "image-1", previewUrl: null }]}
        expectedUserId="user-1"
      />
    </UIPrimitivesProvider>,
  );

describe("removing an image of a competition", () => {
  it("opens from a red icon-only button", () => {
    renderSectionWithOneImage();

    const trash = screen.getByRole("button", { name: "Hapus gambar 1" });

    expect(trash.getAttribute("data-tone")).toBe("danger");
  });

  it("ends in a red main button", () => {
    renderSectionWithOneImage();
    fireEvent.click(screen.getByRole("button", { name: "Hapus gambar 1" }));

    const dialog = screen.getByRole("alertdialog");
    const mainButton = within(dialog).getByRole("button", { name: "Hapus gambar" });

    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });
});

describe("the progress of an image upload", () => {
  const startUploadingTwoImages = async () => {
    const jsonAnswer = (body: unknown) => new Response(JSON.stringify(body), { status: 201 });
    let attachedCount = 1;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/image-upload-url")) {
          return jsonAnswer({ uploadUrl: "https://storage.example.test/put", fileKey: "key-1" });
        }
        attachedCount += 1;
        return jsonAnswer({ image: { id: `image-${attachedCount}`, previewUrl: null } });
      }),
    );
    const uploads = stubStorageUploads();
    renderSectionWithOneImage();
    const files = [30, 70].map(
      (byteLength) =>
        new File([new Uint8Array(byteLength)], `poster-${byteLength}.png`, { type: "image/png" }),
    );
    fireEvent.change(document.getElementById("repost-image-input")!, { target: { files } });
    await waitFor(() => expect(uploads).toHaveLength(1));
    return uploads;
  };

  const uploadButton = () => screen.getByRole("button", { name: "Unggah" });

  const percentShown = () => screen.getByRole("progressbar").getAttribute("aria-valuenow");

  it("shows one bar over the bytes of all the chosen images until the last is stored", async () => {
    const uploads = await startUploadingTwoImages();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(uploadButton().getAttribute("aria-busy")).toBe("true");

    act(() => uploads[0]!.sendBytes(30));
    expect(percentShown()).toBe("30");

    act(() => uploads[0]!.answer(200));
    await waitFor(() => expect(uploads).toHaveLength(2));
    act(() => uploads[1]!.sendBytes(70));
    expect(percentShown()).toBe("100");

    act(() => uploads[1]!.answer(200));
    expect(await screen.findByText("3 dari 10 gambar")).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });

  it("shows no bar after a refused upload and names the refusal", async () => {
    const uploads = await startUploadingTwoImages();

    act(() => uploads[0]!.answer(403));

    expect(await screen.findByText("Gambar gagal diunggah. Coba lagi.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
