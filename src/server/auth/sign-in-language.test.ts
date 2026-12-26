// @vitest-environment node
//
// The sign-in event of authOptions gives the browser the saved language of the account. The account
// read and the cookie store are replaced, the event and the English gate are real.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { readAccountLanguageMock, cookieStore, cookiesMock, reportUnexpectedErrorMock } = vi.hoisted(
  () => {
    const store = { set: vi.fn() };
    return {
      readAccountLanguageMock: vi.fn(),
      cookieStore: store,
      cookiesMock: vi.fn(async () => store),
      reportUnexpectedErrorMock: vi.fn(),
    };
  },
);

vi.mock("next/headers", () => ({ cookies: cookiesMock }));
vi.mock("@/server/accounts/account-language-service", () => ({
  readAccountLanguage: readAccountLanguageMock,
}));
vi.mock("@/server/observability/report-unexpected-error", () => ({
  reportUnexpectedError: reportUnexpectedErrorMock,
}));
vi.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: vi.fn(() => ({ adapter: "mock" })) }));
vi.mock("@/config/env.server", () => ({
  assertRuntimeEnv: vi.fn(),
  serverEnv: {
    resendApiKey: "k",
    authEmailFrom: "noreply@example.com",
    databaseUrl: "postgresql://local",
    authSecret: "secret",
    authUrl: "http://localhost:3000",
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({ db: "mock" })) }));

import { authOptions } from "@/server/auth/auth.config";

const signIn = async () => {
  await authOptions.events!.signIn!({ user: { id: "user_1", role: "candidate" } } as never);
};

beforeEach(() => {
  vi.stubEnv("APP_ENV", "preview");
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("the sign-in event and the saved language", () => {
  it.each(["en", "id"])(
    "gives the browser the cookie of an account that holds %s",
    async (saved) => {
      readAccountLanguageMock.mockResolvedValue(saved);

      await signIn();

      expect(readAccountLanguageMock.mock.calls).toEqual([["user_1"]]);
      expect(cookieStore.set.mock.calls).toEqual([
        ["lombakita-language", saved, { path: "/", maxAge: 31536000, sameSite: "lax" }],
      ]);
      expect(reportUnexpectedErrorMock).not.toHaveBeenCalled();
    },
  );

  it("reads and sets nothing while English is closed", async () => {
    vi.stubEnv("APP_ENV", "production");
    readAccountLanguageMock.mockResolvedValue("en");

    await signIn();

    expect(readAccountLanguageMock).not.toHaveBeenCalled();
    expect(cookiesMock).not.toHaveBeenCalled();
    expect(cookieStore.set).not.toHaveBeenCalled();
  });

  it("sets nothing for an account that does not exist", async () => {
    readAccountLanguageMock.mockResolvedValue(undefined);

    await signIn();

    expect(cookieStore.set).not.toHaveBeenCalled();
  });

  it("lets the sign-in stand and reports a failed read", async () => {
    const failure = new Error("read failed");
    readAccountLanguageMock.mockRejectedValue(failure);

    await expect(signIn()).resolves.toBeUndefined();

    expect(cookieStore.set).not.toHaveBeenCalled();
    expect(reportUnexpectedErrorMock.mock.calls).toEqual([["sign-in language", failure]]);
  });

  it("lets the sign-in stand and reports a cookie that cannot be set", async () => {
    const failure = new Error("cookie refused");
    readAccountLanguageMock.mockResolvedValue("en");
    cookieStore.set.mockImplementationOnce(() => {
      throw failure;
    });

    await expect(signIn()).resolves.toBeUndefined();

    expect(reportUnexpectedErrorMock.mock.calls).toEqual([["sign-in language", failure]]);
  });
});
