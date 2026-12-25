// @vitest-environment jsdom

import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import ChangePasswordLoading from "./change-password/loading";
import ForgotPasswordLoading from "./forgot-password/loading";
import AuthLoading from "./loading";
import MfaChallengeLoading from "./mfa/challenge/loading";
import MfaEnrollLoading from "./mfa/enroll/loading";
import PostLoginLoading from "./post-login/loading";
import ResetPasswordLoading from "./reset-password/loading";
import VerifyEmailLoading from "./verify-email/loading";
import VerifyRequestLoading from "./verify-request/loading";
import VerifyRoleLoading from "./verify-role/loading";

const loadingStates: Array<[string, ComponentType, string, string]> = [
  ["auth", AuthLoading, "Memuat autentikasi", "Loading sign-in"],
  ["post-login", PostLoginLoading, "Mengalihkan", "Redirecting"],
  [
    "verify-request",
    VerifyRequestLoading,
    "Memuat permintaan verifikasi",
    "Loading verification request",
  ],
  ["verify-email", VerifyEmailLoading, "Memuat verifikasi email", "Loading email verification"],
  ["verify-role", VerifyRoleLoading, "Memuat verifikasi peran", "Loading role verification"],
  [
    "forgot-password",
    ForgotPasswordLoading,
    "Memuat halaman atur ulang password",
    "Loading reset password page",
  ],
  [
    "reset-password",
    ResetPasswordLoading,
    "Memuat halaman buat password baru",
    "Loading new password page",
  ],
  [
    "change-password",
    ChangePasswordLoading,
    "Memuat halaman ubah password",
    "Loading change password page",
  ],
  [
    "mfa/enroll",
    MfaEnrollLoading,
    "Memuat pengaktifan verifikasi dua langkah",
    "Loading two-step verification setup",
  ],
  [
    "mfa/challenge",
    MfaChallengeLoading,
    "Memuat verifikasi dua langkah",
    "Loading two-step verification",
  ],
];

const mainNameOfRendered = (Loading: ComponentType, language: AppLanguage): string | null => {
  const { unmount } = render(
    <LanguageProvider language={language}>
      <Loading />
    </LanguageProvider>,
  );
  const name = screen.getByRole("main").getAttribute("aria-label");
  unmount();
  return name;
};

describe("the names of the auth loading states", () => {
  it.each(loadingStates)(
    "names the %s loading state in the language of the page",
    (_route, Loading, indonesianName, englishName) => {
      expect(mainNameOfRendered(Loading, "id")).toBe(indonesianName);
      expect(mainNameOfRendered(Loading, "en")).toBe(englishName);
    },
  );
});
