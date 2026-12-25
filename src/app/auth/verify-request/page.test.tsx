// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { readRequestLanguage } from "@/server/language/request-language";
import VerifyRequestPage from "./page";

describe("the page after a sign-up by email", () => {
  it.each([
    [
      "id",
      "Periksa email Anda",
      "Jika Anda baru mendaftar, kami telah mengirim email verifikasi akun. Periksa juga folder spam bila pesan belum terlihat.",
      "Kembali ke halaman masuk",
    ],
    [
      "en",
      "Check your email",
      "If you have just signed up, we have sent an email to verify your account. Check your spam folder too if you do not see it yet.",
      "Back to the sign-in page",
    ],
  ] as const)(
    "shows the heading, the sentence and the link in %s",
    async (language, heading, sentence, linkName) => {
      vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);

      render(await VerifyRequestPage());

      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
      expect(screen.getByText(sentence)).toBeTruthy();
      const signInLink = screen.getByRole("link", { name: linkName });
      expect(signInLink.getAttribute("href")).toBe("/auth/login");
    },
  );
});
