// @vitest-environment node
//
// The script opens its own connection, so what it reads has to be committed. Every planted row
// carries the marker and is removed again in the `finally` below.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { describe, expect, it } from "vitest";
import { DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON } from "@/server/accounts/deidentified-identity";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { parseDatabaseHost } from "../lib/local-database-host";

const MARKER = "suffixfx";

const openConnection = () => {
  const sql = postgres(TEST_DATABASE_URL!, { max: 1 });
  return { sql, db: drizzle(sql, { schema }) };
};

type Connection = ReturnType<typeof openConnection>;

type PlantedOwner = {
  emailDomain: string | null;
  membershipStatus?: "active" | "revoked";
  membershipRole?: "institution_owner" | "institution_staff";
  anotherAccountSignsInWithAddress?: boolean;
};

type PlantedMark = {
  label: string;
  storedDomain: string | null;
  websiteUrl: string | null;
  owners: PlantedOwner[];
  tickPath?: "domain" | "documents";
  suspensionReason?: string;
};

let userCount = 0;

const nextMarkedName = (): string => `${MARKER}_${Date.now()}_${userCount++}`;

const plantUser = async (
  connection: Connection,
  username: string,
  email: string,
): Promise<string> => {
  const [user] = await connection.db
    .insert(schema.users)
    .values({ email, username, candidateVerifiedAt: new Date() })
    .returning({ id: schema.users.id });
  return user!.id;
};

const plantMember = async (
  connection: Connection,
  institutionId: string,
  member: PlantedOwner,
): Promise<void> => {
  const id = nextMarkedName();
  const userId = await plantUser(connection, id, `${id}@example.test`);
  await connection.db.insert(schema.institutionMemberships).values({
    institutionId,
    userId,
    membershipRole: member.membershipRole ?? "institution_owner",
    status: member.membershipStatus ?? "active",
  });
  if (member.emailDomain === null) return;
  const organizationEmail = `${id}@${member.emailDomain}`;
  await connection.db.insert(schema.hostOrganizationEmails).values({
    userId,
    email: organizationEmail,
    domain: member.emailDomain,
    confirmedAt: new Date(),
  });
  if (member.anotherAccountSignsInWithAddress) {
    await plantUser(connection, nextMarkedName(), organizationEmail);
  }
};

const plantMark = async (connection: Connection, mark: PlantedMark): Promise<string> => {
  const [institution] = await connection.db
    .insert(schema.institutions)
    .values({
      slug: `${MARKER}-${mark.label}-${Date.now()}`,
      institutionType: "company",
      displayName: `Mark ${MARKER}`,
      verificationStatus: "verified",
      tickPath: mark.tickPath ?? "domain",
      tickDomain: mark.tickPath === "documents" ? null : mark.storedDomain,
      websiteUrl: mark.websiteUrl,
      suspendedAt: mark.suspensionReason === undefined ? null : new Date(),
      suspensionReason: mark.suspensionReason ?? null,
    })
    .returning({ id: schema.institutions.id });
  for (const owner of mark.owners) {
    await plantMember(connection, institution!.id, owner);
  }
  return institution!.id;
};

const purgeMarkedRows = async (connection: Connection): Promise<void> => {
  await connection.sql`delete from institutions where slug like ${`${MARKER}-%`}`;
  await connection.sql`delete from users where username like ${`${MARKER}_%`}`;
};

const countMarkedRows = async (connection: Connection): Promise<number> => {
  const [row] = await connection.sql<{ count: number }[]>`
    select (
      (select count(*) from institutions where slug like ${`${MARKER}-%`}) +
      (select count(*) from users where username like ${`${MARKER}_%`})
    )::int as count`;
  return row!.count;
};

// Through the package.json entry, which is how the developer runs it.
const readPrintedLines = async (): Promise<string[]> => {
  const { stdout } = await promisify(execFile)(
    "npm",
    ["run", "--silent", "list:mismatched-domain-marks"],
    { env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL } },
  );
  return stdout.trim().split("\n");
};

