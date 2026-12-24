// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { OwnerResume } from "@/server/user-profile/profile-collections-core";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  uploadProfileFile: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("./profile-file-upload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./profile-file-upload")>()),
  uploadProfileFile: mocks.uploadProfileFile,
}));
vi.mock("./cv-reading-panel", () => ({ CvReadingPanel: () => null }));

import { ResumeSection } from "./profile-media-controls";

const STORED_RESUME: OwnerResume = {
  fileName: "cv-lama.pdf",
  sizeBytes: 2048,
  mimeType: "application/pdf",
  isPublic: false,
  downloadUrl: null,
};

const NEW_FILE = new File(["%PDF-1.4"], "cv-baru.pdf", { type: "application/pdf" });

const renderSection = (resume: OwnerResume | null) => {
  const { container } = render(
    <UIPrimitivesProvider>
      <ResumeSection expectedUserId="user-1" resume={resume} onImported={vi.fn()} />
    </UIPrimitivesProvider>,
  );
  return container.querySelector<HTMLInputElement>('input[type="file"]')!;
};

const pickFile = (input: HTMLInputElement) => {
  fireEvent.change(input, { target: { files: [NEW_FILE] } });
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("replacing a stored resume", () => {
  it("asks first and uploads nothing until Ganti resume is pressed", async () => {
    mocks.uploadProfileFile.mockResolvedValue({ ok: true });
    pickFile(renderSection(STORED_RESUME));

    const dialog = screen.getByRole("dialog", { name: "Ganti resume?" });
    expect(dialog.textContent).toContain("cv-lama.pdf akan diganti dengan cv-baru.pdf.");
    expect(mocks.uploadProfileFile).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Ganti" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.uploadProfileFile).toHaveBeenCalledWith(
      "user-1",
      "resume",
      { uploadUrlPath: "/uploads/resume/upload-url", recordPath: "/uploads/resume" },
      NEW_FILE,
    );
  });

  it("keeps the stored resume when Batal is pressed", () => {
    pickFile(renderSection(STORED_RESUME));

    fireEvent.click(screen.getByRole("button", { name: "Batal" }));

    expect({
      open: screen.queryByRole("dialog") !== null,
      uploads: mocks.uploadProfileFile.mock.calls.length,
    }).toEqual({ open: false, uploads: 0 });
  });

  it("shows a failed upload inside the pop-up", async () => {
    mocks.uploadProfileFile.mockResolvedValue({ ok: false, message: "Gagal mengunggah berkas." });
    pickFile(renderSection(STORED_RESUME));

    fireEvent.click(screen.getByRole("button", { name: "Ganti" }));

    const dialog = screen.getByRole("dialog", { name: "Ganti resume?" });
    await waitFor(() => expect(dialog.textContent).toContain("Gagal mengunggah berkas."));
  });
});

describe("the stored resume row", () => {
  it("puts the file name and the view action in the same file row", () => {
    renderSection({ ...STORED_RESUME, downloadUrl: "https://r2.example/cv" });

    const viewLink = screen.getByRole("link", { name: "Lihat" });
    const row = viewLink.closest(".file-row");
    expect(row?.querySelector(".file-row-name")?.textContent).toBe("cv-lama.pdf");
    expect(row?.querySelector(".file-row-actions")?.contains(viewLink)).toBe(true);
  });
});

describe("the control that opens the resume picker", () => {
  it.each([
    ["a stored resume", STORED_RESUME],
    ["no resume yet", null],
  ])("is an outline button with the upload word for %s", (_case, resume) => {
    const input = renderSection(resume);
    const opensPicker = vi.spyOn(input, "click");

    const button = screen.getByRole("button", { name: "Unggah resume" });
    fireEvent.click(button);

    expect(button.getAttribute("data-variant")).toBe("outline");
    expect(button.textContent).toBe("Unggah");
    expect(opensPicker).toHaveBeenCalledTimes(1);
  });
});

describe("the first resume", () => {
  it("uploads at once without a pop-up", async () => {
    mocks.uploadProfileFile.mockResolvedValue({ ok: true });
    pickFile(renderSection(null));

    await waitFor(() => expect(mocks.uploadProfileFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
