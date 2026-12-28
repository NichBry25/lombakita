// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { AuthEntry, resolveClaimInviteEmailByToken } = vi.hoisted(() => ({
  AuthEntry: vi.fn<(props: Record<string, unknown>) => null>(() => null),
  resolveClaimInviteEmailByToken: vi.fn(async () => "invitee@example.com"),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/components/auth/auth-entry", () => ({ AuthEntry }));
vi.mock("@/components/auth/oauth-role-picker", () => ({ OAuthRolePicker: () => null }));
vi.mock("@/server/auth/auth.config", () => ({
  isEmailAuthConfigured: true,
  isGoogleAuthConfigured: false,
}));
vi.mock("@/server/auth/oauth-identity-carrier", () => ({
  verifyGoogleIdentityCarrier: () => null,
}));
vi.mock("@/server/invitations/invite-resolution", () => ({ resolveClaimInviteEmailByToken }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/config/env.server", () => ({ serverEnv: { authUrl: "https://lombakita.local" } }));

import LoginPage from "@/app/auth/login/page";
import { signInLinkOf } from "@/lib/auth/signInLinkOf";
import { readRequestLanguage } from "@/server/language/request-language";

const authEntryPropsFor = async (searchParams: Record<string, string>) => {
  renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(searchParams) }));
  return AuthEntry.mock.calls.at(-1)?.[0];
};

const callbackUrlPassedFor = async (searchParams: Record<string, string>) => {
  const lastProps = await authEntryPropsFor(searchParams);
  return lastProps?.callbackUrl;
};

describe("the sign-in page return address", () => {
  it("passes a path on this site through", async () => {
    const callbackUrl = await callbackUrlPassedFor({ callbackUrl: "/competitions/acme/lomba-1" });

    expect(callbackUrl).toBe("/competitions/acme/lomba-1");
  });

  it("drops a return address to another site", async () => {
    const callbackUrl = await callbackUrlPassedFor({ callbackUrl: "//example.com" });

    expect(callbackUrl).toBeUndefined();
  });

  it("drops a backslash return address", async () => {
    const callbackUrl = await callbackUrlPassedFor({ callbackUrl: "/\\example.com" });

    expect(callbackUrl).toBeUndefined();
  });

  it("sends an invite claim to the inbox", async () => {
    const callbackUrl = await callbackUrlPassedFor({ invite: "tok" });

    expect(callbackUrl).toBe("/inbox");
  });

  it("keeps a path on this site over the inbox for an invite", async () => {
    const callbackUrl = await callbackUrlPassedFor({
      invite: "tok",
      callbackUrl: "/competitions/acme/lomba-1",
    });

    expect(callbackUrl).toBe("/competitions/acme/lomba-1");
  });

  it("sends an invite to the inbox when its return address is another site", async () => {
    const callbackUrl = await callbackUrlPassedFor({ invite: "tok", callbackUrl: "//example.com" });

    expect(callbackUrl).toBe("/inbox");
  });

  it("keeps the path of an absolute return address on this site", async () => {
    // The shape next-auth hands back after a cancelled Google attempt.
    const callbackUrl = await callbackUrlPassedFor({
      callbackUrl: "https://lombakita.local/competitions/acme/lomba-1",
      error: "Callback",
    });

    expect(callbackUrl).toBe("/competitions/acme/lomba-1");
  });

  it("drops an absolute return address on another site", async () => {
    const callbackUrl = await callbackUrlPassedFor({
      callbackUrl: "https://example.com/competitions/acme/lomba-1",
    });

    expect(callbackUrl).toBeUndefined();
  });

  it("drops a return address longer than 2,048 characters", async () => {
    const callbackUrl = await callbackUrlPassedFor({ callbackUrl: "/" + "a".repeat(2048) });

    expect(callbackUrl).toBeUndefined();
  });
});