const lineOf = (lines: readonly string[], institutionId: string): string | undefined =>
  lines.find((line) => line.startsWith(`institution_id=${institutionId} `));

const expectedLine = (
  institutionId: string,
  storedDomain: string,
  websiteHost: string,
  ownerEmailDomains: string,
  reason: string,
): string =>
  [
    `institution_id=${institutionId}`,
    `stored_domain=${storedDomain}`,
    `website_host=${websiteHost}`,
    `owner_email_domains=${ownerEmailDomains}`,
    `reason=${reason}`,
  ].join("  ");

const withPlantedMarks = async (body: (connection: Connection) => Promise<void>): Promise<void> => {
  const connection = openConnection();
  const purgeOnSignal = () => {
    void purgeMarkedRows(connection).catch(() => undefined);
  };
  process.on("SIGINT", purgeOnSignal);
  process.on("SIGTERM", purgeOnSignal);

  try {
    await purgeMarkedRows(connection);
    await body(connection);
  } finally {
    try {
      await purgeMarkedRows(connection);
      expect(await countMarkedRows(connection), "planted rows were left behind").toBe(0);
    } finally {
      process.off("SIGINT", purgeOnSignal);
      process.off("SIGTERM", purgeOnSignal);
      await connection.sql.end();
    }
  }
};

const ACME = "acme-suffixfx.example";
const OTHER = "other-suffixfx.example";

