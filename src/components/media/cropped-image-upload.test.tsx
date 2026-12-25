// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { AVATAR_FRAME } from "@/lib/media/image-frames";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { CroppedImageUpload } from "./cropped-image-upload";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

// jsdom has no canvas, so the editor is replaced by one that hands back a cropped file at once.
vi.mock("./image-crop-editor", () => ({
  ImageCropEditor: ({ apiRef }: { apiRef: { current: unknown } }) => {
    apiRef.current = {
      getCropped: async () => new File(["0123456789"], "foto.jpg", { type: "image/jpeg" }),
    };
    return null;
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const startSavingACroppedImage = async () => {
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: () => "blob:foto", revokeObjectURL: () => {} }),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/upload-url")
        ? new Response(
            JSON.stringify({ uploadUrl: "https://storage.example.test/put", fileKey: "avatar-1" }),
          )
        : new Response("{}"),
    ),
  );
  const uploads = stubStorageUploads();
  const { container } = render(
    <UIPrimitivesProvider>
      <CroppedImageUpload
        expectedUserId="user-1"
        currentUrl={null}
        preview={null}
        copy={{
          frame: AVATAR_FRAME,
          shape: "blob",
          rules: { maxBytes: 1000, mimeTypes: ["image/jpeg"] },
          basePath: "/api/v1/users/me/profile/uploads/avatar",
          modalTitle: "Sesuaikan foto profil",
          saveLabel: "Simpan",
          uploadLabel: "Ganti foto",
          removeLabel: "Hapus foto profil",
          uploadedMessage: "Foto profil diperbarui.",
          removedMessage: "Foto profil dihapus.",
          hint: "JPG",
        }}
      />
    </UIPrimitivesProvider>,
  );
  const picked = new File(["x"], "foto.jpg", { type: "image/jpeg" });
  fireEvent.change(container.querySelector('input[type="file"]')!, {
    target: { files: [picked] },
  });
  const dialog = screen.getByRole("dialog", { name: "Sesuaikan foto profil" });
  const save = within(dialog).getByRole("button", { name: "Simpan" });
  fireEvent.click(save);
  await waitFor(() => expect(uploads).toHaveLength(1));
  return { upload: uploads[0]!, dialog, save };
};

describe("the progress of a cropped image upload", () => {
  it("shows one bar inside the pop-up and moves it with the sent bytes", async () => {
    const { upload, dialog, save } = await startSavingACroppedImage();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(save.getAttribute("aria-busy")).toBe("true");

    act(() => upload.sendBytes(4));
    expect(within(dialog).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40");

    act(() => upload.answer(200));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows no bar after a refused upload and keeps the refusal in the pop-up", async () => {
    const { upload, dialog } = await startSavingACroppedImage();

    act(() => upload.answer(403));

    await waitFor(() =>
      expect(dialog.textContent).toContain("Gagal mengunggah berkas ke penyimpanan."),
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
