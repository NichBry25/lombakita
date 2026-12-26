// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { readRequestLanguage } from "@/server/language/request-language";

const { requireActiveSessionPage, accountHasPassword } = vi.hoisted(() => ({
  requireActiveSessionPage: vi.fn(),
  accountHasPassword: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/" }));
vi.mock("@/server/auth/page-guard", () => ({ requireActiveSessionPage }));
vi.mock("@/server/auth/password-reset", () => ({ accountHasPassword }));
vi.mock("./change-password-form", () => ({ ChangePasswordForm: () => null }));

import ChangePasswordPage from "./page";

const renderPageIn = async (language: AppLanguage) => {
  vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
  const page = await ChangePasswordPage();
  render(<LanguageProvider language={language}>{page}</LanguageProvider>);
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the change-password page of an account without a password", () => {
  beforeEach(() => {
    requireActiveSessionPage.mockResolvedValue({ user: { id: "user-42", role: "candidate" } });
    accountHasPassword.mockResolvedValue(false);
  });

  it.each([
    [
      "id" as const,
      "Akun Anda masuk dengan Google",
      "Akun ini tidak memiliki password, jadi tidak ada yang bisa diubah. Masuk lewat tombol 'Lanjut dengan Google'.",
    ],
    [
      "en" as const,
      "Your account signs in with Google",
      "This account has no password, so there is nothing to change. Sign in with the 'Continue with Google' button.",
    ],
  ])("reads in %s", async (language, heading, sentence) => {
    await renderPageIn(language);

    expect(screen.getByRole("heading", { level: 1, name: heading })).toBeTruthy();
    const paragraph = screen.getByText(sentence);
    expect(paragraph.textContent).toContain(`'${SIGN_IN_WORDS[language].googleButton}'`);
  });
});

describe("the change-password page without an active session", () => {
  it("reads neither the password nor the language when the session check redirects", async () => {
    requireActiveSessionPage.mockRejectedValueOnce(new Error("NEXT_REDIRECT"));

    await expect(ChangePasswordPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(accountHasPassword).not.toHaveBeenCalled();
    expect(readRequestLanguage).not.toHaveBeenCalled();
  });
});
