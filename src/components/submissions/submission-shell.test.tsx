// @vitest-environment jsdom

// The submission shell: the upload step while the competition is under staff review, the absence of
// any finalize step, and the closed state once the entry window ends. Rendered inside the real
// UIPrimitivesProvider so the toast is the real one.

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { UPLOADS_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { SubmissionShell } from "./submission-shell";

afterEach(() => {
  vi.unstubAllGlobals();
});

// The card's description says the last upload is the one judged, so the closed line is short.
const ENTRY_LOCKED_MESSAGE = "Pengumpulan karya sudah ditutup.";
const WINDOW_CLOSED_MESSAGE = "Jendela submission belum dibuka atau sudah ditutup.";

type ShellOverrides = {
  uploadsPaused?: boolean;
  registrationCancelled?: boolean;
  windowOpen?: boolean;
  hasEntry?: boolean;
};

const renderShell = ({
  uploadsPaused = false,
  registrationCancelled = false,
  windowOpen = true,
  hasEntry = true,
}: ShellOverrides = {}) =>
  render(
    <UIPrimitivesProvider>
      <SubmissionShell
        step={1}
        expectedUserId="user-1"
        competitionId="comp-1"
        registrationId="reg-1"
        windowOpen={windowOpen}
        registrationCancelled={registrationCancelled}
        uploadsPaused={uploadsPaused}
        initialSubmission={
          hasEntry ? { fileName: "karya.pdf", fileKey: "entry-key-1", version: 1 } : null
        }
      />
    </UIPrimitivesProvider>,
  );

describe("the submission shell while the competition is under staff review", () => {
  it("pauses the upload step while the competition is under review", () => {
    renderShell({ uploadsPaused: true });

    expect(screen.getByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeTruthy();
    expect(screen.getByText("karya.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unggah berkas" })).toBeNull();
  });

  it("offers the upload step when uploads are not paused", () => {
    renderShell({ uploadsPaused: false });

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
    expect(screen.getByRole("button", { name: "Unggah berkas" })).toBeTruthy();
  });

  it("names an upload refused because the competition is under review", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "competition_frozen" } }), {
            status: 409,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    const { container } = renderShell({ uploadsPaused: false });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "karya-baru.pdf", { type: "application/pdf" });

    fireEvent.change(fileInput, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Unggah berkas" }));

    const refusal = await screen.findByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE);
    expect(refusal.closest("[data-toast-type]")?.getAttribute("data-toast-type")).toBe("error");
  });

  it("says nothing of the pause on a cancelled registration", () => {
    renderShell({ uploadsPaused: true, registrationCancelled: true });

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
  });
});

describe("the submission shell has no finalize step", () => {
  const states: Array<[string, ShellOverrides]> = [
    ["an open window with an entry", {}],
    ["an open window without an entry", { hasEntry: false }],
    ["a paused competition", { uploadsPaused: true }],
    ["a cancelled registration", { registrationCancelled: true }],
    ["a closed window with an entry", { windowOpen: false }],
    ["a closed window without an entry", { windowOpen: false, hasEntry: false }],
  ];

  it.each(states)("shows no finalize text and no finalize button for %s", (_label, overrides) => {
    const { container } = renderShell(overrides);

    expect(container.textContent).not.toMatch(/finalisasi/i);
    expect(screen.queryByRole("button", { name: /finalisasi/i })).toBeNull();
  });
});

describe("the submission shell once the entry window is closed", () => {
  it("tells the participant the last upload is the one that is judged when an entry exists", () => {
    renderShell({ windowOpen: false });

    expect(screen.getByText(ENTRY_LOCKED_MESSAGE)).toBeTruthy();
    expect(screen.getByText("karya.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unggah berkas" })).toBeNull();
  });

  it("keeps the plain closed text when there is no entry", () => {
    renderShell({ windowOpen: false, hasEntry: false });

    expect(screen.getByText(WINDOW_CLOSED_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(ENTRY_LOCKED_MESSAGE)).toBeNull();
  });
});
