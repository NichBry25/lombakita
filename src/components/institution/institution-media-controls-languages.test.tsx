// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// jsdom has no canvas, so the editor is replaced by one that hands back a cropped file at once.
vi.mock("@/components/media/image-crop-editor", () => ({
  ImageCropEditor: ({ apiRef }: { apiRef: { current: unknown } }) => {
    apiRef.current = {
      getCropped: async () => new File(["0123456789"], "photo.jpg", { type: "image/jpeg" }),
    };
    return null;
  },
}));

import { InstitutionBannerUpload, InstitutionLogoUpload } from "./institution-media-controls";

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const answerWith = (body: unknown) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(body)),
  );
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each([
  {
    control: InstitutionLogoUpload,
    pick: "Logo",
    remove: "Delete the institution logo",
    hint: "JPG, PNG or WebP · max. 5 MB",
    cropTitle: "Adjust the institution logo",
    save: "Save logo",
    removed: "Institution logo deleted.",
    uploaded: "Institution logo updated.",
  },
  {
    control: InstitutionBannerUpload,
    pick: "Cover",
    remove: "Delete the institution cover",
    hint: "JPG, PNG or WebP · max. 8 MB · cropped to 1584×396",
    cropTitle: "Adjust the institution cover",
    save: "Save cover",
    removed: "Institution cover deleted.",
    uploaded: "Institution cover updated.",
  },
])("the picture control $pick in English", (picture) => {
  const renderPicture = (): HTMLElement => {
    const Control = picture.control;
    return render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <Control
            expectedUserId="user-1"
            institutionSlug="academy"
            currentUrl="https://files.test/picture.jpg"
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    ).container;
  };

  it("names both buttons and the file rule", () => {
    renderPicture();

    expect(screen.getByRole("button", { name: picture.pick })).toBeTruthy();
    expect(screen.getByRole("button", { name: picture.remove })).toBeTruthy();
    expect(screen.getByText(picture.hint)).toBeTruthy();
  });

  it("says that the picture is deleted", async () => {
    answerWith({});
    renderPicture();

    fireEvent.click(screen.getByRole("button", { name: picture.remove }));

    expect(await screen.findByText(picture.removed)).toBeTruthy();
  });

  it("names the pop-up and says that the picture is updated", async () => {
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: () => "blob:photo", revokeObjectURL: () => {} }),
    );
    const { answerStorageUploadsWithFetch } = await import("@/test/fake-storage-upload");
    answerWith({ uploadUrl: "https://storage.example.test/put", fileKey: "picture-1" });
    answerStorageUploadsWithFetch();
    const container = renderPicture();
    const picked = new File(["x"], "photo.jpg", { type: "image/jpeg" });
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [picked] },
    });

    const dialog = screen.getByRole("dialog", { name: picture.cropTitle });
    fireEvent.click(within(dialog).getByRole("button", { name: picture.save }));

    expect(await screen.findByText(picture.uploaded)).toBeTruthy();
  });
});
