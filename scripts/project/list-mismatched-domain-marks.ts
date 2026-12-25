/**
 * Lists the verified institutions whose domain mark the present rule would not give, so staff can
 * judge each one and act by hand. It reads in a read-only transaction and prints the database host,
 * then one line for each such institution: its id, the stored domain, the website host, the Email
 * organisasi domains of its active owners and one reason. It prints no address and no account.
 *
 * An owner's address that another account signs in with does not count, and the workspace of a
 * deleted account is left out.
 *
 * "free provider" is a stored domain of a free mail provider, of a throwaway mail service or of a
 * name no mail reaches. "shared suffix" is a stored domain that is not an organization domain as it
 * stands: a public or private suffix such as eu.org, a name many organizations share under a suffix
 * such as ac or co, a name whose last label is a number, or a name under an organization domain.
 *
 * Run:  DATABASE_URL=<connection string> npm run list:mismatched-domain-marks
 *
 * DATABASE_URL is read from the shell only, so a run cannot read a local database by falling back
 * to .env.local.
 */

import postgres from "postgres";
import { DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON } from "@/server/accounts/deidentified-identity";
import { isNeverOrganizationEmailDomain } from "@/server/host-trust/email-domain";
import {
  tickOrganizationDomainOf,
  tickOrganizationDomainOfWebsite,
  websiteHostOf,
} from "@/server/institution-verification/tick-domain";
import { refuseUnreadableDatabase } from "../lib/database-read-failure";
import { readPostgresDatabaseHost } from "../lib/postgres-database-host";

type DomainMark = {
  institutionId: string;
  storedDomain: string | null;
  websiteUrl: string | null;
  ownerEmailDomains: string[];
};

type MismatchReason =
  | "no stored domain"
  | "free provider"
  | "shared suffix"
  | "website differs"
  | "owner email differs";

const readDomainMarks = async (transaction: postgres.TransactionSql): Promise<DomainMark[]> => {
  // The postgres-js types give TransactionSql no call signature, so it cannot be a template tag.
  const sql = transaction as unknown as postgres.Sql;
  return sql<DomainMark[]>`
    select
      i.id as "institutionId",
      i.tick_domain as "storedDomain",
      i.website_url as "websiteUrl",
      coalesce(
        array_agg(distinct e.domain order by e.domain) filter (where e.domain is not null),
        '{}'
      ) as "ownerEmailDomains"
    from institutions i
    left join institution_memberships m
      on m.institution_id = i.id
      and m.membership_role = 'institution_owner'
      and m.status = 'active'
    left join host_organization_emails e
      on e.user_id = m.user_id
      and not exists (
        select 1 from users u where u.id <> e.user_id and lower(u.email) = e.email
      )
    where i.verification_status = 'verified'
      and i.tick_path = 'domain'
      and i.suspension_reason is distinct from ${DEIDENTIFIED_INSTITUTION_SUSPENSION_REASON}
    group by i.id
    order by i.id`;
};

const mismatchReasonOf = (mark: DomainMark): MismatchReason | null => {
  const { storedDomain, websiteUrl, ownerEmailDomains } = mark;
  if (storedDomain === null) return "no stored domain";
  if (isNeverOrganizationEmailDomain(storedDomain)) return "free provider";
  if (tickOrganizationDomainOf(storedDomain) !== storedDomain) return "shared suffix";

  const websiteDomain = websiteUrl === null ? null : tickOrganizationDomainOfWebsite(websiteUrl);
  if (websiteDomain !== storedDomain) return "website differs";

  const anOwnerHoldsIt = ownerEmailDomains.some(
    (domain) => tickOrganizationDomainOf(domain) === storedDomain,
  );
  return anOwnerHoldsIt ? null : "owner email differs";
};

const describeMark = (mark: DomainMark, reason: MismatchReason): string => {
  const websiteHost = mark.websiteUrl === null ? null : websiteHostOf(mark.websiteUrl);
  const ownerEmailDomains = mark.ownerEmailDomains.join(",");
  return [
    `institution_id=${mark.institutionId}`,
    `stored_domain=${mark.storedDomain ?? "none"}`,
    `website_host=${websiteHost ?? "none"}`,
    `owner_email_domains=${ownerEmailDomains || "none"}`,
    `reason=${reason}`,
  ].join("  ");
};

const main = async (): Promise<void> => {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");

  const host = readPostgresDatabaseHost(databaseUrl);
  console.log(`Database host: ${host}`);

  const sql = postgres(databaseUrl, { max: 1, prepare: false });
  try {
    const marks = await sql.begin("read only", readDomainMarks).catch(refuseUnreadableDatabase);
    let listedCount = 0;
    for (const mark of marks) {
      const reason = mismatchReasonOf(mark);
      if (reason === null) continue;
      console.log(describeMark(mark, reason));
      listedCount += 1;
    }
    console.log(`Marks the present rule would not give: ${listedCount}`);
  } finally {
    await sql.end();
  }
};

// The message alone, because a connection error object can carry the connection string.
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
