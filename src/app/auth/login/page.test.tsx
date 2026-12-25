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

  it("drops a return address longer than 512 characters", async () => {
    const callbackUrl = await callbackUrlPassedFor({ callbackUrl: "/" + "a".repeat(512) });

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
