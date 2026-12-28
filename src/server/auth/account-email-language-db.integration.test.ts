// @vitest-environment node
//
// THE LANGUAGE OF THE EMAILS OF AN ACCOUNT, measured on a real Postgres. The password emails and the
// two sign-up codes are asked for through their routes and the organization email code through its
// service, and the real senders word them. The mail transport, the delivery gate, the limiter, the
// session and the request language are replaced. Every case runs inside a transaction that is always
// rolled back, and the transaction stands in for the database the services read.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Session } from "next-auth";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as changePost } from "@/app/api/v1/auth/password/change/route";
import { POST as confirmPost } from "@/app/api/v1/auth/password-reset/confirm/route";
import { POST as requestPost } from "@/app/api/v1/auth/password-reset/request/route";
import { POST as resendPost } from "@/app/api/v1/auth/register/resend/route";
import { POST as registerPost } from "@/app/api/v1/auth/register/route";
import { COMPANY } from "@/config/company";
import type { AppLanguage } from "@/lib/language/app-languages";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { hashPassword } from "@/server/auth/password";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { issueOrganizationEmailCode } from "@/server/host-trust/organization-email-service";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

type SentMail = { to: string; subject: string; text: string };

const mocks = vi.hoisted(() => ({
  database: null as unknown,
  session: null as Session | null,
  requestLanguage: "id" as "id" | "en",
  scheduled: [] as Array<() => unknown>,
  sendMail: vi.fn(),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      authSecret: "test-account-email-language-secret",
      authUrl: "https://lombakita.test",
    },
  };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (mocks.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (task: () => unknown) => mocks.scheduled.push(task) };
});

vi.mock("next-auth", () => ({ getServerSession: async () => mocks.session }));
vi.mock("@/server/auth/auth.config", () => ({ authOptions: {} }));

vi.mock("@/server/language/request-language", () => ({
  readRequestLanguage: async () => mocks.requestLanguage,
}));

vi.mock("@/server/email/delivery", () => ({
  resolveEmailDelivery: () => ({ apiKey: "key", from: "noreply@lombakita.test" }),
}));

vi.mock("@/server/email/smtp-transport", () => ({
  buildResendSmtpTransport: () => ({ sendMail: mocks.sendMail }),
}));

vi.mock("@/server/redis/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/redis/rate-limit")>()),
  checkFixedWindowLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  checkFixedWindowLimitFailClosed: async () => ({ decision: "allowed" as const }),
  checkFailedAttemptLimitFailClosed: async () => ({ limited: false, retryAfterSeconds: 0 }),
  recordFailedAttemptFailClosed: async () => undefined,
  clearFailedAttempts: async () => undefined,
}));

