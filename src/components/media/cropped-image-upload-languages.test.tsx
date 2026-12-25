// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { AVATAR_FRAME } from "@/lib/media/image-frames";
import { CroppedImageUpload } from "./cropped-image-upload";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const COPY = {
  frame: AVATAR_FRAME,
  shape: "blob" as const,
  rules: { maxBytes: 1000, mimeTypes: ["image/jpeg"] },
  basePath: "/api/v1/users/me/profile/uploads/avatar",
  modalTitle: "Caller title",
  saveLabel: "Caller save",
  uploadLabel: "Caller upload",
  removeLabel: "Caller remove",
  uploadedMessage: "Caller uploaded.",
  removedMessage: "Caller removed.",
  hint: "Caller hint",
};

const renderUpload = (currentUrl: string | null = null): HTMLElement =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <CroppedImageUpload
          expectedUserId="user-1"
          currentUrl={currentUrl}
          preview={null}
          copy={COPY}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  ).container;

const pickFile = (container: HTMLElement, type: string) =>
  fireEvent.change(container.querySelector('input[type="file"]')!, {
    target: { files: [new File(["x"], "photo", { type })] },
  });

const openCropPopUp = () => {
  pickFile(renderUpload(), "image/jpeg");
  return screen.getByRole("dialog", { name: "Caller title" });
};

const answerEveryRequest = (status: number) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status })),
  );
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: () => "blob:photo", revokeObjectURL: () => {} }),
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the picture upload in English", () => {
  it("names a file of the wrong type", async () => {
    pickFile(renderUpload(), "text/plain");

    expect(await screen.findByText("This file type is not supported.")).toBeTruthy();
  });

  it("names the zoom, the crop area, its hint and the cancel button of the pop-up", () => {
    const dialog = openCropPopUp();

    expect(within(dialog).getByRole("slider", { name: "Zoom in" })).toBeTruthy();
    const area = within(dialog).getByRole("group", { name: "Crop area of the picture" });
    const hint = document.getElementById(area.getAttribute("aria-describedby")!);
    expect(hint?.textContent).toBe(
      "Drag the picture or use the arrow keys to set its position. Only the part inside the frame is saved.",
    );
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Caller save" })).toBeTruthy();
  });

  it("says in the pop-up that a picture it cannot crop is not uploaded", async () => {
    const dialog = openCropPopUp();

    fireEvent.click(within(dialog).getByRole("button", { name: "Caller save" }));

    expect(
      await within(dialog).findByText("Could not upload the picture. Try again."),
    ).toBeTruthy();
  });

  // The real editor crops, so the canvas and the measurements that jsdom lacks are stood in.
  it("says in the pop-up why the cropped picture was refused", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 496,
    } as DOMRect);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(992);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(640);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: () => {},
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((deliver) =>
      deliver(new Blob(["0123456789"], { type: "image/jpeg" })),
    );
    answerEveryRequest(500);
    const dialog = openCropPopUp();
    fireEvent.load(dialog.querySelector("img")!);

    fireEvent.click(within(dialog).getByRole("button", { name: "Caller save" }));

    expect(
      await within(dialog).findByText("Could not upload the picture. Try again."),
    ).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("names a failed delete of the stored picture", async () => {
    answerEveryRequest(500);
    renderUpload("https://files.test/photo.jpg");

    fireEvent.click(screen.getByRole("button", { name: "Caller remove" }));

    expect(await screen.findByText("Could not delete the picture. Try again.")).toBeTruthy();
  });
});
