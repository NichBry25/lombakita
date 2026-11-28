// @vitest-environment jsdom

// The submission shell while the competition is under staff review: the upload and finalize steps
// are withheld and the file already sent stays shown. Rendered inside the real UIPrimitivesProvider
// so the toast is the real one.

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { UPLOADS_PAUSED_FOR_REVIEW_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { SubmissionShell } from "./submission-shell";

afterEach(() => {
  vi.unstubAllGlobals();
});

type ShellOverrides = {
  uploadsPaused: boolean;
  registrationCancelled?: boolean;
  finalizedAt?: string | null;
};

const renderShell = ({
  uploadsPaused,
  registrationCancelled = false,
  finalizedAt = null,
}: ShellOverrides) =>
  render(
    <UIPrimitivesProvider>
      <SubmissionShell
        expectedUserId="user-1"
        competitionId="comp-1"
        registrationId="reg-1"
        windowOpen
        registrationCancelled={registrationCancelled}
        uploadsPaused={uploadsPaused}
        initialSubmission={{
          fileName: "karya.pdf",
          fileKey: "entry-key-1",
          version: 1,
          finalizedAt,
        }}
      />
    </UIPrimitivesProvider>,
  );

describe("the submission shell while the competition is under staff review", () => {
  it("pauses the upload and finalize steps while the competition is under review", () => {
    renderShell({ uploadsPaused: true });

    expect(screen.getByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeTruthy();
    expect(screen.getByText("karya.pdf")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Unggah berkas" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Finalisasi submission" })).toBeNull();
  });

  it("offers both steps when uploads are not paused", () => {
    renderShell({ uploadsPaused: false });

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
    expect(screen.getByRole("button", { name: "Unggah berkas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Finalisasi submission" })).toBeTruthy();
  });

  it("names a finalize refused because the competition is under review", async () => {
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
    renderShell({ uploadsPaused: false });

    fireEvent.click(screen.getByRole("button", { name: "Finalisasi submission" }));

    const refusal = await screen.findByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE);
    expect(refusal.closest("[data-toast-type]")?.getAttribute("data-toast-type")).toBe("error");
  });

  it("says nothing of the pause on a cancelled registration or a finalized entry", () => {
    const cancelled = renderShell({ uploadsPaused: true, registrationCancelled: true });

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
    cancelled.unmount();

    renderShell({ uploadsPaused: true, finalizedAt: "2026-11-20T03:00:00.000Z" });

    expect(screen.queryByText(UPLOADS_PAUSED_FOR_REVIEW_MESSAGE)).toBeNull();
  });
});