beforeEach(() => {
  mocks.session = null;
  mocks.requestLanguage = "id";
  mocks.scheduled.length = 0;
  mocks.sendMail.mockReset();
  mocks.sendMail.mockResolvedValue({ messageId: "email_1" });
});

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("No test database");
  try {
    await db.transaction(async (tx) => {
      mocks.database = tx;
      try {
        await body(tx as unknown as Database);
      } finally {
        mocks.database = null;
      }
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const PASSWORD = "fresh-pass-3";
const NEW_PASSWORD = "newer-pass-4";
const FORGOT_URL = "https://lombakita.test/auth/forgot-password";
const LOGIN_URL = "https://lombakita.test/auth/login";
const RESET_URL_PATTERN = /https:\/\/lombakita\.test\/auth\/reset-password\?token=([a-f0-9]{64})/;

const LANGUAGES: AppLanguage[] = ["en", "id"];

const newAddress = () => `account-email-language-${randomUUID()}@example.test`;

const createAccount = async (
  tx: Database,
  options: { language: AppLanguage; name: string | null; withPassword: boolean },
) => {
  const email = newAddress();
  const now = new Date();
  const [account] = await tx
    .insert(schema.users)
    .values({
      email,
      username: `lang-${randomUUID()}`,
      name: options.name,
      language: options.language,
      role: "candidate",
      candidateVerifiedAt: now,
      emailVerified: now,
    })
    .returning({ id: schema.users.id });

  if (options.withPassword) {
    await tx
      .insert(schema.userPasswordCredentials)
      .values({ userId: account!.id, passwordHash: await hashPassword(PASSWORD) });
  }

  return { id: account!.id, email };
};

const jsonRequest = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://lombakita.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const sendScheduledEmails = async () => {
  for (const task of mocks.scheduled.splice(0)) await task();
};

const takeSentMail = (): SentMail => {
  expect(mocks.sendMail).toHaveBeenCalledOnce();
  const { to, subject, text } = mocks.sendMail.mock.calls[0]![0] as SentMail;
  mocks.sendMail.mockClear();
  return { to, subject, text };
};

const askForReset = async (email: string): Promise<SentMail> => {
  await requestPost(jsonRequest("/api/v1/auth/password-reset/request", { email }));
  await sendScheduledEmails();
  return takeSentMail();
};

const resetTokenIn = (mail: SentMail): string => {
  const [, token] = mail.text.match(RESET_URL_PATTERN) ?? [];
  if (!token) throw new Error("The email holds no reset link");
  return token;
};

const confirmReset = async (token: string): Promise<SentMail> => {
  await confirmPost(
    jsonRequest("/api/v1/auth/password-reset/confirm", { token, password: NEW_PASSWORD }),
  );
  await sendScheduledEmails();
  return takeSentMail();
};

const changeSignedIn = async (userId: string): Promise<SentMail> => {
  mocks.session = {
    user: { id: userId, role: "candidate", verifiedRoles: ["candidate"], suspendedAt: null },
  } as unknown as Session;
  await changePost(
    jsonRequest(
      "/api/v1/auth/password/change",
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      { [SESSION_USER_HEADER]: userId },
    ) as never,
  );
  await sendScheduledEmails();
  return takeSentMail();
};

const signUp = async (email: string): Promise<void> => {
  await registerPost(
    jsonRequest("/api/v1/auth/register", {
      name: "Rina Pratama",
      email,
      password: PASSWORD,
      fullName: "Rina Pratama",
      phoneNumber: "0812345678",
      occupation: "college_student",
      dateOfBirth: "2000-01-15",
    }),
  );
};

const PASSWORD_WORDS = {
  en: {
    resetSubject: "Reset your Lombakita password",
    requestLine: "We received a request to reset the password of your Lombakita account.",
    linkLead: "Click the following link to create a new password:",
    validityLine:
      "This link is valid for 30 minutes and can be used only once. If you did not request this, ignore this email. Your password has not changed.",
    googleSubject: "Your Lombakita account signs in with Google",
    googleExplanation:
      "We received a password reset request for this Lombakita account, but this account signs in with Google and has no password.",
    googleSignInLine: "To sign in, open the sign-in page, then choose “Continue with Google”:",
    notRequestedLine: "If you did not request this, ignore this email.",
    changedSubject: "Your Lombakita password was changed",
    changedLine:
      "The password of your Lombakita account was just changed. All signed-in devices have been signed out.",
    notYouLine: `If this was not you, reset your password now at ${FORGOT_URL} or contact ${COMPANY.supportEmail}.`,
    namedGreeting: "Hi Siti Aminah,",
    unnamedGreeting: "Hi Lombakita user,",
  },
  id: {
    resetSubject: "Atur ulang password Lombakita",
    requestLine: "Kami menerima permintaan untuk mengatur ulang password akun Lombakita Anda.",
    linkLead: "Klik tautan berikut untuk membuat password baru:",
    validityLine:
      "Tautan ini berlaku selama 30 menit dan hanya bisa dipakai satu kali. Jika Anda tidak memintanya, abaikan email ini. Password Anda tidak berubah.",
    googleSubject: "Akun Lombakita Anda masuk dengan Google",
    googleExplanation:
      "Kami menerima permintaan atur ulang password untuk akun Lombakita ini, tetapi akun ini masuk dengan Google dan tidak memiliki password.",
    googleSignInLine: "Untuk masuk, buka halaman masuk lalu pilih 'Lanjut dengan Google':",
    notRequestedLine: "Jika Anda tidak memintanya, abaikan email ini.",
    changedSubject: "Password Lombakita Anda berubah",
    changedLine:
      "Password akun Lombakita Anda baru saja diubah. Semua perangkat yang sedang masuk telah dikeluarkan.",
    notYouLine: `Jika ini bukan Anda, atur ulang password sekarang lewat ${FORGOT_URL} atau hubungi ${COMPANY.supportEmail}.`,
    namedGreeting: "Halo Siti Aminah,",
    unnamedGreeting: "Halo Pengguna Lombakita,",
  },
};

const resetMailOf = (to: string, language: AppLanguage, greeting: string, token: string) => {
  const words = PASSWORD_WORDS[language];
  return {
    to,
    subject: words.resetSubject,
    text: [
      greeting,
      "",
      words.requestLine,
      words.linkLead,
      `https://lombakita.test/auth/reset-password?token=${token}`,
      "",
      words.validityLine,
    ].join("\n"),
  };
};

const changedMailOf = (to: string, language: AppLanguage, greeting: string) => {
  const words = PASSWORD_WORDS[language];
  return {
    to,
    subject: words.changedSubject,
    text: [greeting, "", words.changedLine, words.notYouLine].join("\n"),
  };
};

const greetedAccounts = LANGUAGES.flatMap((language) => [
  {
    account: "with a name",
    language,
    name: "Siti Aminah",
    greeting: PASSWORD_WORDS[language].namedGreeting,
  },
  {
    account: "without a name",
    language,
    name: null,
    greeting: PASSWORD_WORDS[language].unnamedGreeting,
  },
]);

describe.skipIf(skipWithoutDatabase)("the emails about a password", () => {
  it.each(greetedAccounts)(
    "words a reset and the change it makes in $language for an account $account",
    async ({ language, name, greeting }) => {
      await inRollback(async (tx) => {
        const account = await createAccount(tx, { language, name, withPassword: true });

        const resetMail = await askForReset(account.email);
        const token = resetTokenIn(resetMail);
        const changedMail = await confirmReset(token);

        expect(resetMail).toEqual(resetMailOf(account.email, language, greeting, token));
        expect(changedMail).toEqual(changedMailOf(account.email, language, greeting));
      });
    },
  );

  it.each(greetedAccounts)(
    "words a change by the signed-in person in $language for an account $account",
    async ({ language, name, greeting }) => {
      await inRollback(async (tx) => {
        const account = await createAccount(tx, { language, name, withPassword: true });

        const changedMail = await changeSignedIn(account.id);

        expect(changedMail).toEqual(changedMailOf(account.email, language, greeting));
      });
    },
  );

  it.each(greetedAccounts)(
    "words the notice for a Google account in $language for an account $account",
    async ({ language, name, greeting }) => {
      await inRollback(async (tx) => {
        const account = await createAccount(tx, { language, name, withPassword: false });
        const words = PASSWORD_WORDS[language];

        const notice = await askForReset(account.email);

        expect(notice).toEqual({
          to: account.email,
          subject: words.googleSubject,
          text: [
            greeting,
            "",
            words.googleExplanation,
            words.googleSignInLine,
            LOGIN_URL,
            "",
            words.notRequestedLine,
          ].join("\n"),
        });
      });
    },
  );
});

const CODE_WORDS = {
  en: {
    greeting: "Hi,",
    notRequestedLine: "If you did not request this code, ignore this email.",
    signUp: {
      subject: "Lombakita account verification code",
      codeLead: "Your Lombakita account verification code:",
      validityLine:
        "This code is valid for 10 minutes. Enter this code on the page where you are signing up or signing in.",
      secrecyLine:
        "Do not give this code to anyone, including someone who claims to be from Lombakita or your institution.",
    },
    organization: {
      subject: "Lombakita organization email confirmation code",
      codeLead: "Your organization email confirmation code on Lombakita:",
      validityLine: "This code is valid for 10 minutes.",
      secrecyLine:
        "Do not give this code to anyone, including someone who claims to be from Lombakita.",
    },
  },
  id: {
    greeting: "Halo,",
    notRequestedLine: "Jika Anda tidak meminta kode ini, abaikan email ini.",
    signUp: {
      subject: "Kode verifikasi akun Lombakita",
      codeLead: "Kode verifikasi akun Lombakita Anda:",
      validityLine:
        "Kode ini berlaku 10 menit. Masukkan kode ini di halaman tempat Anda mendaftar atau masuk.",
      secrecyLine:
        "Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari Lombakita atau institusi Anda.",
    },
    organization: {
      subject: "Kode konfirmasi email organisasi Lombakita",
      codeLead: "Kode konfirmasi email organisasi Anda di Lombakita:",
      validityLine: "Kode ini berlaku 10 menit.",
      secrecyLine:
        "Jangan berikan kode ini kepada siapa pun, termasuk yang mengaku dari Lombakita.",
    },
  },
};

// The code differs on every run, so it is read from the email and checked for its shape alone.
const expectCodeMail = (
  mail: SentMail,
  to: string,
  language: AppLanguage,
  kind: "signUp" | "organization",
) => {
  const shared = CODE_WORDS[language];
  const words = shared[kind];
  const code = mail.text.split("\n")[3];
  expect(code).toMatch(/^[0-9]{6}$/);
  expect(mail).toEqual({
    to,
    subject: words.subject,
    text: [
      shared.greeting,
      "",
      words.codeLead,
      code,
      "",
      words.validityLine,
      "",
      words.secrecyLine,
      "",
      shared.notRequestedLine,
    ].join("\n"),
  });
};

const otherLanguageThan = (language: AppLanguage): AppLanguage => (language === "en" ? "id" : "en");

describe.skipIf(skipWithoutDatabase)("the emails that carry a code", () => {
  it.each(LANGUAGES)("words the first sign-up code of a page in %s", async (language) => {
    await inRollback(async () => {
      const email = newAddress();
      mocks.requestLanguage = language;

      await signUp(email);

      expectCodeMail(takeSentMail(), email, language, "signUp");
    });
  });

  it.each(LANGUAGES)(
    "words a code that is sent again in the language saved on the account, %s",
    async (language) => {
      await inRollback(async (tx) => {
        const email = newAddress();
        mocks.requestLanguage = otherLanguageThan(language);
        await signUp(email);
        takeSentMail();
        await tx.update(schema.users).set({ language }).where(eq(schema.users.email, email));

        await resendPost(jsonRequest("/api/v1/auth/register/resend", { email }));

        expectCodeMail(takeSentMail(), email, language, "signUp");
      });
    },
  );

  it.each(LANGUAGES)("words the code of an organization email in %s", async (language) => {
    await inRollback(async (tx) => {
      const account = await createAccount(tx, {
        language,
        name: "Siti Aminah",
        withPassword: true,
      });
      const organizationEmail = `siti-${randomUUID()}@kampus-uji.ac.id`;

      await issueOrganizationEmailCode(account.id, organizationEmail, tx);

      expectCodeMail(takeSentMail(), organizationEmail, language, "organization");
    });
  });
});
