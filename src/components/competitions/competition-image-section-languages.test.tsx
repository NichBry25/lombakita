// @vitest-environment jsdom
//
// The pictures of a competition read the language of the page, their refusals included.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionImageSection, type CompetitionImageItem } from "./competition-image-section";

const imagesOf = (count: number): CompetitionImageItem[] =>
  Array.from({ length: count }, (_, index) => ({ id: `image-${index + 1}`, previewUrl: null }));

const mountSection = (count: number, language: AppLanguage = "en") =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionImageSection
          competitionId="competition-1"
          apiBasePath="/api/v1/reposts"
          heading="Poster"
          helpText="Help"
          initialImages={imagesOf(count)}
          expectedUserId="user-1"
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const answering = (answer: () => Response) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => answer()),
  );
};

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

const chooseFile = (file: File) =>
  fireEvent.change(document.getElementById("repost-image-input")!, {
    target: { files: [file] },
  });

const png = () => new File([new Uint8Array(10)], "poster.png", { type: "image/png" });

const removeFirstImage = () => {
  fireEvent.click(screen.getByRole("button", { name: "Delete image 1" }));
  const dialog = screen.getByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete image" }));
};

describe("the pictures in English", () => {
  it("says that there are none, how many fit and what a file must be", () => {
    mountSection(0);

    expect(screen.getByText("No images yet.")).toBeTruthy();
    expect(screen.getByText("0 of 10 images")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
    expect(screen.getByText("JPEG, PNG or WebP, max. 8 MB per image.")).toBeTruthy();
  });

  it("names the controls of each picture", () => {
    mountSection(2);

    expect(screen.getAllByText("Preview not available.")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Move image 2 earlier" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Move image 1 later" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Delete image 2" })).toBeTruthy();
  });

  it("asks before a picture is deleted and says that it was", async () => {
    answering(() => new Response("{}", { status: 200 }));
    mountSection(1);

    fireEvent.click(screen.getByRole("button", { name: "Delete image 1" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText("Delete image 1?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "This image is removed from the competition and its file is deleted.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete image" }));

    expect(await screen.findByText("Image deleted.")).toBeTruthy();
    expect(screen.getByText("No images yet.")).toBeTruthy();
  });

  it("refuses a file of another type", async () => {
    mountSection(0);

    chooseFile(new File(["x"], "poster.gif", { type: "image/gif" }));

    expect(await screen.findByText("The image must be JPEG, PNG or WebP.")).toBeTruthy();
  });

  it("refuses a file that is too large", async () => {
    mountSection(0);
    const file = png();
    Object.defineProperty(file, "size", { value: 9 * 1024 * 1024 });

    chooseFile(file);

    expect(await screen.findByText("The image is larger than 8 MB.")).toBeTruthy();
  });
});

// Each refusal below comes through the shared reader of refusals, which has to be handed the
// language of the page.
describe("a refusal of the server in the language of the page", () => {
  const STORAGE_EN = "File upload is not available right now. Try again later.";

  it("answers a refused upload", async () => {
    answering(() => refusedWith("repost_storage_unavailable"));
    mountSection(0);

    chooseFile(png());

    expect(await screen.findByText(STORAGE_EN)).toBeTruthy();
  });

  it("answers a refused attach", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/image-upload-url")
          ? new Response(JSON.stringify({ uploadUrl: "https://s.test/put", fileKey: "k" }), {
              status: 201,
            })
          : refusedWith("repost_storage_unavailable"),
      ),
    );
    const uploads = stubStorageUploads();
    mountSection(0);

    chooseFile(png());
    await vi.waitFor(() => expect(uploads).toHaveLength(1));
    uploads[0]!.answer(200);

    expect(await screen.findByText(STORAGE_EN)).toBeTruthy();
  });

  it("answers a refused change of order", async () => {
    answering(() => refusedWith("repost_storage_unavailable"));
    mountSection(2);

    fireEvent.click(screen.getAllByRole("button", { name: "Move image 1 later" })[0]!);

    expect(await screen.findByText(STORAGE_EN)).toBeTruthy();
  });

  it("answers a refused deletion", async () => {
    answering(() => refusedWith("repost_storage_unavailable"));
    mountSection(1);

    removeFirstImage();

    expect(await screen.findByText(STORAGE_EN)).toBeTruthy();
  });

  it.each([
    ["upload", "Could not upload the image. Try again."],
    ["order", "Could not change the image order. Try again."],
    ["deletion", "Could not delete the image. Try again."],
  ])("gives its own sentence to a refused %s without one", async (action, sentence) => {
    answering(() => refusedWith("no_such_code"));
    mountSection(2);

    if (action === "upload") chooseFile(png());
    if (action === "order") {
      fireEvent.click(screen.getAllByRole("button", { name: "Move image 1 later" })[0]!);
    }
    if (action === "deletion") removeFirstImage();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("says that the request could not be sent", async () => {
    answering(() => {
      throw new TypeError("offline");
    });
    mountSection(0);

    chooseFile(png());

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

describe("the limit of pictures, which every screen words alike", () => {
  it("is said in English for a file chosen past it", async () => {
    mountSection(10);

    chooseFile(png());

    expect(await screen.findByText("Up to 10 images per competition.")).toBeTruthy();
  });
});
