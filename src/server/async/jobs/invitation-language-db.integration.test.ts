// @vitest-environment node
//
// THE LANGUAGE OF AN INVITATION, measured on a real Postgres. Both invitation jobs run as the worker
// runs them, the send functions word the email, and only the provider and the delivery gate are
// replaced. Every case runs inside a transaction that is always rolled back, and the transaction
// stands in for the database the jobs read.

import { randomUUID } from "node:crypto";
import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import {
  seedPerson,
  seedTeam,
  seedTeamCompetition,
  type SeededPerson,
} from "@/server/testing/team-seed";
import {
  processInstitutionInvitationDispatchJob,
  type InstitutionInvitationDispatchJob,
} from "./institution-invitation-dispatch";
import {
  processTeamInvitationDispatchJob,
  type TeamInvitationDispatchJob,
} from "./team-invitation-dispatch";

const mocks = vi.hoisted(() => ({
  database: null as unknown,
  sendEmail: vi.fn(),
}));

vi.mock("@/config/env.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/env.server")>();
  return { ...actual, serverEnv: { ...actual.serverEnv, authUrl: "https://lombakita.test" } };
});

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return {
    ...actual,
    getDb: () => (mocks.database ?? actual.getDb()) as ReturnType<typeof actual.getDb>,
  };
});

vi.mock("@/server/email/delivery", () => ({
  resolveEmailDelivery: () => ({ apiKey: "key", from: "noreply@lombakita.test" }),
}));

vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(function () {
    return { emails: { send: mocks.sendEmail } };
  }),
}));

