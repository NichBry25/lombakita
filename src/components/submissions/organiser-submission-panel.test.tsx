// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { OrganiserSubmissionPanel } from "./organiser-submission-panel";

const SUBMISSION = {
  fileName: "karya.pdf",
  description: null,
  fileSizeBytes: 2048,
  version: 1,
  submittedAt: "2026-12-01T03:00:00.000Z",
  canRenderInline: true,
};

const renderPanel = () =>
  render(
    <UIPrimitivesProvider>
      <OrganiserSubmissionPanel
        institutionSlug="acme"
        competitionId="comp_1"
        registrationId="reg_1"
        submission={SUBMISSION}
      />
    </UIPrimitivesProvider>,
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the download control of a submitted file", () => {
  it("is a text link with the download icon and asks for the attachment", async () => {
    const fetchSpy = vi.fn<typeof fetch>(
      async () =>
        ({ ok: true, json: async () => ({ url: "https://files.example/karya.pdf" }) }) as Response,
    );
    vi.stubGlobal("fetch", fetchSpy);
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    renderPanel();

    const download = screen.getByRole("button", { name: "Unduh berkas karya.pdf" });
    expect(download.getAttribute("data-variant")).toBe("link");
    expect(download.textContent).toBe("Unduh");

    fireEvent.click(download);

    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1));
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("disposition=attachment");
  });
});
