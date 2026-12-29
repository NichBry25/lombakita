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