describe("the sign-in page reason line", () => {
  const REASON_SENTENCE = "Masuk dulu untuk membuka halaman yang Anda tuju.";

  it("gives the reason line for a return address on this site", async () => {
    const props = await authEntryPropsFor({ callbackUrl: "/saved" });

    expect(props?.reasonLine).toBe(REASON_SENTENCE);
  });

  it("gives the reason line when a page guard sends a visitor with only a return address", async () => {
    const props = await authEntryPropsFor({ callbackUrl: "/inbox" });

    expect(props?.reasonLine).toBe(REASON_SENTENCE);
  });

  it("gives no reason line when the visitor chose to sign in from the header", async () => {
    const props = await authEntryPropsFor({ callbackUrl: "/competitions", sendiri: "1" });

    expect(props?.reasonLine).toBeUndefined();
    expect(props?.callbackUrl).toBe("/competitions");
  });

  it("gives no reason line for the address the sign-in link builder produces", async () => {
    const link = signInLinkOf("/competitions/acme/lomba-1");
    const query = new URL(link, "https://lombakita.local").searchParams;
    const props = await authEntryPropsFor(Object.fromEntries(query));

    expect(props?.reasonLine).toBeUndefined();
    expect(props?.callbackUrl).toBe("/competitions/acme/lomba-1");
  });

  it("gives the reason line for an absolute return address on this site", async () => {
    const props = await authEntryPropsFor({
      callbackUrl: "https://lombakita.local/saved",
      error: "Callback",
    });

    expect(props?.reasonLine).toBe(REASON_SENTENCE);
  });

  it("gives no reason line without a return address", async () => {
    const props = await authEntryPropsFor({});

    expect(props?.reasonLine).toBeUndefined();
  });

  it("gives no reason line for a return address to another site", async () => {
    const props = await authEntryPropsFor({ callbackUrl: "//example.com" });

    expect(props?.reasonLine).toBeUndefined();
  });

  it("gives no reason line when the return address is the home page", async () => {
    const props = await authEntryPropsFor({ callbackUrl: "/" });

    expect(props?.reasonLine).toBeUndefined();
  });

  it("gives no reason line when the return address is the English home page", async () => {
    const props = await authEntryPropsFor({ callbackUrl: "/en" });

    expect(props?.reasonLine).toBeUndefined();
    expect(props?.callbackUrl).toBe("/en");
  });

  it("gives the reason line for another English address", async () => {
    const props = await authEntryPropsFor({ callbackUrl: "/en/competitions" });

    expect(props?.reasonLine).toBe(REASON_SENTENCE);
  });

  it("gives no reason line for an invite claim that falls back to the inbox", async () => {
    const props = await authEntryPropsFor({ invite: "tok" });

    expect(props?.reasonLine).toBeUndefined();
    expect(props?.callbackUrl).toBe("/inbox");
  });
});

describe("the sign-in page refusal notices", () => {
  it("tells a person Google could not verify to sign up by email and code", async () => {
    const props = await authEntryPropsFor({ error: "oauth_email_unverified" });

    expect(props?.initialErrorMessage).toBe(
      "Google belum memverifikasi email ini, sehingga akun tidak dapat dibuat dengan Google. Daftar dengan email dan password, lalu masukkan kode verifikasi yang kami kirim ke email Anda.",
    );
  });
});

describe("the sign-in page in English", () => {
  it("hands the entry the English reason line", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const props = await authEntryPropsFor({ callbackUrl: "/saved" });

    expect(props?.reasonLine).toBe("Sign in first to open the page you were heading to.");
  });

  it("hands the entry the English notice for an email Google has not verified", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const props = await authEntryPropsFor({ error: "oauth_email_unverified" });

    expect(props?.initialErrorMessage).toBe(
      "Google has not verified this email, so an account cannot be created with Google. Sign up with email and password, then enter the verification code we send to your email.",
    );
  });
});