describe.skipIf(skipWithoutDatabase)("the list of marks the present rule would not give", () => {
  it("prints each mismatched mark with its three domains and one reason", async () => {
    await withPlantedMarks(async (connection) => {
      const sharedSuffix = await plantMark(connection, {
        label: "shared",
        storedDomain: "eu.org",
        websiteUrl: "https://suffixfx.eu.org/about?owner=rina",
        owners: [{ emailDomain: "suffixfx.eu.org" }],
      });
      const freeProvider = await plantMark(connection, {
        label: "free",
        storedDomain: "gmail.com",
        websiteUrl: "https://gmail.com",
        owners: [{ emailDomain: "gmail.com" }],
      });
      const websiteDiffers = await plantMark(connection, {
        label: "website",
        storedDomain: ACME,
        websiteUrl: `https://www.${OTHER}`,
        owners: [{ emailDomain: ACME }],
      });
      const noWebsite = await plantMark(connection, {
        label: "nowebsite",
        storedDomain: ACME,
        websiteUrl: null,
        owners: [{ emailDomain: ACME }],
      });
      const ownerEmailDiffers = await plantMark(connection, {
        label: "owner",
        storedDomain: ACME,
        websiteUrl: `https://${ACME}`,
        owners: [{ emailDomain: OTHER }, { emailDomain: ACME, membershipStatus: "revoked" }],
      });
      const noOwnerEmail = await plantMark(connection, {
        label: "noemail",
        storedDomain: ACME,
        websiteUrl: `https://${ACME}`,
        owners: [{ emailDomain: null }],
      });
      const noStoredDomain = await plantMark(connection, {
        label: "nostored",
        storedDomain: null,
        websiteUrl: `https://${ACME}`,
        owners: [{ emailDomain: ACME }],
      });

      const lines = await readPrintedLines();

      expect(lines[0]).toBe(`Database host: ${parseDatabaseHost(TEST_DATABASE_URL!)}`);
      expect(lineOf(lines, sharedSuffix)).toBe(
        expectedLine(sharedSuffix, "eu.org", "suffixfx.eu.org", "suffixfx.eu.org", "shared suffix"),
      );
      expect(lineOf(lines, freeProvider)).toBe(
        expectedLine(freeProvider, "gmail.com", "gmail.com", "gmail.com", "free provider"),
      );
      expect(lineOf(lines, websiteDiffers)).toBe(
        expectedLine(websiteDiffers, ACME, `www.${OTHER}`, ACME, "website differs"),
      );
      expect(lineOf(lines, noWebsite)).toBe(
        expectedLine(noWebsite, ACME, "none", ACME, "website differs"),
      );
      expect(lineOf(lines, ownerEmailDiffers)).toBe(
        expectedLine(ownerEmailDiffers, ACME, ACME, OTHER, "owner email differs"),
      );
      expect(lineOf(lines, noOwnerEmail)).toBe(
        expectedLine(noOwnerEmail, ACME, ACME, "none", "owner email differs"),
      );
      expect(lineOf(lines, noStoredDomain)).toBe(
        expectedLine(noStoredDomain, "none", ACME, ACME, "no stored domain"),
      );
      expect(lines.join("\n")).not.toContain(MARKER + "_");
      expect(lines.join("\n")).not.toContain("@");
      expect(lines.join("\n")).not.toContain("rina");
    });
  });

  it("does not count an owner's address that another account signs in with", async () => {
    await withPlantedMarks(async (connection) => {
      const signedInByAnother = await plantMark(connection, {
        label: "taken",
        storedDomain: ACME,
        websiteUrl: `https://${ACME}`,
        owners: [{ emailDomain: ACME, anotherAccountSignsInWithAddress: true }],
      });

      const lines = await readPrintedLines();

      expect(lineOf(lines, signedInByAnother)).toBe(
        expectedLine(signedInByAnother, ACME, ACME, "none", "owner email differs"),
      );
    });
  });

  it("does not count the address of a staff member who is not an owner", async () => {
    await withPlantedMarks(async (connection) => {
      const heldByStaff = await plantMark(connection, {
        label: "staff",
        storedDomain: ACME,
        websiteUrl: `https://${ACME}`,
        owners: [{ emailDomain: null }, { emailDomain: ACME, membershipRole: "institution_staff" }],
      });

      const lines = await readPrintedLines();

      expect(lineOf(lines, heldByStaff)).toBe(
        expectedLine(heldByStaff, ACME, ACME, "none", "owner email differs"),
      );
    });
  });

  it("leaves out the workspace of a deleted account", async () => {
    await withPlantedMarks(async (connection) => {
      const deletedShell = await plantMark(connection, {
        label: "deleted",
        storedDomain: null,
        websiteUrl: null,
        owners: [],
        suspensionReason: DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON,
      });

      const lines = await readPrintedLines();

      expect(lineOf(lines, deletedShell)).toBeUndefined();
    });
  });

  it("leaves out a mark the present rule gives and a tick from another path", async () => {
    await withPlantedMarks(async (connection) => {
      const sound = await plantMark(connection, {
        label: "sound",
        storedDomain: ACME,
        websiteUrl: `https://www.${ACME}`,
        owners: [{ emailDomain: OTHER }, { emailDomain: `mail.${ACME}` }],
      });
      const documents = await plantMark(connection, {
        label: "documents",
        storedDomain: null,
        websiteUrl: `https://${OTHER}`,
        owners: [{ emailDomain: ACME }],
        tickPath: "documents",
      });

      const lines = await readPrintedLines();

      expect(lineOf(lines, sound)).toBeUndefined();
      expect(lineOf(lines, documents)).toBeUndefined();
    });
  });
});

// Nothing listens on port 1.
const PLANTED_PASSWORD = "s3cret";
const CLOSED_PORT_DATABASE_URL = `postgres://role_x:${PLANTED_PASSWORD}@localhost:1/db`;

describe("the list of marks when its database cannot be read", () => {
  it("prints one sentence with the error code and no part of the connection string", async () => {
    const run = promisify(execFile)("npm", ["run", "--silent", "list:mismatched-domain-marks"], {
      env: { ...process.env, DATABASE_URL: CLOSED_PORT_DATABASE_URL },
    });

    await expect(run).rejects.toMatchObject({
      code: 1,
      stdout: "Database host: localhost\n",
      stderr: "The database could not be read (ECONNREFUSED)\n",
    });
  });
});
