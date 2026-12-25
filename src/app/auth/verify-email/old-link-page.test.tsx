// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const authService = vi.hoisted(() => {
  const refuse = () =>
    vi.fn(() => {
      throw new Error("the old-link page must not call the auth service");
    });

  return {
    verifyRegistrationEmailToken: refuse(),
    verifyEmailCodeAndSetPassword: refuse(),
    registerUserWithCredentials: refuse(),
    resendRegistrationVerification: refuse(),
    authenticateWithEmailPassword: refuse(),
    classifyEmailForLogin: refuse(),
  };
});

vi.mock("@/server/auth/credentials-auth", () => ({
  ...authService,
  CredentialsAuthError: class extends Error {},
}));

import { readRequestLanguage } from "@/server/language/request-language";
import VerifyEmailPage from "./page";

describe("the page an old verification link opens", () => {
  it("explains that links are no longer used and changes nothing", async () => {
    render(await VerifyEmailPage());

    expect(screen.getByText("Tautan ini sudah tidak dipakai")).toBeTruthy();
    const signInLink = screen.getByRole("link", { name: /Ke halaman masuk/ });
    expect(signInLink.getAttribute("href")).toBe("/auth/login");
    for (const serviceFunction of Object.values(authService)) {
      expect(serviceFunction).not.toHaveBeenCalled();
    }
  });
});

describe("the old link page in English", () => {
  it("shows the heading, the sentence and the link to the sign-in page", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    render(await VerifyEmailPage());

    expect(screen.getByRole("heading", { name: "This link is no longer used" })).toBeTruthy();
    expect(
      screen.getByText(
        "Lombakita now verifies emails with a code. Sign in with your email and password, then request a verification code.",
      ),
    ).toBeTruthy();
    const signInLink = screen.getByRole("link", { name: "Go to the sign-in page" });
    expect(signInLink.getAttribute("href")).toBe("/auth/login");
  });
});