const PAGE_ERROR_SENTENCES = [
  {
    code: "oauth_link_denied",
    indonesian:
      "Masuk dengan Google tidak dapat diselesaikan untuk email ini. Jika Anda sudah punya akun, masuk dengan metode yang terdaftar (mis. email & password).",
    english:
      "Sign-in with Google could not be completed for this email. If you already have an account, sign in with the method it was registered with (for example email & password).",
  },
  {
    code: "oauth_session_mismatch",
    indonesian:
      "Anda sudah masuk dengan akun lain. Keluar dulu lalu coba lagi masuk dengan Google.",
    english:
      "You are already signed in with another account. Sign out first, then try signing in with Google again.",
  },
  {
    code: "oauth_email_unverified",
    indonesian:
      "Google belum memverifikasi email ini, sehingga akun tidak dapat dibuat dengan Google. Daftar dengan email dan password, lalu masukkan kode verifikasi yang kami kirim ke email Anda.",
    english:
      "Google has not verified this email, so an account cannot be created with Google. Sign up with email and password, then enter the verification code we send to your email.",
  },
  {
    code: "carrier_replayed",
    indonesian:
      "Sesi pendaftaran Google ini tidak dapat digunakan lagi. Silakan mulai lagi masuk dengan Google.",
    english:
      "This Google sign-up session can no longer be used. Start signing in with Google again.",
  },
  {
    code: "RATE_LIMITED",
    indonesian: "Terlalu banyak percobaan login gagal. Tunggu beberapa menit sebelum mencoba lagi.",
    english: "Too many failed sign-in attempts. Wait a few minutes before trying again.",
  },
  {
    code: "EMAIL_NOT_VERIFIED",
    indonesian:
      "Login ditolak karena email belum diverifikasi. Masuk dengan email dan password Anda, lalu minta kode verifikasi.",
    english:
      "Sign-in was refused because the email is not verified yet. Sign in with your email and password, then request a verification code.",
  },
  {
    code: "INVALID_CREDENTIALS",
    indonesian:
      "Login gagal karena email atau password tidak cocok. Periksa kembali data login Anda.",
    english:
      "Sign-in failed because the email or password does not match. Check your sign-in details again.",
  },
  {
    code: "CredentialsSignin",
    indonesian:
      "Login gagal karena email atau password tidak cocok. Periksa kembali data login Anda.",
    english:
      "Sign-in failed because the email or password does not match. Check your sign-in details again.",
  },
  {
    code: "AccessDenied",
    indonesian: "Akses ditolak karena sesi Anda tidak valid. Login ulang dengan akun yang benar.",
    english:
      "Access was denied because your session is not valid. Sign in again with the right account.",
  },
  {
    code: "Configuration",
    indonesian: "Login gagal karena konfigurasi autentikasi belum lengkap. Hubungi admin sistem.",
    english:
      "Sign-in failed because the authentication setup is incomplete. Contact the system admin.",
  },
  {
    code: "a_code_the_page_does_not_name",
    indonesian: "Login gagal. Coba ulang atau hubungi admin jika masalah berlanjut.",
    english: "Sign-in failed. Try again, or contact the admin if the problem continues.",
  },
];

describe("the sign-in page error sentences", () => {
  it.each(PAGE_ERROR_SENTENCES)(
    "says the Indonesian sentence of $code",
    async ({ code, indonesian }) => {
      const props = await authEntryPropsFor({ error: code });

      expect(props?.initialErrorMessage).toBe(indonesian);
    },
  );

  it.each(PAGE_ERROR_SENTENCES)("says the English sentence of $code", async ({ code, english }) => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const props = await authEntryPropsFor({ error: code });

    expect(props?.initialErrorMessage).toBe(english);
  });
});

const unusableSignUpSessionScreen = async () => {
  const page = await LoginPage({ searchParams: Promise.resolve({ oauth: "refused-carrier" }) });
  const markup = renderToStaticMarkup(page);
  const heading = markup.match(/<h1>(.*?)<\/h1>/)?.[1];
  const link = markup.match(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/);
  const linkAddress = link?.[1];
  const linkName = link?.[2]?.replace(/<[^>]*>/g, "");
  return { heading, linkName, linkAddress };
};

describe("the screen of an unusable Google sign-up session", () => {
  it("names the problem and links back to the sign-in page in Indonesian", async () => {
    const screen = await unusableSignUpSessionScreen();

    expect(screen).toEqual({
      heading: "Sesi pendaftaran tidak valid",
      linkName: "Kembali ke halaman masuk",
      linkAddress: "/auth/login",
    });
  });

  it("names the problem and links back to the sign-in page in English", async () => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");

    const screen = await unusableSignUpSessionScreen();

    expect(screen).toEqual({
      heading: "The sign-up session is not valid",
      linkName: "Back to the sign-in page",
      linkAddress: "/auth/login",
    });
  });
});
