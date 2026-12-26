// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import type { Metadata } from "next";

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/components/auth/auth-entry", () => ({ AuthEntry: () => null }));
vi.mock("@/components/auth/auth-page-frame", () => ({ AuthPageFrame: () => null }));
vi.mock("@/components/auth/oauth-role-picker", () => ({ OAuthRolePicker: () => null }));
vi.mock("@/components/ui", () => ({
  ButtonLink: () => null,
  Feedback: () => null,
  Icon: () => null,
}));
vi.mock("./forgot-password/forgot-password-form", () => ({ ForgotPasswordForm: () => null }));
vi.mock("./reset-password/reset-password-form", () => ({ ResetPasswordForm: () => null }));
vi.mock("./reset-password/reset-link-error-state", () => ({ ResetLinkErrorState: () => null }));
vi.mock("./verify-role/verify-role-form", () => ({ VerifyRoleForm: () => null }));
vi.mock("./mfa/enroll/mfa-enroll-form", () => ({ MfaEnrollForm: () => null }));
vi.mock("./mfa/challenge/mfa-challenge-form", () => ({ MfaChallengeForm: () => null }));
vi.mock("./change-password/change-password-form", () => ({ ChangePasswordForm: () => null }));
vi.mock("@/config/env.server", () => ({ serverEnv: { authUrl: "https://lombakita.local" } }));
vi.mock("@/server/auth/auth.config", () => ({
  isEmailAuthConfigured: true,
  isGoogleAuthConfigured: false,
}));
vi.mock("@/server/auth/oauth-identity-carrier", () => ({
  verifyGoogleIdentityCarrier: () => null,
}));
vi.mock("@/server/invitations/invite-resolution", () => ({
  resolveClaimInviteEmailByToken: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/auth/page-guard", () => ({ requireActiveSessionPage: vi.fn() }));
vi.mock("@/server/auth/password-reset", () => ({ accountHasPassword: vi.fn() }));
vi.mock("@/server/auth/access-core", () => ({ AccessError: class AccessError extends Error {} }));
vi.mock("@/server/auth/mfa/factor-service", () => ({ startMfaEnrolment: vi.fn() }));
vi.mock("@/server/auth/mfa/mfa-core", () => ({ MfaError: class MfaError extends Error {} }));
vi.mock("@/server/auth/mfa/otpauth-qr", () => ({ renderOtpauthQrDataUrl: vi.fn() }));
vi.mock("@/server/auth/role-verification", () => ({
  getUnverifiedRoles: vi.fn(),
  isVerifiableRole: vi.fn(),
  dashboardPathForRole: vi.fn(),
}));
vi.mock("@/server/candidate/candidate-profile-service", () => ({
  getCandidateProfile: vi.fn(),
}));

import { generateMetadata as changePasswordMetadata } from "./change-password/page";
import { generateMetadata as forgotPasswordMetadata } from "./forgot-password/page";
import { generateMetadata as loginMetadata } from "./login/page";
import { generateMetadata as mfaChallengeMetadata } from "./mfa/challenge/page";
import { generateMetadata as mfaEnrollMetadata } from "./mfa/enroll/page";
import { generateMetadata as resetPasswordMetadata } from "./reset-password/page";
import { generateMetadata as verifyEmailMetadata } from "./verify-email/page";
import { generateMetadata as verifyRequestMetadata } from "./verify-request/page";
import { generateMetadata as verifyRoleMetadata } from "./verify-role/page";
import { readRequestLanguage } from "@/server/language/request-language";

type MetadataReader = () => Promise<Metadata>;

const pageTitles: Array<[string, MetadataReader, string]> = [
  ["login", loginMetadata, "Masuk · Lombakita"],
  ["forgot-password", forgotPasswordMetadata, "Atur ulang password · Lombakita"],
  ["reset-password", resetPasswordMetadata, "Password baru · Lombakita"],
  ["verify-email", verifyEmailMetadata, "Verifikasi email · Lombakita"],
  ["verify-request", verifyRequestMetadata, "Verifikasi email · Lombakita"],
  ["verify-role", verifyRoleMetadata, "Verifikasi peran · Lombakita"],
  ["mfa/enroll", mfaEnrollMetadata, "Aktifkan verifikasi dua langkah · Lombakita"],
  ["mfa/challenge", mfaChallengeMetadata, "Kode verifikasi · Lombakita"],
  ["change-password", changePasswordMetadata, "Ubah password · Lombakita"],
];

const englishPageTitles: Array<[string, MetadataReader, string]> = [
  ["login", loginMetadata, "Sign in · Lombakita"],
  ["forgot-password", forgotPasswordMetadata, "Reset password · Lombakita"],
  ["reset-password", resetPasswordMetadata, "New password · Lombakita"],
  ["verify-email", verifyEmailMetadata, "Email verification · Lombakita"],
  ["verify-request", verifyRequestMetadata, "Email verification · Lombakita"],
  ["verify-role", verifyRoleMetadata, "Role verification · Lombakita"],
  ["mfa/enroll", mfaEnrollMetadata, "Turn on two-step verification · Lombakita"],
  ["mfa/challenge", mfaChallengeMetadata, "Verification code · Lombakita"],
  ["change-password", changePasswordMetadata, "Change password · Lombakita"],
];

describe("the tab titles of the auth pages", () => {
  it.each(pageTitles)(
    "gives the page its own tab title: %s",
    async (_page, readMetadata, title) => {
      const metadata = await readMetadata();

      expect(metadata.title).toBe(title);
    },
  );

  it("keeps the no-referrer rule of the reset-password page", async () => {
    const metadata = await resetPasswordMetadata();

    expect(metadata.referrer).toBe("no-referrer");
    expect(metadata.title).toBe("Password baru · Lombakita");
  });
});

describe("the tab titles of the auth pages in English", () => {
  it.each(englishPageTitles)(
    "gives the page its own tab title: %s",
    async (_page, readMetadata, title) => {
      vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

      const metadata = await readMetadata();

      expect(metadata.title).toBe(title);
    },
  );

  it.each(["id", "en"] as const)(
    "keeps the no-referrer value of the reset-password page in both languages: %s",
    async (language) => {
      vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);

      const metadata = await resetPasswordMetadata();

      expect(metadata.referrer).toBe("no-referrer");
    },
  );
});
