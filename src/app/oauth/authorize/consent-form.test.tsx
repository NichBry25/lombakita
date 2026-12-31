// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";
import { ConsentForm } from "./consent-form";

const { signOut, assign, reload } = vi.hoisted(() => ({
  signOut: vi.fn(),
  assign: vi.fn(),
  reload: vi.fn(),
}));

vi.mock("next-auth/react", () => ({ signOut }));
vi.mock("next/navigation", () => ({ usePathname: () => "/oauth/authorize" }));

const QUERY = "response_type=code&state=a%26b";
const CONSENT_PATH = `/oauth/authorize?${QUERY}`;
const DECLINE = "https://claude.ai/api/mcp/auth_callback?error=access_denied";
const REDIRECT_TO = "https://claude.ai/api/mcp/auth_callback?code=abc";

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

const BOTH: ConnectedAppScope[] = ["repost_details", "competitions_view"];
const ALL_THREE: ConnectedAppScope[] = [...BOTH, "competitions_draft"];

const renderForm = (
  language: AppLanguage = "id",
  scopes: ConnectedAppScope[] = ["repost_details"],
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <ConsentForm
            query={QUERY}
            consentPath={CONSENT_PATH}
            declineAddress={DECLINE}
            expectedUserId="user-1"
            scopes={scopes}
          >
            <p>limits</p>
          </ConsentForm>
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const pressAllow = (name = "Izinkan") => {
  fireEvent.click(screen.getByRole("button", { name }));
};

const refusal = (code: string, status: number): Response =>
  Response.json({ error: { code } }, { status });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { ...window.location, assign, reload });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the two answers of the consent", () => {
  it("posts the request for the account on the page and goes where the server says", async () => {
    fetchMock.mockResolvedValue(Response.json({ redirectTo: REDIRECT_TO }));
    renderForm();

    pressAllow();

    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(REDIRECT_TO));
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/me/connected-apps");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("x-expected-user-id")).toBe("user-1");
    expect(JSON.parse(init.body as string)).toEqual({ query: QUERY, scopes: ["repost_details"] });
  });

  it("gives access only on a press", () => {
    renderForm();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("declines with the link the server built, and no request", () => {
    renderForm();

    const link = screen.getByRole("link", { name: "Tolak" });

    expect(link.getAttribute("href")).toBe(DECLINE);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("switches the account and comes back to the same consent", () => {
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Ganti akun" }));

    expect(signOut).toHaveBeenCalledWith({ callbackUrl: CONSENT_PATH });
  });
});

describe("the ticked permissions", () => {
  const sentScopes = (): unknown => JSON.parse(fetchMock.mock.calls[0]![1].body as string).scopes;

  const untick = (index: number) => {
    fireEvent.click(screen.getAllByRole("checkbox")[index]!);
  };

  it("sends only what is still ticked", async () => {
    fetchMock.mockResolvedValue(Response.json({ redirectTo: REDIRECT_TO }));
    renderForm("id", BOTH);

    untick(1);
    pressAllow();

    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    expect(sentScopes()).toEqual(["repost_details"]);
  });

  it.each([
    ["id" as const, "Izinkan", "Pilih paling sedikit satu izin."],
    ["en" as const, "Allow", "Choose at least one permission."],
  ])("says in %s to choose one, and sends nothing", (language, button, message) => {
    renderForm(language, BOTH);

    untick(0);
    untick(1);
    expect(screen.queryByRole("alert")).toBeNull();
    pressAllow(button);

    expect(screen.getByRole("alert").textContent).toBe(message);
    for (const box of screen.getAllByRole("checkbox")) {
      expect(box.getAttribute("aria-invalid")).toBe("true");
      expect(box.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id || null);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const [REPOSTS_BOX, VIEW_BOX, DRAFT_BOX] = [0, 1, 2];

  const tickedBoxes = (): boolean[] =>
    (screen.getAllByRole("checkbox") as HTMLInputElement[]).map((box) => box.checked);

  const postedScopes = async (): Promise<unknown> => {
    pressAllow();
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    return sentScopes();
  };

  const renderThree = () => {
    fetchMock.mockResolvedValue(Response.json({ redirectTo: REDIRECT_TO }));
    renderForm("id", ALL_THREE);
  };

  it("ticking the draft permission ticks the view permission", async () => {
    renderThree();
    untick(VIEW_BOX);

    untick(DRAFT_BOX);

    expect(tickedBoxes()).toEqual([true, true, true]);
    expect(await postedScopes()).toEqual(ALL_THREE);
  });

  it("unticking the view permission unticks the draft permission", async () => {
    renderThree();
    untick(DRAFT_BOX);

    untick(VIEW_BOX);

    expect(tickedBoxes()).toEqual([true, false, false]);
    expect(await postedScopes()).toEqual(["repost_details"]);
  });

  it("sends all three when all are ticked", async () => {
    renderThree();

    untick(DRAFT_BOX);

    expect(await postedScopes()).toEqual(ALL_THREE);
  });

  it("starts with the draft permission empty and the reading ones ticked", async () => {
    renderThree();

    expect(tickedBoxes()).toEqual([true, true, false]);
    expect(await postedScopes()).toEqual(BOTH);
  });

  it("sends no draft permission when nobody ticked it", async () => {
    renderThree();

    untick(REPOSTS_BOX);

    expect(await postedScopes()).toEqual(["competitions_view"]);
  });

  const WITH_CANDIDATE_VIEW: ConnectedAppScope[] = ["repost_details", "candidate_view"];

  const renderCandidateView = () => {
    fetchMock.mockResolvedValue(Response.json({ redirectTo: REDIRECT_TO }));
    renderForm("id", WITH_CANDIDATE_VIEW);
  };

  const postedBody = async (): Promise<unknown> => {
    pressAllow();
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    return JSON.parse(fetchMock.mock.calls[0]![1].body as string);
  };

  it("starts with candidate_view ticked", async () => {
    renderCandidateView();

    expect(tickedBoxes()).toEqual([true, true]);
    expect(await postedBody()).toEqual({ query: QUERY, scopes: WITH_CANDIDATE_VIEW });
  });

  it("sends candidate_view alone", async () => {
    renderCandidateView();

    untick(REPOSTS_BOX);

    expect(await postedBody()).toEqual({ query: QUERY, scopes: ["candidate_view"] });
  });

  it("describes the draft box with the note, and with the error while it shows", () => {
    renderThree();
    const describedBy = (index: number) =>
      screen.getAllByRole("checkbox")[index]!.getAttribute("aria-describedby");
    const note = screen.getByText(/tidak dicentang dari awal/);
    expect(describedBy(DRAFT_BOX)).toBe(note.id);
    expect(describedBy(VIEW_BOX)).toBeNull();

    untick(REPOSTS_BOX);
    untick(VIEW_BOX);
    pressAllow();

    const errorId = screen.getByRole("alert").id;
    expect(describedBy(DRAFT_BOX)).toBe(`${note.id} ${errorId}`);
    expect(describedBy(VIEW_BOX)).toBe(errorId);
  });

  it.each([
    [
      "id" as const,
      "Izinkan",
      "Izin menyimpan lomba tidak dicentang dari awal. Untuk lomba yang disimpan Claude, Anda mendapat pengingat lewat email dan kotak masuk sebelum batas waktu yang belum lewat, sama seperti saat Anda menyimpannya sendiri.",
    ],
    [
      "en" as const,
      "Allow",
      "The permission to save competitions starts unticked. For a competition Claude saves, you get reminders by email and in your inbox before the deadlines that are still ahead, the same as when you save it yourself.",
    ],
  ])(
    "starts the save box empty in %s, describes it with its note and leaves it out of a press",
    async (language, button, sentence) => {
      fetchMock.mockResolvedValue(Response.json({ redirectTo: REDIRECT_TO }));
      renderForm(language, ["candidate_view", "candidate_saves"]);
      const saveBox = screen.getAllByRole("checkbox")[1] as HTMLInputElement;
      const note = screen.getByText(sentence);

      expect(saveBox.checked).toBe(false);
      expect(note.className).toBe("consent-note");
      expect(note.previousElementSibling?.contains(saveBox)).toBe(true);
      expect(saveBox.getAttribute("aria-describedby")).toBe(note.id);

      pressAllow(button);

      await vi.waitFor(() => expect(assign).toHaveBeenCalled());
      expect(sentScopes()).toEqual(["candidate_view"]);
    },
  );

  it("sends the save permission alone once it is ticked", async () => {
    fetchMock.mockResolvedValue(Response.json({ redirectTo: REDIRECT_TO }));
    renderForm("id", ["candidate_saves"]);

    untick(0);

    expect(await postedScopes()).toEqual(["candidate_saves"]);
  });

  it("puts the save note after the draft note", () => {
    renderForm("id", [...ALL_THREE, "candidate_view", "candidate_saves"]);

    const notes = [...document.querySelectorAll("p.consent-note")].map((note) => note.id);
    expect(notes.slice(0, 2)).toEqual(["consent-draft-note", "consent-saves-note"]);
  });

  it.each(["id", "en"] as const)("shows no save note in %s without its box", (language) => {
    renderForm(language, ["candidate_view"]);

    expect(screen.queryByText(/pengingat|reminders/)).toBeNull();
    expect(screen.getByRole("checkbox").getAttribute("aria-describedby")).toBeNull();
  });

  it("takes the message away with the next tick", () => {
    renderForm("id", BOTH);
    untick(0);
    untick(1);
    pressAllow();

    untick(1);

    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a refused press", () => {
  it.each([
    [
      "id" as const,
      "Izinkan",
      "invalid_request",
      400,
      "Izin belum diberikan. Buka Claude dan tekan Connect lagi.",
    ],
    [
      "en" as const,
      "Allow",
      "temporarily_unavailable",
      503,
      "Access was not given. Open Claude and press Connect again.",
    ],
    [
      "id" as const,
      "Izinkan",
      "session_user_mismatch",
      409,
      "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    ],
    [
      "id" as const,
      "Izinkan",
      "rate_limited",
      429,
      "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    ],
    [
      "id" as const,
      "Izinkan",
      "forbidden",
      403,
      "Izin belum diberikan. Buka Claude dan tekan Connect lagi.",
    ],
    [
      "en" as const,
      "Allow",
      "forbidden",
      403,
      "Access was not given. Open Claude and press Connect again.",
    ],
  ])("says in %s why, for the code %s", async (language, button, code, status, message) => {
    fetchMock.mockResolvedValue(refusal(code, status));
    renderForm(language);

    pressAllow(button);

    expect(await screen.findByText(message)).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: button }).hasAttribute("disabled")).toBe(false);
  });

  it("says that the request was not sent when the connection is lost", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderForm();

    pressAllow();

    expect(
      await screen.findByText("Gagal mengirim permintaan karena gangguan koneksi."),
    ).toBeTruthy();
  });

  it("loads the page again when the session has ended", async () => {
    fetchMock.mockResolvedValue(refusal("unauthenticated", 401));
    renderForm();

    pressAllow();

    await vi.waitFor(() => expect(reload).toHaveBeenCalled());
    expect(assign).not.toHaveBeenCalled();
  });
});
