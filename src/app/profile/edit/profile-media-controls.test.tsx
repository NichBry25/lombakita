// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense, use, useState } from "react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { OwnerResume } from "@/server/user-profile/profile-collections-core";
import { stubStorageUploads } from "@/test/fake-storage-upload";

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
      <ResumeSection
        expectedUserId="user-1"
        resume={resume}
        onImported={vi.fn()}
        hasOpenInput={() => false}
        onImportStarted={vi.fn()}
        onImportFailed={vi.fn()}
        isCvImportPending={false}
      />
    </UIPrimitivesProvider>,
  );
  return container.querySelector<HTMLInputElement>('input[type="file"]')!;
};

const pickFile = (input: HTMLInputElement) => {
  fireEvent.change(input, { target: { files: [NEW_FILE] } });
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
      expect.anything(),
      "id",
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
  ])("is an outline button with the resume word for %s", (_case, resume) => {
    const input = renderSection(resume);
    const opensPicker = vi.spyOn(input, "click");

    const button = screen.getByRole("button", { name: "Resume" });
    fireEvent.click(button);

    expect(button.getAttribute("data-variant")).toBe("outline");
    expect(button.textContent).toBe("Resume");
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

// The mocked upload is handed the real one here, so the bytes travel the path the page uses.
describe("the progress of a resume upload", () => {
  const startUploading = async (resume: OwnerResume | null) => {
    const actual =
      await vi.importActual<typeof import("./profile-file-upload")>("./profile-file-upload");
    mocks.uploadProfileFile.mockImplementation(actual.uploadProfileFile);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/upload-url")
          ? new Response(
              JSON.stringify({ uploadUrl: "https://storage.example.test/put", fileKey: "cv-1" }),
            )
          : new Response("{}"),
      ),
    );
    const uploads = stubStorageUploads();
    pickFile(renderSection(resume));
    if (resume) fireEvent.click(screen.getByRole("button", { name: "Ganti" }));
    await waitFor(() => expect(uploads).toHaveLength(1));
    return uploads[0]!;
  };

  const resumeButton = () => screen.getByRole("button", { name: "Resume" });

  it("shows one bar and marks the button Resume as busy for the first resume", async () => {
    const upload = await startUploading(null);

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(resumeButton().getAttribute("aria-busy")).toBe("true");

    act(() => upload.answer(200));

    expect(await screen.findByText("Resume diunggah.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(resumeButton().getAttribute("aria-busy")).toBeNull();
  });

  it("shows no bar after a refused first upload and names the refusal", async () => {
    const upload = await startUploading(null);

    act(() => upload.answer(403));

    expect(await screen.findByText("Gagal mengunggah berkas ke penyimpanan.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("shows the one bar of a replacement inside the pop-up", async () => {
    const upload = await startUploading(STORED_RESUME);
    const dialog = screen.getByRole("dialog", { name: "Ganti resume?" });

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(within(dialog).getByRole("progressbar")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Ganti" }).getAttribute("aria-busy")).toBe(
      "true",
    );

    act(() => upload.answer(200));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("disables Hapus resume during an upload without marking it busy", async () => {
    const upload = await startUploading(STORED_RESUME);
    const cardButtons = document.querySelector<HTMLElement>(".pf-resume-actions")!;
    const [resume, remove] = Array.from(cardButtons.querySelectorAll("button"));

    expect(resume!.getAttribute("aria-busy")).toBe("true");
    expect(remove!.disabled).toBe(true);
    expect(remove!.getAttribute("aria-busy")).toBeNull();

    await act(async () => upload.answer(200));
  });
});

describe("changing whether the resume is public", () => {
  it("disables the box and shows a spinner beside it until the answer", async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            answer = resolve;
          }),
      ),
    );
    renderSection(STORED_RESUME);
    const box = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Tampilkan resume di profil publik",
    });
    const row = box.closest(".pf-resume-check")!;
    expect(row.querySelector(".spinner")).toBeNull();

    fireEvent.click(box);

    expect(box.disabled).toBe(true);
    expect(box.getAttribute("aria-busy")).toBe("true");
    expect(row.querySelector(".spinner")).not.toBeNull();

    await act(async () => answer(new Response("{}")));

    expect(box.disabled).toBe(false);
    expect(box.getAttribute("aria-busy")).toBeNull();
    expect(row.querySelector(".spinner")).toBeNull();
  });
});

// A refresh of the page stays pending until the server answers, and only then shows the new resume,
// as the refresh of the router does.
const renderRefreshablePage = () => {
  let serveRefreshedPage: (resume: OwnerResume) => void = () => {};
  const RefreshablePage = () => {
    const [served, setServed] = useState<OwnerResume | Promise<OwnerResume>>(STORED_RESUME);
    const resume = served instanceof Promise ? use(served) : served;
    mocks.refresh.mockImplementationOnce(() => {
      const refreshed = new Promise<OwnerResume>((resolve) => {
        serveRefreshedPage = resolve;
      });
      setServed(refreshed);
    });
    return (
      <ResumeSection
        expectedUserId="user-1"
        resume={resume}
        onImported={vi.fn()}
        hasOpenInput={() => false}
        onImportStarted={vi.fn()}
        onImportFailed={vi.fn()}
        isCvImportPending={false}
      />
    );
  };
  render(
    <UIPrimitivesProvider>
      <Suspense fallback={null}>
        <RefreshablePage />
      </Suspense>
    </UIPrimitivesProvider>,
  );
  return (resume: OwnerResume) => serveRefreshedPage(resume);
};

describe("the page refresh after the visibility is saved", () => {
  it("keeps the box disabled and the info button away until the new value shows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );
    const serveRefreshedPage = renderRefreshablePage();
    const box = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "Tampilkan resume di profil publik",
    });
    const row = box.closest<HTMLElement>(".pf-resume-check")!;
    const infoButton = () =>
      within(row).queryByRole("button", { name: "Info tentang resume publik" });
    expect(infoButton()).not.toBeNull();

    await act(async () => fireEvent.click(box));

    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(true);
    expect(box.getAttribute("aria-busy")).toBe("true");
    expect(row.querySelector(".spinner")).not.toBeNull();
    expect(infoButton()).toBeNull();

    await act(async () => serveRefreshedPage({ ...STORED_RESUME, isPublic: true }));

    expect(box.checked).toBe(true);
    expect(box.disabled).toBe(false);
    expect(box.getAttribute("aria-busy")).toBeNull();
    expect(row.querySelector(".spinner")).toBeNull();
    expect(infoButton()).not.toBeNull();
  });
});
