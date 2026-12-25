// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { readRequestLanguage } from "@/server/language/request-language";

vi.mock("next/navigation", () => ({ usePathname: () => "/auth/reset-password" }));

import ResetPasswordPage from "./page";

describe("the reset-password page without a token", () => {
  it.each([
    [
      "id" as const,
      "Tautan atur ulang tidak valid",
      "Tautan tidak lengkap. Minta tautan baru.",
      "Minta tautan baru",
    ],
    [
      "en" as const,
      "The reset link is not valid",
      "The link is incomplete. Request a new link.",
      "Request a new link",
    ],
  ])("reads in %s", async (language, title, description, buttonName) => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    const page = await ResetPasswordPage({ searchParams: Promise.resolve({}) });

    render(<LanguageProvider language={language}>{page}</LanguageProvider>);

    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
    expect(screen.getByRole("link", { name: buttonName })).toBeTruthy();
  });
});
