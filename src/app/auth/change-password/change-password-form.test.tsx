// @vitest-environment jsdom
//
// WHAT THE CHANGE-PASSWORD FORM DOES WITH EACH ANSWER.
//
// Three things are pinned. The expected user id comes in as a PROP and rides the request header, so
// the form is bound to the account its page was rendered for (Rule 16). A 429 shows the lockout
// panel, and whether the submit stays disabled depends on whether the server reported a wait.
// Every answer the form does not name shows one generic Indonesian line, never the server's text.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { signOut } from "next-auth/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { LanguageProvider } from "@/components/language/language-context";
import { ChangePasswordForm } from "./change-password-form";

vi.mock("next-auth/react", () => ({ signOut: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/auth/change-password" }));

const fetchMock = vi.fn();

const LOCKOUT_WITH_WAIT = "Terlalu banyak password saat ini yang salah. Coba lagi dalam 2 menit.";
const LOCKOUT_WITHOUT_WAIT = "Terlalu banyak password saat ini yang salah. Coba lagi nanti.";
const GENERIC = "Terjadi kesalahan. Coba lagi beberapa saat.";

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const renderForm = () =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <ChangePasswordForm expectedUserId="user-42" />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const submitButton = () => screen.getByRole("button", { name: "Ubah password" });

const fillAndSubmit = () => {
  fireEvent.change(screen.getByLabelText(/^Password saat ini(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: "old-password-1" },
  });
  fireEvent.change(screen.getByLabelText(/^Password baru(?: \* \(wajib\)| \(opsional\))?$/), {
    target: { value: "new-password-2" },
  });
  fireEvent.change(
    screen.getByLabelText(/^Ulangi password baru(?: \* \(wajib\)| \(opsional\))?$/),
    {
      target: { value: "new-password-2" },
    },
  );
  fireEvent.click(submitButton());
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the account the form is bound to", () => {
  it("sends the expected user id it was given as a prop", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(400, { error: { code: "invalid_current_password" } }),
    );
    renderForm();

    fillAndSubmit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).get("X-Expected-User-Id")).toBe("user-42");
  });
});

describe("a successful change", () => {
  it("signs this device out and sends it to the sign-in page with the changed flag", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { changed: true }));
    renderForm();

    fillAndSubmit();

    await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
    expect(signOut).toHaveBeenCalledWith({ callbackUrl: "/auth/login?passwordChanged=1" });
  });
});

