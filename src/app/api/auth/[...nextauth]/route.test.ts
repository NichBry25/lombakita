// @vitest-environment node
//
// Sign-ins through the sign-in route, with the real next-auth and the real authOptions. The password
// check, the account language read, next/headers and the environment are replaced. So are the parts
// that would reach Google or the database for a Google sign-in.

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
vi.mock("@auth/drizzle-adapter", () => ({
  DrizzleAdapter: vi.fn(() => ({
    getUserByAccount: async () => ({
      id: "user_google",
      email: "google@example.com",
      role: "candidate",
    }),
  })),
}));
// The real provider asks Google for its addresses, tokens and profile. This one answers by itself.
vi.mock("next-auth/providers/google", () => ({
  default: (options: Record<string, unknown>) => ({
    id: "google",
    name: "Google",
    type: "oauth",
    authorization: "https://google.example.test/authorize",
    checks: ["none"],
    token: { request: async () => ({ tokens: { access_token: "a-google-token" } }) },
    userinfo: { request: async () => ({ sub: "google_sub_1", email: "google@example.com" }) },
    profile: (claims: { sub: string; email: string }) => ({ id: claims.sub, email: claims.email }),
    options,
  }),
}));
vi.mock("@/server/auth/oauth-account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/oauth-account")>()),
  resolveGoogleOAuthSignIn: async () => true,
}));
vi.mock("@/config/env.server", () => ({
  assertRuntimeEnv: vi.fn(),
  serverEnv: {
    resendApiKey: "k",
    authEmailFrom: "noreply@example.com",
    databaseUrl: "postgresql://local",
    authSecret: "test-sign-in-route-secret",
    authUrl: "http://localhost:3000",
    googleClientId: "a-google-client-id",
    googleClientSecret: "a-google-client-secret",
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

const languageCookiesOf = (response: Response) =>
  response.headers.getSetCookie().filter((cookie) => cookie.startsWith("lombakita-language="));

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

const sendSignIn = (csrfToken: string, email: string, callbackUrl: string): Promise<Response> => {
  const form = new URLSearchParams({
    csrfToken,
    callbackUrl,
    json: "true",
    email,
    password: "a-password",
  });
  const request = new NextRequest(`${APP_ORIGIN}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  return POST(request, contextOf("callback", "credentials"));
};

const signIn = async (callbackUrl = "/competitions"): Promise<Response> => {
  const csrfToken = await takeCsrfToken();
  return sendSignIn(csrfToken, "user@example.com", callbackUrl);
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
  const cookieDeletes = [...cookieStore.delete.mock.calls];
  browserCookies.clear();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  // Checked after the cleanup, so that one failing case cannot fail the cases that follow it.
  expect(cookieWrites).toEqual([]);
  expect(cookieDeletes).toEqual([]);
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

  it("gives each of two sign-ins at the same time the language of its own account", async () => {
    const languageOfAccount = new Map([
      ["user_en", "en"],
      ["user_id", "id"],
    ]);
    const finishReadOf = new Map<string, () => void>();
    authenticateMock.mockImplementation(async (email: string) => ({
      status: "authenticated",
      user: { id: email.replace("@example.com", ""), email, role: "candidate" },
    }));
    readAccountLanguageMock.mockImplementation(
      (userId: string) =>
        new Promise((resolve) => {
          finishReadOf.set(userId, () => resolve(languageOfAccount.get(userId)));
        }),
    );
    const csrfToken = await takeCsrfToken();

    const answers = Promise.all([
      sendSignIn(csrfToken, "user_en@example.com", "/competitions"),
      sendSignIn(csrfToken, "user_id@example.com", "/competitions"),
    ]);
    await vi.waitFor(() => expect(finishReadOf.size).toBe(2));
    // The read of the English account ends last, but in the same turn of the event loop, so the two
    // answers are built step for step and a language shared between them reaches the wrong one.
    finishReadOf.get("user_id")?.();
    finishReadOf.get("user_en")?.();
    const [englishAnswer, indonesianAnswer] = await answers;

    expect(languageCookiesOf(englishAnswer)).toEqual([languageCookieOf("en")]);
    expect(languageCookiesOf(indonesianAnswer)).toEqual([languageCookieOf("id")]);
  });

  it("adds no language cookie to the CSRF answer that follows a sign-in", async () => {
    readAccountLanguageMock.mockImplementation(() => answerAfterTimer(() => "en"));
    const signInAnswer = await signIn();
    expect(languageCookiesOf(signInAnswer)).toEqual([languageCookieOf("en")]);

    const request = new NextRequest(`${APP_ORIGIN}/api/auth/csrf`);
    const response = await GET(request, contextOf("csrf"));

    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toEqual([callbackCookieOf("")]);
  });

  it("answers a Google sign-in, which returns on a GET, with the language cookie", async () => {
    readAccountLanguageMock.mockImplementation(() => answerAfterTimer(() => "en"));
    await takeCsrfToken();
    browserCookies.set("next-auth.callback-url", `${APP_ORIGIN}/competitions`);

    const request = new NextRequest(`${APP_ORIGIN}/api/auth/callback/google?code=a-google-code`);
    const response = await GET(request, contextOf("callback", "google"));

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(`${APP_ORIGIN}/competitions`);
    expect(response.headers.getSetCookie()).toEqual([SESSION_COOKIE, languageCookieOf("en")]);
    expect(readAccountLanguageMock.mock.calls).toEqual([["user_google"]]);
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
