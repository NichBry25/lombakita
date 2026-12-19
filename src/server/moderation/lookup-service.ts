import { and, eq, ne, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { startsWithPattern } from "@/server/db/like-pattern";
import { competitions, institutions, users } from "@/server/db/schema";
import type { InstitutionVerificationStatus } from "@/server/db/schema";
import type { AppRole } from "@/lib/access/roles";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/moderation/lookup-service");

export type UserLookupResult = {
  id: string;
  email: string;
  name: string | null;
  /** The account's current username. The de-identification action asks the operator to type it. */
  username: string;
  appRole: AppRole;
  /** `active`, `suspended` or `deactivated` — the tombstone state is read from here. */
  status: string;
  /** The tier the recruiter-elevation control compares against its target. */
  recruiterVerificationTier: string;
  candidateVerifiedAt: Date | null;
  recruiterVerifiedAt: Date | null;
  suspendedAt: Date | null;
  suspensionReason: string | null;
  createdAt: Date;
};

export type InstitutionLookupResult = {
  id: string;
  name: string;
  slug: string;
  verificationStatus: InstitutionVerificationStatus;
  verifiedAt: Date | null;
  suspendedAt: Date | null;
  suspensionReason: string | null;
  ownerEmail: string | null;
  ownerName: string | null;
  createdAt: Date;
};

export type CompetitionLookupResult = {
  id: string;
  title: string;
  slug: string;
  institutionSlug: string;
  institutionName: string;
};

// Support lookup by email (case-insensitive). Returns null when no account matches.
export const lookupUserByEmail = async (
  email: string,
  db: Database = getDb(),
): Promise<UserLookupResult | null> => {
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      username: users.username,
      appRole: users.role,
      status: users.status,
      recruiterVerificationTier: users.recruiterVerificationTier,
      candidateVerifiedAt: users.candidateVerifiedAt,
      recruiterVerifiedAt: users.recruiterVerifiedAt,
      suspendedAt: users.suspendedAt,
      suspensionReason: users.suspensionReason,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(sql`lower(${users.email}) = lower(${email})`)
    .limit(1);

  return row ?? null;
};

export type SuggestedUser = {
  email: string;
  name: string | null;
  username: string;
};

const SUGGESTION_MIN_LETTERS = 3;
// The longest an email address can be, so a longer text can match no account.
const SUGGESTION_MAX_LETTERS = 320;
const SUGGESTION_LIMIT = 10;

// Users whose email or username starts with the typed text, for the support search suggestions.
// De-identified accounts are left out, and a lookup by their full email still finds them.
export const suggestUsersByPrefix = async (
  text: string,
  db: Database = getDb(),
): Promise<SuggestedUser[]> => {
  const typed = text.trim();
  if (typed.length < SUGGESTION_MIN_LETTERS || typed.length > SUGGESTION_MAX_LETTERS) return [];

  const pattern = startsWithPattern(typed.toLowerCase());
  return db
    .select({ email: users.email, name: users.name, username: users.username })
    .from(users)
    .where(
      and(
        or(
          sql`lower(${users.email}) LIKE ${pattern}`,
          sql`lower(${users.username}) LIKE ${pattern}`,
        ),
        ne(users.status, "deactivated"),
      ),
    )
    .orderBy(users.email)
    .limit(SUGGESTION_LIMIT);
};

// Support lookup by institution slug. Owner identity resolved via the earliest active
// institution_owner membership (correlated subquery — guarantees one row).
export const lookupInstitutionBySlug = async (
  slug: string,
  db: Database = getDb(),
): Promise<InstitutionLookupResult | null> => {
  const [row] = await db
    .select({
      id: institutions.id,
      name: institutions.displayName,
      slug: institutions.slug,
      verificationStatus: institutions.verificationStatus,
      verifiedAt: institutions.verifiedAt,
      suspendedAt: institutions.suspendedAt,
      suspensionReason: institutions.suspensionReason,
      createdAt: institutions.createdAt,
      // NOTE: the correlation must reference the outer table as the literal text
      // `institutions.id`. Interpolating the Drizzle column (${institutions.id}) renders an
      // unqualified `"id"` inside the subquery, which Postgres cannot resolve to the outer row —
      // this mirrors the working correlated-subquery form in verification-service.ts.
      ownerEmail: sql<string | null>`(
        SELECT u.email FROM institution_memberships im
        INNER JOIN users u ON u.id = im.user_id
        WHERE im.institution_id = institutions.id
          AND im.membership_role = 'institution_owner'
          AND im.status = 'active'
        ORDER BY im.created_at ASC
        LIMIT 1
      )`,
      ownerName: sql<string | null>`(
        SELECT u.name FROM institution_memberships im
        INNER JOIN users u ON u.id = im.user_id
        WHERE im.institution_id = institutions.id
          AND im.membership_role = 'institution_owner'
          AND im.status = 'active'
        ORDER BY im.created_at ASC
        LIMIT 1
      )`,
    })
    .from(institutions)
    .where(eq(institutions.slug, slug))
    .limit(1);

  return row ?? null;
};

// Resolve an institution by slug OR display name (case-insensitive). Returns the first
// match when multiple institutions share a display name. Slug match takes natural precedence
// because the ORDER of the OR condition checks slug first in index-scan plans.
export const lookupInstitutionBySlugOrName = async (
  query: string,
  db: Database = getDb(),
): Promise<InstitutionLookupResult | null> => {
  const [row] = await db
    .select({
      id: institutions.id,
      name: institutions.displayName,
      slug: institutions.slug,
      verificationStatus: institutions.verificationStatus,
      verifiedAt: institutions.verifiedAt,
      suspendedAt: institutions.suspendedAt,
      suspensionReason: institutions.suspensionReason,
      createdAt: institutions.createdAt,
      ownerEmail: sql<string | null>`(
        SELECT u.email FROM institution_memberships im
        INNER JOIN users u ON u.id = im.user_id
        WHERE im.institution_id = institutions.id
          AND im.membership_role = 'institution_owner'
          AND im.status = 'active'
        ORDER BY im.created_at ASC
        LIMIT 1
      )`,
      ownerName: sql<string | null>`(
        SELECT u.name FROM institution_memberships im
        INNER JOIN users u ON u.id = im.user_id
        WHERE im.institution_id = institutions.id
          AND im.membership_role = 'institution_owner'
          AND im.status = 'active'
        ORDER BY im.created_at ASC
        LIMIT 1
      )`,
    })
    .from(institutions)
    .where(
      sql`lower(${institutions.slug}) = lower(${query}) OR lower(${institutions.displayName}) = lower(${query})`,
    )
    .limit(1);

  return row ?? null;
};

// Support lookup of one competition by its institution slug and its own slug. It filters no
// status, so the log of a closed or frozen competition stays reachable.
export const lookupCompetitionBySlugs = async (
  institutionSlug: string,
  competitionSlug: string,
  db: Database = getDb(),
): Promise<CompetitionLookupResult | null> => {
  const [row] = await db
    .select({
      id: competitions.id,
      title: competitions.title,
      slug: competitions.slug,
      institutionSlug: institutions.slug,
      institutionName: institutions.displayName,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(and(eq(institutions.slug, institutionSlug), eq(competitions.slug, competitionSlug)))
    .limit(1);

  return row ?? null;
};