beforeEach(() => {
  mocks.sendEmail.mockReset();
  mocks.sendEmail.mockResolvedValue({ data: { id: "email_1" }, error: null });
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

const MARKER = "invitelang";
const EXPIRES_AT = new Date("2027-06-30T10:00:00.000Z");
const RAW_TOKEN = "rawtok-language";
const INBOX_URL = "https://lombakita.test/inbox";
const CLAIM_URL = `https://lombakita.test/auth/login?invite=${RAW_TOKEN}`;

// Null is an address that has no account.
type Recipient = AppLanguage | null;

const jobOf = <Job>(invitationId: string): Job =>
  ({ id: "job-invitation-language", data: { invitationId, rawToken: RAW_TOKEN } }) as Job;

const seedInvitee = async (tx: Database, language: Recipient): Promise<SeededPerson | null> => {
  if (language === null) return null;
  const invitee = await seedPerson(tx, MARKER);
  await tx.update(schema.users).set({ language }).where(eq(schema.users.id, invitee.id));
  return invitee;
};

const invitationColumnsFor = (invitee: SeededPerson | null) => ({
  invitedEmail: invitee?.email ?? `${MARKER}-${randomUUID()}@example.test`,
  targetUserId: invitee?.id ?? null,
  status: invitee ? ("pending" as const) : ("pending_claim" as const),
  tokenHash: randomUUID(),
  expiresAt: EXPIRES_AT,
});

const sentEmail = () => {
  expect(mocks.sendEmail).toHaveBeenCalledOnce();
  const { to, subject, text } = mocks.sendEmail.mock.calls[0]![0] as {
    to: string;
    subject: string;
    text: string;
  };
  return { to, subject, text };
};

const institutionText = {
  id: (leadLine: string, url: string) =>
    [
      "Anda diundang untuk bergabung ke Kampus Uji sebagai Staf institusi di Lombakita.",
      "",
      leadLine,
      url,
      "",
      "Undangan ini berlaku hingga 30 Juni 2027.",
      "",
      "Jika Anda tidak merasa diundang, abaikan email ini.",
    ].join("\n"),
  en: (leadLine: string, url: string) =>
    [
      "You are invited to join Kampus Uji as an institution staff member on Lombakita.",
      "",
      leadLine,
      url,
      "",
      "This invitation is valid until 30 June 2027.",
      "",
      "If you did not expect this invitation, ignore this email.",
    ].join("\n"),
};

const institutionEnglish = {
  subject: "Invitation to join Kampus Uji on Lombakita",
  text: institutionText.en(
    "Open your inbox on Lombakita to accept or decline the invitation as an institution staff member.",
    INBOX_URL,
  ),
};
const institutionIndonesian = {
  subject: "Undangan bergabung ke Kampus Uji di Lombakita",
  text: institutionText.id(
    "Buka kotak masuk Anda di Lombakita untuk menerima atau menolak undangan sebagai Staf institusi.",
    INBOX_URL,
  ),
};
const institutionBoth = {
  subject:
    "Undangan bergabung ke Kampus Uji di Lombakita / Invitation to join Kampus Uji on Lombakita",
  text: `${institutionText.id(
    "Buat akun Lombakita dengan email ini untuk menerima undangan sebagai Staf institusi.",
    CLAIM_URL,
  )}\n\n----------\n\n${institutionText.en(
    "Create a Lombakita account with this email to accept the invitation as an institution staff member.",
    CLAIM_URL,
  )}`,
};

const teamText = {
  id: (leadLine: string, url: string) =>
    [
      "Budi Santoso mengundang Anda untuk bergabung dengan sebuah tim",
      "pada lomba Lomba Uji di Lombakita.",
      "",
      "tim: Tim Elang",
      "",
      leadLine,
      url,
      "",
      "Undangan ini berlaku hingga pendaftaran ditutup pada 30 Juni 2027 pukul 17.00 WIB.",
      "",
      "Jika Anda tidak merasa diundang, abaikan email ini.",
    ].join("\n"),
  en: (leadLine: string, url: string) =>
    [
      "Budi Santoso invites you to join a team",
      "for the competition Lomba Uji on Lombakita.",
      "",
      "Team: Tim Elang",
      "",
      leadLine,
      url,
      "",
      "This invitation is valid until registration closes on 30 June 2027 at 17:00 WIB.",
      "",
      "If you did not expect this invitation, ignore this email.",
    ].join("\n"),
};

const teamEnglish = {
  subject: "Team invitation: Tim Elang for Lomba Uji",
  text: teamText.en("Open your inbox on Lombakita to accept or decline the invitation.", INBOX_URL),
};
const teamIndonesian = {
  subject: "Undangan tim: Tim Elang untuk Lomba Uji",
  text: teamText.id(
    "Buka kotak masuk Anda di Lombakita untuk menerima atau menolak undangan.",
    INBOX_URL,
  ),
};
const teamBoth = {
  subject: "Undangan tim: Tim Elang untuk Lomba Uji / Team invitation: Tim Elang for Lomba Uji",
  text: `${teamText.id(
    "Buat akun Lombakita dengan email ini untuk menerima atau menolak undangan.",
    CLAIM_URL,
  )}\n\n----------\n\n${teamText.en(
    "Create a Lombakita account with this email to accept or decline the invitation.",
    CLAIM_URL,
  )}`,
};

describe.skipIf(skipWithoutDatabase)("the institution invitation job", () => {
  it.each([
    { recipient: "an account in English", language: "en" as const, sent: institutionEnglish },
    { recipient: "an account in Indonesian", language: "id" as const, sent: institutionIndonesian },
    { recipient: "an address without an account", language: null, sent: institutionBoth },
  ])("words the email to $recipient", async ({ language, sent }) => {
    await inRollback(async (tx) => {
      const { institutionId } = await seedTeamCompetition(tx, MARKER, {
        minTeamSize: 2,
        maxTeamSize: 3,
      });
      await tx
        .update(schema.institutions)
        .set({ displayName: "Kampus Uji" })
        .where(eq(schema.institutions.id, institutionId));
      const invitee = await seedInvitee(tx, language);
      const columns = invitationColumnsFor(invitee);
      const [invitation] = await tx
        .insert(schema.institutionInvitations)
        .values({ ...columns, institutionId, invitedRole: "institution_staff" })
        .returning({ id: schema.institutionInvitations.id });

      await processInstitutionInvitationDispatchJob(
        jobOf<InstitutionInvitationDispatchJob>(invitation!.id),
      );

      expect(sentEmail()).toEqual({ to: columns.invitedEmail, ...sent });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("the team invitation job", () => {
  it.each([
    { recipient: "an account in English", language: "en" as const, sent: teamEnglish },
    { recipient: "an account in Indonesian", language: "id" as const, sent: teamIndonesian },
    { recipient: "an address without an account", language: null, sent: teamBoth },
  ])("words the email to $recipient", async ({ language, sent }) => {
    await inRollback(async (tx) => {
      const competition = await seedTeamCompetition(tx, MARKER, {
        minTeamSize: 2,
        maxTeamSize: 3,
      });
      await tx
        .update(schema.competitions)
        .set({ title: "Lomba Uji" })
        .where(eq(schema.competitions.id, competition.competitionId));
      const captain = await seedPerson(tx, MARKER, { displayName: "Budi Santoso" });
      const teamId = await seedTeam(tx, competition, captain, []);
      await tx.update(schema.teams).set({ name: "Tim Elang" }).where(eq(schema.teams.id, teamId));
      const invitee = await seedInvitee(tx, language);
      const columns = invitationColumnsFor(invitee);
      const [invitation] = await tx
        .insert(schema.teamInvitations)
        .values({ ...columns, teamId, invitedByUserId: captain.id })
        .returning({ id: schema.teamInvitations.id });

      await processTeamInvitationDispatchJob(jobOf<TeamInvitationDispatchJob>(invitation!.id));

      expect(sentEmail()).toEqual({ to: columns.invitedEmail, ...sent });
    });
  });
});
