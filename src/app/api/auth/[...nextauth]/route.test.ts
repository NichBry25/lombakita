// @vitest-environment node
//
// A password sign-in through the sign-in route, with the real next-auth and the real authOptions.
// The password check, the account language read, next/headers and the environment are replaced.

import { createRequire } from "node:module";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  authenticateMock,
  readAccountLanguageMock,
  reportUnexpectedErrorMock,
  browserCookies,
  cookieStore,
} = vi.hoisted(() => {
  const browserCookies = new Map<string, string>();
  return {
    authenticateMock: vi.fn(),
    readAccountLanguageMock: vi.fn(),
    reportUnexpectedErrorMock: vi.fn(),
    browserCookies,
    cookieStore: {
      getAll: () => [...browserCookies].map(([name, value]) => ({ name, value })),
      get: () => undefined,
      set: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock("next/headers", () => ({
  cookies: async () => cookieStore,
  headers: async () => new Headers(),
}));
vi.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: vi.fn(() => ({ adapter: "mock" })) }));
vi.mock("@/config/env.server", () => ({
  assertRuntimeEnv: vi.fn(),
  serverEnv: {
    resendApiKey: "k",
    authEmailFrom: "noreply@example.com",
    databaseUrl: "postgresql://local",
    authSecret: "test-sign-in-route-secret",
    authUrl: "http://localhost:3000",
  },
}));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({ db: "mock" })) }));
vi.mock("@/server/auth/credentials-auth", () => ({
  authenticateWithEmailPassword: authenticateMock,
  normalizeEmail: (email: string) => email.trim().toLowerCase(),
}));
vi.mock("@/server/accounts/account-language-service", () => ({
  readAccountLanguage: readAccountLanguageMock,
}));
vi.mock("@/server/observability/report-unexpected-error", () => ({
  reportUnexpectedError: reportUnexpectedErrorMock,
}));

import { GET, POST } from "@/app/api/auth/[...nextauth]/route";

// next-auth loads next/headers with require, which vi.mock does not reach.
const requireFromNextAuth = createRequire(createRequire(import.meta.url).resolve("next-auth"));
const nextHeadersOfNextAuth = requireFromNextAuth("next/headers");

const APP_ORIGIN = "http://localhost:3000";

const SESSION_COOKIE = expect.stringMatching(
  /^next-auth\.session-token=[\w.-]+; Path=\/; Expires=[^;]+ GMT; HttpOnly; SameSite=Lax$/,
);

const callbackCookieOf = (encodedPath: string) =>
  `next-auth.callback-url=http%3A%2F%2Flocalhost%3A3000${encodedPath}; Path=/; HttpOnly; SameSite=Lax`;

const languageCookieOf = (language: string) =>
  `lombakita-language=${language}; path=/; max-age=31536000; SameSite=Lax`;

const answerAfterTimer = (answer: () => unknown) =>
  new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        resolve(answer());
      } catch (error) {
        reject(error);
      }
    }, 20);
  });

const contextOf = (...nextauth: string[]) => ({ params: Promise.resolve({ nextauth }) });

// Takes the CSRF token the way the sign-in form does, and keeps its cookie as the browser would.
const takeCsrfToken = async (): Promise<string> => {
  const request = new NextRequest(`${APP_ORIGIN}/api/auth/csrf`);
  const response = await GET(request, contextOf("csrf"));
  const setCookies = response.headers.getSetCookie().join("\n");
  const encodedValue = /^next-auth\.csrf-token=([^;]+)/m.exec(setCookies)?.[1];
  if (!encodedValue) throw new Error("No CSRF cookie");
  browserCookies.set("next-auth.csrf-token", decodeURIComponent(encodedValue));

  const body = await response.json();
  return body.csrfToken;
};

const signIn = async (callbackUrl = "/competitions"): Promise<Response> => {
  const csrfToken = await takeCsrfToken();
  const form = new URLSearchParams({
    csrfToken,
    callbackUrl,
    json: "true",
    email: "user@example.com",
    password: "a-password",
  });
  const request = new NextRequest(`${APP_ORIGIN}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  return POST(request, contextOf("callback", "credentials"));
};

beforeEach(() => {
  vi.stubEnv("APP_ENV", "preview");
  vi.stubEnv("NEXTAUTH_URL", APP_ORIGIN);
  vi.spyOn(nextHeadersOfNextAuth, "cookies").mockImplementation(async () => cookieStore);
  vi.spyOn(nextHeadersOfNextAuth, "headers").mockImplementation(async () => new Headers());
  authenticateMock.mockResolvedValue({
    status: "authenticated",
    user: { id: "user_1", email: "user@example.com", role: "candidate" },
  });
});

afterEach(() => {
  const cookieWrites = [...cookieStore.set.mock.calls];
  browserCookies.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  // Checked after the cleanup, so that one failing case cannot fail the cases that follow it.
  expect(cookieWrites).toEqual([]);
});

describe("the sign-in route and the saved language", () => {
  it.each(["en", "id"])(
    "answers with the session cookie and one language cookie for an account that holds %s",
    async (saved) => {
      readAccountLanguageMock.mockImplementation(() => answerAfterTimer(() => saved));

      const response = await signIn();

      expect(response.status).toBe(200);
      expect(response.headers.getSetCookie()).toEqual([
        callbackCookieOf("%2Fcompetitions"),
        SESSION_COOKIE,
        languageCookieOf(saved),
      ]);
      expect(readAccountLanguageMock.mock.calls).toEqual([["user_1"]]);
      expect(reportUnexpectedErrorMock).not.toHaveBeenCalled();
    },
  );

  it("signs in with a return address that holds a bare percent sign", async () => {
    readAccountLanguageMock.mockImplementation(() => answerAfterTimer(() => "en"));

    const response = await signIn("/competitions?q=100%");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      url: `${APP_ORIGIN}/competitions?q=100%`,
    });
    expect(response.headers.getSetCookie()).toEqual([
      callbackCookieOf("%2Fcompetitions%3Fq%3D100%25"),
      SESSION_COOKIE,
      languageCookieOf("en"),
    ]);
  });

  it("adds no language cookie and reads no account while English is closed", async () => {
    vi.stubEnv("APP_ENV", "production");
    readAccountLanguageMock.mockImplementation(() => answerAfterTimer(() => "en"));

    const response = await signIn();

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([
      callbackCookieOf("%2Fcompetitions"),
      SESSION_COOKIE,
    ]);
    expect(readAccountLanguageMock).not.toHaveBeenCalled();
  });

  it("lets the sign-in stand and reports a failed read", async () => {
    const failure = new Error("read failed");
    readAccountLanguageMock.mockImplementation(() =>
      answerAfterTimer(() => {
        throw failure;
      }),
    );

    const response = await signIn();

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([
      callbackCookieOf("%2Fcompetitions"),
      SESSION_COOKIE,
    ]);
    expect(reportUnexpectedErrorMock.mock.calls).toEqual([["sign-in language", failure]]);
  });

  it("adds no language cookie for a wrong password", async () => {
    authenticateMock.mockResolvedValue({ status: "invalid_credentials" });
    readAccountLanguageMock.mockImplementation(() => answerAfterTimer(() => "en"));

    const response = await signIn();

    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([callbackCookieOf("%2Fcompetitions")]);
    expect(readAccountLanguageMock).not.toHaveBeenCalled();
  });
});
