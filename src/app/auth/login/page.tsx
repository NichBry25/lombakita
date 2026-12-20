import type { Metadata } from "next";
import { headers } from "next/headers";
import { ButtonLink } from "@/components/ui";
import { AuthEntry } from "@/components/auth/auth-entry";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { OAuthRolePicker } from "@/components/auth/oauth-role-picker";
import { isEmailAuthConfigured, isGoogleAuthConfigured } from "@/server/auth/auth.config";
import { verifyGoogleIdentityCarrier } from "@/server/auth/oauth-identity-carrier";
import { resolveClaimInviteEmailByToken } from "@/server/invitations/invite-resolution";
import { getDb } from "@/server/db/client";
import { sameSiteReturnPathOr } from "@/lib/session/return-path";
import { SIGN_IN_CHOSEN_PARAM } from "@/lib/auth/signInLinkOf";
import { isInAppBrowserUserAgent } from "@/lib/auth/in-app-browser";
import { serverEnv } from "@/config/env.server";
import { GOOGLE_EMAIL_UNVERIFIED_MESSAGE } from "@/lib/errors/error-copy";

export const metadata: Metadata = { title: "Masuk · Lombakita" };

const SIGN_IN_REASON_LINE = "Masuk dulu untuk membuka halaman yang Anda tuju.";

// Single method-first auth entry. `/auth/login` is the one canonical entry point;
// `/auth/register`, `/auth/signup`, and `/auth/sign-in` all redirect here. Auth.js `pages.signIn`
// points here. Three render modes:
//   - ?oauth=<carrier>  → brand-new-Google-user role picker, after server-side carrier
//                          verification; invalid/expired carrier → restart notice.
//   - default            → method-first entry (Google + email/password), all paths handled by
//                          <AuthEntry/>.
//   - ?error / ?verified → notices (e.g. oauth_link_denied deny notice; email-verified success).
const mapSignInPageError = (error: string): string => {
  // Safe-link fail-closed deny notice. Deliberately non-leaking: it does NOT reveal
  // whether an account exists for the Google email or why linking was refused.
  if (error === "oauth_link_denied") {
    return "Masuk dengan Google tidak dapat diselesaikan untuk email ini. Jika Anda sudah punya akun, masuk dengan metode yang terdaftar (mis. email & password).";
  }
  if (error === "oauth_session_mismatch") {
    return "Anda sudah masuk dengan akun lain. Keluar dulu lalu coba lagi masuk dengan Google.";
  }
  if (error === "oauth_email_unverified") {
    return GOOGLE_EMAIL_UNVERIFIED_MESSAGE;
  }
  // Single-use OAuth carrier. The role picker maps this code itself and next-auth sends a
  // failed authorize to its own error page, so only a typed URL reaches this branch.
  if (error === "carrier_replayed") {
    return "Sesi pendaftaran Google ini tidak dapat digunakan lagi. Silakan mulai lagi masuk dengan Google.";
  }
  // Failed-login lockout.
  if (error.includes("RATE_LIMITED")) {
    return "Terlalu banyak percobaan login gagal. Tunggu beberapa menit sebelum mencoba lagi.";
  }
  if (error.includes("EMAIL_NOT_VERIFIED")) {
    return "Login ditolak karena email belum diverifikasi. Masuk dengan email dan password Anda, lalu minta kode verifikasi.";
  }
  if (error.includes("INVALID_CREDENTIALS") || error === "CredentialsSignin") {
    return "Login gagal karena email atau password tidak cocok. Periksa kembali data login Anda.";
  }
  if (error === "AccessDenied") {
    return "Akses ditolak karena sesi Anda tidak valid. Login ulang dengan akun yang benar.";
  }
  if (error === "Configuration") {
    return "Login gagal karena konfigurasi autentikasi belum lengkap. Hubungi admin sistem.";
  }
  return "Login gagal. Coba ulang atau hubungi admin jika masalah berlanjut.";
};

export default async function LoginPage(props: {
  searchParams?: Promise<{
    error?: string;
    verified?: string;
    passwordChanged?: string;
    email?: string;
    callbackUrl?: string;
    [SIGN_IN_CHOSEN_PARAM]?: string;
    oauth?: string;
    invite?: string;
  }>;
}) {
  const searchParams = await props.searchParams;
  const oauthCarrier = searchParams?.oauth;

  // Brand-new-Google-user landing. Verify the HMAC carrier
  // server-side; valid → role picker (account created only on role selection); invalid/expired →
  // restart notice.
  if (oauthCarrier) {
    const claims = verifyGoogleIdentityCarrier(oauthCarrier);

    if (!claims) {
      return (
        <AuthPageFrame>
          <div className="auth-state auth-state-centered stack-md">
            <span className="auth-state-icon" data-tone="error" aria-hidden="true">
              !
            </span>
            <div className="stack-xs">
              <h1>Sesi pendaftaran tidak valid</h1>
            </div>
            <ButtonLink variant="primary" size="md" href="/auth/login">
              Kembali ke halaman masuk
            </ButtonLink>
          </div>
        </AuthPageFrame>
      );
    }

    return <OAuthRolePicker carrier={oauthCarrier} email={claims.email} name={claims.name} />;
  }

  const error = searchParams?.error;
  const verified = searchParams?.verified === "1";
  const passwordChanged = searchParams?.passwordChanged === "1";
  const checkedReturn = sameSiteReturnPathOr(searchParams?.callbackUrl, serverEnv.authUrl, "");

  // Claim-signup link (?invite=<rawToken> from a pending_claim invite email). Resolve
  // the token to the invited email server-side and prefill it, so the new account is created with
  // the exact address claim-at-signup matches. Falls back to ?email= when no invite token is given.
  // Only `pending_claim` invites resolve here — a token never reveals an existing user's email.
  let email = searchParams?.email;
  if (searchParams?.invite) {
    const invitedEmail = await resolveClaimInviteEmailByToken(searchParams.invite, getDb());
    if (invitedEmail) {
      email = invitedEmail;
    }
  }

  const callbackUrl = checkedReturn || (searchParams?.invite ? "/inbox" : undefined);
  // A sign-in link a person presses (signInLinkOf) carries the marker: that visitor chose to sign in, no page sent them.
  const choseToSignIn = searchParams?.[SIGN_IN_CHOSEN_PARAM] !== undefined;
  const sentHereFromAnotherPage = checkedReturn !== "" && checkedReturn !== "/" && !choseToSignIn;
  const reasonLine = sentHereFromAnotherPage ? SIGN_IN_REASON_LINE : undefined;

  const requestHeaders = await headers();
  const inAppBrowser = isInAppBrowserUserAgent(requestHeaders.get("user-agent"));

  return (
    <AuthPageFrame>
      <div className="stack-md">
        <AuthEntry
          googleEnabled={isGoogleAuthConfigured && !inAppBrowser}
          inAppBrowserNotice={isGoogleAuthConfigured && inAppBrowser}
          verificationEnabled={isEmailAuthConfigured}
          callbackUrl={callbackUrl}
          reasonLine={reasonLine}
          initialEmail={email}
          verifiedNotice={verified}
          passwordChangedNotice={passwordChanged}
          initialErrorMessage={error ? mapSignInPageError(error) : undefined}
        />
      </div>
    </AuthPageFrame>
  );
}
