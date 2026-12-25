// @vitest-environment jsdom

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider, useModal } from "@/components/ui/primitives";
import { createUploadProgress, type UploadProgress } from "@/lib/media/upload-progress";
import { UploadProgressBar } from "./upload-progress-bar";

const FILE = new File([new Uint8Array(100)], "berkas.pdf");

function PopUpOpener({ progress }: { progress: UploadProgress }) {
  const { openModal } = useModal();
  return (
    <button
      type="button"
      onClick={() =>
        openModal({
          title: "Unggah",
          body: <UploadProgressBar progress={progress} />,
          actions: [{ label: "Tutup" }],
        })
      }
    >
      Buka
    </button>
  );
}

describe("the upload progress bar", () => {
  it("draws nothing while no upload runs", () => {
    const { container } = render(<UploadProgressBar progress={createUploadProgress()} />);

    expect(container.innerHTML).toBe("");
  });

  it("is a progress bar from 0 to 100 with the value of the upload", () => {
    const progress = createUploadProgress();
    render(<UploadProgressBar progress={progress} />);

    act(() => progress.begin([FILE]));
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");

    act(() => progress.reportSentBytes(FILE, 40));
    expect(bar.getAttribute("aria-valuenow")).toBe("40");

    act(() => progress.end());
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it.each([
    ["id", "Berkas sedang diunggah"],
    ["en", "File is uploading"],
  ] as const)("is named in the language %s", (language, name) => {
    const progress = createUploadProgress();
    progress.begin([FILE]);

    render(
      <LanguageProvider language={language}>
        <UploadProgressBar progress={progress} />
      </LanguageProvider>,
    );

    expect(screen.getByRole("progressbar", { name })).toBeTruthy();
  });

  it("follows the upload inside a pop-up body that its opener does not render again", () => {
    const progress = createUploadProgress();
    render(
      <UIPrimitivesProvider>
        <PopUpOpener progress={progress} />
      </UIPrimitivesProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Buka" }));
    const dialog = screen.getByRole("dialog");

    act(() => progress.begin([FILE]));
    act(() => progress.reportSentBytes(FILE, 75));

    expect(within(dialog).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("75");
  });
});