describe("a 429 from the server", () => {
  it("with a Retry-After header shows the wait and disables the submit", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(429, { error: { code: "rate_limited" } }, { "Retry-After": "120" }),
    );
    renderForm();

    fillAndSubmit();

    expect(await screen.findByText(LOCKOUT_WITH_WAIT)).toBeTruthy();
    expect((submitButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("with a 120 second Retry-After keeps the panel and the disabled submit until the 120th second", async () => {
    // shouldAdvanceTime lets testing-library's own zero-delay waits resolve under a faked setTimeout.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    fetchMock.mockResolvedValueOnce(
      jsonResponse(429, { error: { code: "rate_limited" } }, { "Retry-After": "120" }),
    );
    renderForm();

    fillAndSubmit();
    expect(await screen.findByText(LOCKOUT_WITH_WAIT)).toBeTruthy();
    // The expiry timer is registered by an effect that may still be pending when the panel appears.
    await act(async () => {});

    act(() => {
      vi.advanceTimersByTime(119_000);
    });
    expect(screen.queryByText(LOCKOUT_WITH_WAIT)).not.toBeNull();
    expect((submitButton() as HTMLButtonElement).disabled).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.queryByText(LOCKOUT_WITH_WAIT)).toBeNull();
    expect((submitButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("without a Retry-After header shows the panel, keeps the submit enabled, and clears the panel on the next attempt", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(429, { error: { code: "rate_limited" } }));
    renderForm();

    fillAndSubmit();

    expect(await screen.findByText(LOCKOUT_WITHOUT_WAIT)).toBeTruthy();
    expect((submitButton() as HTMLButtonElement).disabled).toBe(false);

    fetchMock.mockResolvedValueOnce(
      jsonResponse(400, { error: { code: "invalid_current_password" } }),
    );
    fireEvent.click(submitButton());

    await waitFor(() => expect(screen.queryByText(LOCKOUT_WITHOUT_WAIT)).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("with an unparsable Retry-After header is treated as having no wait", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(429, { error: { code: "rate_limited" } }, { "Retry-After": "soon" }),
    );
    renderForm();

    fillAndSubmit();

    expect(await screen.findByText(LOCKOUT_WITHOUT_WAIT)).toBeTruthy();
    expect((submitButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("the toast for an answer", () => {
  it.each([
    ["invalid_current_password", "Password saat ini salah."],
    ["invalid_password", "Password harus 8 sampai 72 karakter."],
  ])("names %s", async (code, message) => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(400, { error: { code, message: "raw server text" } }),
    );
    renderForm();

    fillAndSubmit();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText("raw server text")).toBeNull();
  });

  it("is one generic line for an answer the form does not name, never the server's text", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(500, { error: { code: "boom", message: "raw server text" } }),
    );
    renderForm();

    fillAndSubmit();

    expect(await screen.findByText(GENERIC)).toBeTruthy();
    expect(screen.queryByText("raw server text")).toBeNull();
  });

  it("is the connection line only when the request itself fails", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("network down"));
    renderForm();

    fillAndSubmit();

    expect(
      await screen.findByText("Terjadi gangguan koneksi. Coba lagi beberapa saat."),
    ).toBeTruthy();
  });
});

describe("changing a password in English", () => {
  const submitInEnglish = () => {
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <PageTransitionProvider>
            <ChangePasswordForm expectedUserId="user-42" />
          </PageTransitionProvider>
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(/^Current password(?: \* \(required\))?$/), {
      target: { value: "old-password-1" },
    });
    fireEvent.change(screen.getByLabelText(/^New password(?: \* \(required\))?$/), {
      target: { value: "new-password-2" },
    });
    fireEvent.change(screen.getByLabelText(/^Repeat new password(?: \* \(required\))?$/), {
      target: { value: "new-password-2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Change password" }));
  };

  it("reads the heading and the refusal of a wrong current password", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(400, { error: { code: "invalid_current_password" } }),
    );

    submitInEnglish();

    expect(screen.getByRole("heading", { name: "Change password" })).toBeTruthy();
    expect(await screen.findByText("The current password is wrong.")).toBeTruthy();
  });

  it.each([
    [
      "a wait of 2 minutes",
      "120",
      "You entered the wrong current password too many times. Try again in 2 minutes.",
    ],
    [
      "a wait of 1 minute",
      "60",
      "You entered the wrong current password too many times. Try again in 1 minute.",
    ],
    [
      "no wait named",
      null,
      "You entered the wrong current password too many times. Try again later.",
    ],
  ])("reads the lockout with %s", async (_name, retryAfter, sentence) => {
    const headers: Record<string, string> = {};
    if (retryAfter !== null) headers["Retry-After"] = retryAfter;
    fetchMock.mockResolvedValueOnce(
      jsonResponse(429, { error: { code: "rate_limited" } }, headers),
    );

    submitInEnglish();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a changed session on an English page", () => {
  it("is said in English", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(409, { error: { code: "session_user_mismatch" } }),
    );
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <PageTransitionProvider>
            <ChangePasswordForm expectedUserId="user-42" />
          </PageTransitionProvider>
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    for (const label of [/^Current password/, /^New password/, /^Repeat new password/]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: "new-password-2" } });
    }

    fireEvent.click(screen.getByRole("button", { name: "Change password" }));

    expect(
      await screen.findByText(
        "The session has changed to another account. Reload the page and try again.",
      ),
    ).toBeTruthy();
  });
});

describe("an account that signs in with Google", () => {
  const submitIn = (language: "id" | "en") => {
    const names =
      language === "id"
        ? {
            current: /^Password saat ini/,
            next: /^Password baru/,
            repeat: /^Ulangi password baru/,
            submit: "Ubah password",
          }
        : {
            current: /^Current password/,
            next: /^New password/,
            repeat: /^Repeat new password/,
            submit: "Change password",
          };
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <PageTransitionProvider>
            <ChangePasswordForm expectedUserId="user-42" />
          </PageTransitionProvider>
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(names.current), { target: { value: "old-password-1" } });
    fireEvent.change(screen.getByLabelText(names.next), { target: { value: "new-password-2" } });
    fireEvent.change(screen.getByLabelText(names.repeat), { target: { value: "new-password-2" } });
    fireEvent.click(screen.getByRole("button", { name: names.submit }));
  };

  it.each([
    ["id", "Akun ini masuk dengan Google dan tidak memiliki password."],
    ["en", "This account signs in with Google and has no password."],
  ] as const)("is told that it has no password in %s", async (language, sentence) => {
    fetchMock.mockResolvedValueOnce(jsonResponse(409, { error: { code: "password_not_set" } }));

    submitIn(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});
