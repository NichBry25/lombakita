// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { OrganiserSubmissionPanel } from "./organiser-submission-panel";

const SUBMISSION = {
  fileName: "karya.pdf",
  fileErased: false,
  description: "Puisi saya",
  fileSizeBytes: 2048,
  version: 3,
  submittedAt: "2026-12-01T03:00:00.000Z",
  canRenderInline: true,
};

const showPanel = (submission: typeof SUBMISSION | null) =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <OrganiserSubmissionPanel
          expectedUserId="user_1"
          institutionSlug="acme"
          competitionId="comp_1"
          registrationId="reg_1"
          submission={submission}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a submission in English", () => {
  it("says there is none", () => {
    showPanel(null);

    expect(screen.getByRole("heading", { name: "Participant's submission" })).toBeTruthy();
    expect(
      screen.getByText(
        "This participant has not uploaded a submission yet. The file will appear here once it is uploaded.",
      ),
    ).toBeTruthy();
  });

  it("names the file and its controls", () => {
    showPanel(SUBMISSION);

    expect(screen.getByText("Uploaded")).toBeTruthy();
    expect(screen.getByRole("button", { name: "View file karya.pdf" }).textContent).toBe("View");
    expect(screen.getByRole("button", { name: "Download file karya.pdf" })).toBeTruthy();
    expect(screen.getByText(/Version 3 · Uploaded/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Description from the participant" })).toBeTruthy();
    expect(screen.getByText("Puisi saya")).toBeTruthy();
  });

  it.each([
    [
      "a refusal",
      async () => new Response("{}", { status: 500 }),
      "Could not open the file. Try again.",
    ],
    [
      "a lost connection",
      async (): Promise<Response> => {
        throw new TypeError("offline");
      },
      "Could not open the file because of a connection problem.",
    ],
  ])("reports %s while opening the file", async (_case, answer, sentence) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    showPanel(SUBMISSION);

    fireEvent.click(screen.getByRole("button", { name: "Download file karya.pdf" }));

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a submission whose file name a deletion replaced", () => {
  it.each([
    ["id", "[dihapus]", "Lihat berkas [dihapus]", "Unduh berkas [dihapus]"],
    ["en", "[deleted]", "View file [deleted]", "Download file [deleted]"],
  ] as const)("names the file and its controls in %s", (language, shownName, view, download) => {
    cleanup();

    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <OrganiserSubmissionPanel
            expectedUserId="user_1"
            institutionSlug="acme"
            competitionId="comp_1"
            registrationId="reg_1"
            submission={{ ...SUBMISSION, fileName: "[dihapus]" }}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

    expect(screen.getByText(shownName)).toBeTruthy();
    expect(screen.getByRole("button", { name: view })).toBeTruthy();
    expect(screen.getByRole("button", { name: download })).toBeTruthy();
  });
});

describe("the controls of an erased file on the organizer page", () => {
  it.each([
    ["id", "[dihapus]", "Lihat berkas [dihapus]", "Unduh berkas [dihapus]"],
    ["en", "[deleted]", "View file [deleted]", "Download file [deleted]"],
  ] as const)("follow fileErased in %s", (language, shownName, view, download) => {
    const show = (fileErased: boolean) => {
      cleanup();
      render(
        <LanguageProvider language={language}>
          <UIPrimitivesProvider>
            <OrganiserSubmissionPanel
              expectedUserId="user_1"
              institutionSlug="acme"
              competitionId="comp_1"
              registrationId="reg_1"
              submission={{ ...SUBMISSION, fileName: "[dihapus]", fileErased }}
            />
          </UIPrimitivesProvider>
        </LanguageProvider>,
      );
    };

    show(true);
    expect(screen.getByText(shownName)).toBeTruthy();
    expect(screen.getByText("Puisi saya")).toBeTruthy();
    expect(screen.queryByRole("button", { name: view })).toBeNull();
    expect(screen.queryByRole("button", { name: download })).toBeNull();

    show(false);
    expect(screen.getByText(shownName)).toBeTruthy();
    expect(screen.getByRole("button", { name: view })).toBeTruthy();
    expect(screen.getByRole("button", { name: download })).toBeTruthy();
  });
});
