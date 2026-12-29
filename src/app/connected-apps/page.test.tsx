// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

const { getCurrentSession, listConnectedApps, redirect } = vi.hoisted(() => ({
  getCurrentSession: vi.fn(),
  listConnectedApps: vi.fn(),
  redirect: vi.fn((address: string): never => {
    throw new Error(`redirect ${address}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/auth/session", () => ({ getCurrentSession }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/connected-apps/connected-app-list-service", () => ({ listConnectedApps }));
vi.mock("./connected-apps-list", () => ({
  ConnectedAppsList: (props: { apps: unknown[]; expectedUserId: string }) => (
    <p>{`list of ${props.apps.length} for ${props.expectedUserId}`}</p>
  ),
}));

import ConnectedAppsPage, { generateMetadata } from "./page";

const renderPage = async (language: AppLanguage = "id") => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await ConnectedAppsPage();
  render(<LanguageProvider language={language}>{page}</LanguageProvider>);
};

const signedIn = (role: string | undefined) => ({ user: { id: "user-1", role } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readRequestLanguage).mockResolvedValue("id");
  getCurrentSession.mockResolvedValue(signedIn("candidate"));
  listConnectedApps.mockResolvedValue([]);
});

describe("the connected apps page", () => {
  it.each(["candidate", "recruiter"])("lists the apps of a %s account", async (role) => {
    getCurrentSession.mockResolvedValue(signedIn(role));

    await renderPage();

    expect(screen.getByText("list of 0 for user-1")).toBeTruthy();
    expect(listConnectedApps).toHaveBeenCalledWith("user-1");
  });

  it.each([
    ["id" as const, "Aplikasi terhubung"],
    ["en" as const, "Connected apps"],
  ])("is titled in %s", async (language, title) => {
    vi.mocked(readRequestLanguage).mockResolvedValue(language);
    const metadata = await generateMetadata();
    await renderPage(language);

    expect(metadata.title).toBe(title);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
  });

  it.each(["platform_ops", "finance_ops", "reviewer_or_judge"])(
    "shows a %s account the staff text and no list",
    async (role) => {
      getCurrentSession.mockResolvedValue(signedIn(role));

      await renderPage();

      expect(
        screen.getByText("Akun tim Lombakita tidak dapat dihubungkan ke aplikasi luar."),
      ).toBeTruthy();
      expect(screen.queryByText(/^list of/)).toBeNull();
      expect(listConnectedApps).not.toHaveBeenCalled();
    },
  );

  it("fails, and sends nobody to sign in, when the account cannot be read", async () => {
    getCurrentSession.mockResolvedValue({
      user: { id: "user-1", accountStateUnavailable: true },
    });

    await expect(ConnectedAppsPage()).rejects.toMatchObject({ code: "account_state_unavailable" });
    expect(redirect).not.toHaveBeenCalled();
    expect(listConnectedApps).not.toHaveBeenCalled();
  });

  it.each([
    ["a signed-out visitor", null],
    ["an account with no role", signedIn(undefined)],
  ])("sends %s to sign in", async (_case, session) => {
    getCurrentSession.mockResolvedValue(session);

    await expect(ConnectedAppsPage()).rejects.toThrow(
      "redirect /auth/login?callbackUrl=%2Fconnected-apps",
    );
    expect(listConnectedApps).not.toHaveBeenCalled();
  });
});
