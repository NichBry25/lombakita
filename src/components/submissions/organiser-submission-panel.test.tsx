// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { RESULT_FORM_WORDS } from "@/lib/language/words/result-form-words";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { OrganiserSubmissionPanel } from "./organiser-submission-panel";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";

const SUBMISSION = {
  fileName: "karya.pdf",
  fileErased: false,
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
        expectedUserId="user_1"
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

const refuseWith = (code: string) =>
  vi.fn(async () => new Response(JSON.stringify({ error: { code } }), { status: 403 }));

describe("a file button of the submission panel on a page that was left open", () => {
  it.each(["Lihat berkas karya.pdf", "Unduh berkas karya.pdf"])(
    "%s shows the notice for a host who now holds an entry",
    async (buttonName) => {
      vi.stubGlobal("fetch", refuseWith(HOST_IS_ENTRANT_CODE));
      renderPanel();

      fireEvent.click(screen.getByRole("button", { name: buttonName }));

      expect(await screen.findByText(HOST_IS_ENTRANT_MESSAGE)).toBeTruthy();
    },
  );

  it("keeps its own sentence for every other refusal", async () => {
    vi.stubGlobal("fetch", refuseWith("submission_not_found"));
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Unduh berkas karya.pdf" }));

    expect(await screen.findByText("Gagal membuka berkas. Coba lagi.")).toBeTruthy();
  });
});

describe("the download control of a submitted file", () => {
  it("is the download icon button and asks for the attachment", async () => {
    const fetchSpy = vi.fn<typeof fetch>(
      async () =>
        ({ ok: true, json: async () => ({ url: "https://files.example/karya.pdf" }) }) as Response,
    );
    vi.stubGlobal("fetch", fetchSpy);
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    renderPanel();

    const download = screen.getByRole("button", { name: "Unduh berkas karya.pdf" });
    expect(download.getAttribute("data-variant")).toBe("outline");

    fireEvent.click(download);

    await waitFor(() => expect(openSpy).toHaveBeenCalledTimes(1));
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("disposition=attachment");
  });
});

describe.each(["id", "en"] as const)("a file opened for another account, in %s", (language) => {
  const words = RESULT_FORM_WORDS[language].submission;
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  it.each([
    ["the view button", words.viewFileName("karya.pdf")],
    ["the download button", words.downloadFileName("karya.pdf")],
  ])(
    "%s sends the account of the page and says that the session changed",
    async (_control, name) => {
      const fetchSpy = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 }),
      );
      vi.stubGlobal("fetch", fetchSpy);
      render(
        <LanguageProvider language={language}>
          <UIPrimitivesProvider>
            <OrganiserSubmissionPanel
              expectedUserId="user_1"
              institutionSlug="acme"
              competitionId="comp_1"
              registrationId="reg_1"
              submission={SUBMISSION}
            />
          </UIPrimitivesProvider>
        </LanguageProvider>,
      );

      fireEvent.click(screen.getByRole("button", { name }));

      expect(await screen.findByText(sentence)).toBeTruthy();
      const sentHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
      expect(sentHeaders.get(SESSION_USER_HEADER)).toBe("user_1");
    },
  );
});
