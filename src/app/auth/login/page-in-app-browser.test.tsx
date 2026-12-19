// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { AuthEntry, requestUserAgent } = vi.hoisted(() => ({
  AuthEntry: vi.fn<(props: Record<string, unknown>) => null>(() => null),
  requestUserAgent: { current: "" },
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": requestUserAgent.current }),
}));
vi.mock("@/components/auth/auth-entry", () => ({ AuthEntry }));
vi.mock("@/components/auth/oauth-role-picker", () => ({ OAuthRolePicker: () => null }));
vi.mock("@/server/auth/auth.config", () => ({
  isEmailAuthConfigured: true,
  isGoogleAuthConfigured: true,
}));
vi.mock("@/server/auth/oauth-identity-carrier", () => ({
  verifyGoogleIdentityCarrier: () => null,
}));
vi.mock("@/server/invitations/invite-resolution", () => ({
  resolveClaimInviteEmailByToken: async () => null,
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/config/env.server", () => ({ serverEnv: { authUrl: "https://lombakita.local" } }));

import LoginPage from "@/app/auth/login/page";

const INSTAGRAM_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21A329 Instagram 300.0.0.29.110 (iPhone14,5)";
const CHROME_ANDROID_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

const authEntryPropsFor = async (userAgent: string) => {
  requestUserAgent.current = userAgent;
  renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
  return AuthEntry.mock.calls.at(-1)?.[0];
};

beforeEach(() => {
  AuthEntry.mockClear();
});

describe("the sign-in page inside an in-app browser", () => {
  it("turns Google off and shows the note inside Instagram", async () => {
    const props = await authEntryPropsFor(INSTAGRAM_USER_AGENT);

    expect(props?.googleEnabled).toBe(false);
    expect(props?.inAppBrowserNotice).toBe(true);
  });

  it("keeps Google on in a phone browser", async () => {
    const props = await authEntryPropsFor(CHROME_ANDROID_USER_AGENT);

    expect(props?.googleEnabled).toBe(true);
    expect(props?.inAppBrowserNotice).toBe(false);
  });
});
