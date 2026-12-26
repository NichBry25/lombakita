// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { OwnerResume } from "@/server/user-profile/profile-collections-core";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("./cv-reading-panel", () => ({ CvReadingPanel: () => null }));
// jsdom has no canvas, so the editor is replaced by one that hands back a cropped file at once.
vi.mock("@/components/media/image-crop-editor", () => ({
  ImageCropEditor: ({ apiRef }: { apiRef: { current: unknown } }) => {
    apiRef.current = {
      getCropped: async () => new File(["0123456789"], "photo.jpg", { type: "image/jpeg" }),
    };
    return null;
  },
}));

import { AvatarUpload, BannerUpload, ResumeSection } from "./profile-media-controls";

const RESUME: OwnerResume = {
  fileName: "old-cv.pdf",
  sizeBytes: 2048,
  mimeType: "application/pdf",
  isPublic: false,
  downloadUrl: "https://files.test/cv",
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const answerWith = (answer: () => Response) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => answer()),
  );
};

const refusedWith = (code: string) => answerWith(() => jsonResponse({ error: { code } }, 409));

const renderInEnglish = (control: ReactNode): HTMLElement =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>{control}</UIPrimitivesProvider>
    </LanguageProvider>,
  ).container;

const renderResume = (resume: OwnerResume | null): HTMLElement =>
  renderInEnglish(
    <ResumeSection
      expectedUserId="user-1"
      resume={resume}
      onImported={vi.fn()}
      hasOpenInput={() => false}
      onImportStarted={vi.fn()}
      onImportFailed={vi.fn()}
      isCvImportPending={false}
    />,
  );

const pickFile = (container: HTMLElement, file: File) =>
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });

const NEW_RESUME = new File(["%PDF-1.4"], "new-cv.pdf", { type: "application/pdf" });

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const hintNamed = (name: string): string | null | undefined =>
  screen.getByRole("button", { name }).nextElementSibling?.textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the resume section in English", () => {
  it("names the pick button, the file rule and the warning without a resume", () => {
    renderResume(null);

    expect(screen.getByRole("heading", { name: /^Resume/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(screen.getByText("PDF or .docx · max. 10 MB")).toBeTruthy();
    expect(hintNamed("Warning about reading a CV")).toBe(
      "Reading a CV replaces the profile sections found in it: education, experience, skills, certifications, summary and links. Upload the CV first, then edit your profile.",
    );
  });

  it("names the actions and the public box of a stored resume", () => {
    renderResume(RESUME);

    expect(screen.getByRole("link", { name: "View" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete resume" })).toBeTruthy();
    expect(
      screen.getByRole("checkbox", { name: "Show the resume on the public profile" }),
    ).toBeTruthy();
    expect(hintNamed("About a public resume")).toBe(
      "The CV is shown to everyone on your profile while this box is checked. Remove your phone number and address from it if you do not want them to be seen.",
    );
  });

  it("asks in English before it replaces the stored resume", () => {
    pickFile(renderResume(RESUME), NEW_RESUME);

    const dialog = screen.getByRole("dialog", { name: "Replace the resume?" });

    expect(dialog.textContent).toContain(
      "old-cv.pdf will be replaced with new-cv.pdf. The old resume cannot be restored.",
    );
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Replace" })).toBeTruthy();
  });

  it("says that a resume is deleted", async () => {
    answerWith(() => jsonResponse({}));
    renderResume(RESUME);

    press("Delete resume");

    expect(await screen.findByText("Resume deleted.")).toBeTruthy();
  });

  it("names a refused delete in English", async () => {
    refusedWith("profile_file_unavailable");
    renderResume(RESUME);

    press("Delete resume");

    expect(
      await screen.findByText("File uploads are not available right now. Try again later."),
    ).toBeTruthy();
  });

  it("names a failed delete that has no code", async () => {
    answerWith(() => jsonResponse({}, 500));
    renderResume(RESUME);

    press("Delete resume");

    expect(await screen.findByText("Could not delete the file. Try again.")).toBeTruthy();
  });

  it("names a refused change of who sees the resume in English", async () => {
    refusedWith("profile_file_unavailable");
    renderResume(RESUME);

    await act(async () => {
      fireEvent.click(screen.getByRole("checkbox"));
    });

    expect(
      await screen.findByText("File uploads are not available right now. Try again later."),
    ).toBeTruthy();
  });

  it("names a failed change of who sees the resume that has no code", async () => {
    answerWith(() => jsonResponse({}, 500));
    renderResume(RESUME);

    await act(async () => {
      fireEvent.click(screen.getByRole("checkbox"));
    });

    expect(
      await screen.findByText("Could not change who can see the resume. Try again."),
    ).toBeTruthy();
  });

  it("names a refused upload of the first resume in English", async () => {
    refusedWith("rate_limited");

    pickFile(renderResume(null), NEW_RESUME);

    expect(
      await screen.findByText("Too many upload requests. Try again in a few minutes."),
    ).toBeTruthy();
  });
});

describe.each([
  {
    control: AvatarUpload,
    change: "Change photo",
    remove: "Delete the profile photo",
    cropTitle: "Adjust the profile photo",
    removed: "Profile photo deleted.",
    uploaded: "Profile photo updated.",
  },
  {
    control: BannerUpload,
    change: "Change cover",
    remove: "Delete the profile cover",
    cropTitle: "Adjust the profile cover",
    removed: "Profile cover deleted.",
    uploaded: "Profile cover updated.",
  },
])("the picture control $change in English", (picture) => {
  const renderPicture = (): HTMLElement => {
    const Control = picture.control;
    return renderInEnglish(
      <Control expectedUserId="user-1" currentUrl="https://files.test/picture.jpg" />,
    );
  };

  it("names both buttons and says that the picture is deleted", async () => {
    answerWith(() => jsonResponse({}));
    renderPicture();
    expect(screen.getByRole("button", { name: picture.change })).toBeTruthy();

    press(picture.remove);

    expect(await screen.findByText(picture.removed)).toBeTruthy();
  });

  it("names the pop-up and says that the picture is updated", async () => {
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: () => "blob:photo", revokeObjectURL: () => {} }),
    );
    const { answerStorageUploadsWithFetch } = await import("@/test/fake-storage-upload");
    answerWith(() =>
      jsonResponse({ uploadUrl: "https://storage.example.test/put", fileKey: "picture-1" }),
    );
    answerStorageUploadsWithFetch();
    pickFile(renderPicture(), new File(["x"], "photo.jpg", { type: "image/jpeg" }));

    const dialog = screen.getByRole("dialog", { name: picture.cropTitle });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByText(picture.uploaded)).toBeTruthy();
  });
});
