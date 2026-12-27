// @vitest-environment node
//
// The language a new account holds after each of the two sign-ups and after its email code, against
// real rows in a rolled-back transaction. The verification email, the single-use carrier store and
// the guessing limiter are replaced.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  registerUserWithCredentials,
  verifyEmailCodeAndSetPassword,
} from "@/server/auth/credentials-auth";
import { authorizeOAuthFinalize } from "@/server/auth/oauth-account";
import { signGoogleIdentityCarrier } from "@/server/auth/oauth-identity-carrier";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return {
    ...actual,
    serverEnv: { ...actual.serverEnv, authSecret: "test-sign-up-language-secret" },
  };
});

const { sentCodes } = vi.hoisted(() => ({ sentCodes: [] as string[] }));

vi.mock("@/server/auth/email-verification", () => ({
  sendRegistrationVerificationEmail: async ({ code }: { code: string }) => {
    sentCodes.push(code);
  },
}));

vi.mock("@/server/redis/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/redis/rate-limit")>();
  return {
    ...actual,
    consumeSingleUseToken: async () => true,
    checkFixedWindowLimitFailClosed: async () => ({ decision: "allowed" as const }),
  };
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
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const PARTICIPANT_DETAILS = {
  fullName: "Rina Pratama",
  phoneNumber: "0812345678",
  occupation: "college_student",
  dateOfBirth: "2000-01-15",
};

const newAddress = () => `sign-up-language-${randomUUID()}@example.test`;

const passwordSignUpOf = (email: string) => ({
  ...PARTICIPANT_DETAILS,
  name: "Rina Pratama",
  signupRole: "candidate",
  email,
  password: "fresh-pass-3",
});

const googleFinishOf = (email: string, subject: string) => ({
  ...PARTICIPANT_DETAILS,
  carrier: signGoogleIdentityCarrier({
    provider: "google",
    providerAccountId: subject,
    email,
    emailVerified: true,
    name: "Rina Pratama",
    image: null,
  }),
});

const storedLanguagesOf = async (tx: Database, email: string) => {
  const accounts = await tx
    .select({ language: schema.users.language })
    .from(schema.users)
    .where(eq(schema.users.email, email));
  return accounts.map((account) => account.language);
};

describe.skipIf(skipWithoutDatabase)("the language of a new account", () => {
  it("is the one handed to the password sign-up", async () => {
    await inRollback(async (tx) => {
      const email = newAddress();

      await registerUserWithCredentials(passwordSignUpOf(email), tx, "en");

      await expect(storedLanguagesOf(tx, email)).resolves.toEqual(["en"]);
    });
  });

  it("is id after a password sign-up that hands in none", async () => {
    await inRollback(async (tx) => {
      const email = newAddress();

      await registerUserWithCredentials(passwordSignUpOf(email), tx);

      await expect(storedLanguagesOf(tx, email)).resolves.toEqual(["id"]);
    });
  });

  it("is the one handed to the Google finish", async () => {
    await inRollback(async (tx) => {
      const email = newAddress();

      await authorizeOAuthFinalize(googleFinishOf(email, `google-${randomUUID()}`), tx, "en");

      await expect(storedLanguagesOf(tx, email)).resolves.toEqual(["en"]);
    });
  });

  it("is id after a Google finish that hands in none, and a repeated finish keeps it", async () => {
    await inRollback(async (tx) => {
      const email = newAddress();
      const subject = `google-${randomUUID()}`;
      const first = await authorizeOAuthFinalize(googleFinishOf(email, subject), tx);
      await expect(storedLanguagesOf(tx, email)).resolves.toEqual(["id"]);

      const repeated = await authorizeOAuthFinalize(googleFinishOf(email, subject), tx, "en");

      expect(repeated.id).toBe(first.id);
      await expect(storedLanguagesOf(tx, email)).resolves.toEqual(["id"]);
    });
  });

  it.each([
    { madeWith: "id" as const, typedWith: "en" as const },
    { madeWith: "en" as const, typedWith: "id" as const },
  ])(
    "is $typedWith once the code of an account made with $madeWith is typed with it",
    async ({ madeWith, typedWith }) => {
      await inRollback(async (tx) => {
        const email = newAddress();
        await registerUserWithCredentials(passwordSignUpOf(email), tx, madeWith);
        await expect(storedLanguagesOf(tx, email)).resolves.toEqual([madeWith]);
        const code = sentCodes.at(-1);

        await verifyEmailCodeAndSetPassword({ ...passwordSignUpOf(email), code }, tx, typedWith);

        await expect(storedLanguagesOf(tx, email)).resolves.toEqual([typedWith]);
      });
    },
  );
});
