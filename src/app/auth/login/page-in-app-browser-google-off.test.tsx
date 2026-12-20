// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { AuthEntry } = vi.hoisted(() => ({
  AuthEntry: vi.fn<(props: Record<string, unknown>) => null>(() => null),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": INSTAGRAM_USER_AGENT }),
}));
vi.mock("@/components/auth/auth-entry", () => ({ AuthEntry }));
vi.mock("@/components/auth/oauth-role-picker", () => ({ OAuthRolePicker: () => null }));
vi.mock("@/server/auth/auth.config", () => ({
  isEmailAuthConfigured: true,
  isGoogleAuthConfigured: false,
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

beforeEach(() => {
  AuthEntry.mockClear();
});

describe("the sign-in page inside an in-app browser with Google off", () => {
  it("shows no note when Google is off anyway", async () => {
    renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    const props = AuthEntry.mock.calls.at(-1)?.[0];

    expect(props?.googleEnabled).toBe(false);
    expect(props?.inAppBrowserNotice).toBe(false);
  });
});
