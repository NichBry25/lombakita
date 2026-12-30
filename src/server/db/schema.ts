import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { APP_ROLES, DEFAULT_APP_ROLE } from "@/lib/access/roles";
import { APP_LANGUAGES, DEFAULT_APP_LANGUAGE } from "@/lib/language/app-languages";
import {
  FEE_ACCRUAL_ENTRY_TYPES,
  MANUAL_PAYMENT_PROOF_STATUSES,
  PAYMENT_EVENT_ACTOR_TYPES,
  PAYMENT_EVENT_TYPES,
  PAYMENT_ORIGINS,
  PAYMENT_SUBJECT_TYPES,
} from "@/lib/finance/payment-model";
import {
  DEFAULT_PAYMENT_WINDOW_DAYS,
  MAX_PAYMENT_WINDOW_DAYS,
  MIN_PAYMENT_WINDOW_DAYS,
} from "@/lib/finance/payment-window";

export const appRoleEnum = pgEnum("app_role", APP_ROLES);
export const appLanguageEnum = pgEnum("app_language", APP_LANGUAGES);

export const appUserStatusEnum = pgEnum("app_user_status", ["active", "suspended", "deactivated"]);

// `platform_user_role` is the auxiliary user-platform-roles table enum.
// The `student` token is renamed to `candidate` in lockstep with appRoleEnum.
// `recruiter` is intentionally NOT added here yet — recruiter-side platform-role wiring is
// out of scope here; the current consumers only need parity with the primary role
// values that can also appear as elevated platform roles (platform_ops, finance_ops).
export const platformUserRoleEnum = pgEnum("platform_user_role", [
  "candidate",
  "platform_ops",
  "finance_ops",
]);

// Fixed set of social platforms a profile may link to (one link per platform per user).
export const profileSocialPlatformEnum = pgEnum("profile_social_platform", [
  "linkedin",
  "github",
  "instagram",
  "x",
  "website",
]);

export const institutionStatusEnum = pgEnum("institution_status", [
  "active",
  "inactive",
  "suspended",
]);

export const institutionVerificationStatusEnum = pgEnum("institution_verification_status", [
  "pending_verification",
  "under_review",
  "verified",
  "rejected",
]);

export const institutionTickPathEnum = pgEnum("institution_tick_path", [
  "domain",
  "instagram",
  "documents",
  "staff",
]);

export const institutionMembershipRoleEnum = pgEnum("institution_membership_role", [
  "institution_owner",
  "institution_staff",
  "institution_member",
]);

// Institution type taxonomy. Every institution declares one kind at creation, on the one create
// form, and no path changes it. Predicate convention: "is personal" is
// `institution_type = 'personal'`.
// `community` is intentionally absent (deferred post-Beta). The enum is forward-compatible with
// Phase 8 opportunity types — no jobs/internship wiring is added here.
export const institutionTypeEnum = pgEnum("institution_type", [
  "personal",
  "company",
  "foundation",
  "university",
  "campus_organization",
]);

export const institutionMembershipStatusEnum = pgEnum("institution_membership_status", [
  "invited",
  "active",
  "inactive",
  "revoked",
]);

export const institutionInvitationStatusEnum = pgEnum("institution_invitation_status", [
  "pending",
  "accepted",
  "declined",
  "expired",
  "cancelled",
  // Invited address has no account yet (target_user_id IS NULL). The invite is
  // inbox-invisible until the invited email registers and verifies, at which point claim-at-signup
  // attaches it to the new user and flips it to `pending`. `pending` always means
  // invited-with-account, awaiting accept.
  "pending_claim",
]);

// Recruiter verification tier.
// Per-account tier dimension that refines the recruiter role's capability surface. The tier only
// rises, except that the database allows elevated to minimal inside a transaction that set
// lombakita.trust_removal to its own transaction id (the staff trust removal).
//   unverified: schema default. Every sign-up starts here, and an account without the host step stays.
//   minimal:    written by the host step together with recruiter_verified_at. Satisfies the
//               opportunity-creation gate.
//   elevated:   a trusted host, by a confirmed Email organisasi or sign-in email on an organisation
//               domain, a staff approval of a host check, or the staff raise.
export const recruiterVerificationTierEnum = pgEnum("recruiter_verification_tier", [
  "unverified",
  "minimal",
  "elevated",
]);

export type RecruiterVerificationTier = (typeof recruiterVerificationTierEnum.enumValues)[number];

// "archived" is retained because Postgres cannot drop an enum value. No application path can
// produce it: a competition is either a draft or published, and how far along it is reads from
// its dates and its results rather than from a status flip. Read paths still tolerate the value.
export const competitionStatusEnum = pgEnum("competition_status", [
  "draft",
  "published",
  "archived",
]);

export const competitionModeEnum = pgEnum("competition_mode", ["individual", "team", "both"]);

// competition_topic enum: the one topic list a competition draws 1 to 5 entries from. "other" is
// the safety-valve value. Display labels and the picker order live in the single source of truth
// at @/lib/competitions/topics.
export const competitionTopicEnum = pgEnum("competition_topic", [
  "hackathon",
  "scientific_writing",
  "essay",
  "debate",
  "olympiad",
  "business",
  "engineering",
  "finance",
  "law",
  "design",
  "data_science",
  "programming",
  "marketing",
  "digital_art",
  "infographics",
  "poster",
  "performing_arts",
  "esports",
  "quiz",
  "product_management",
  "entrepreneurship",
  "research",
  "health",
  "photography",
  "film",
  "video",
  "presentation",
  "religious",
  "language_speech",
  "fine_arts",
  "creative_writing",
  "other",
]);

// Where a competition takes place. Display ONLY plus the list filter: online and offline both also
// match hybrid there. Nullable: legacy rows stay empty until edited, and publishing requires it.
export const competitionLocationEnum = pgEnum("competition_location", [
  "online",
  "offline",
  "hybrid",
]);

// Who a competition is meant for. A label ONLY: it never gates registration (DEC-0106). Display
// labels and the fixed display order live in @/lib/competitions/audiences.
export const competitionAudienceEnum = pgEnum("competition_audience", [
  "umum",
  "mahasiswa",
  "sma_smk",
  "smp",
  "sd",
  "tk",
]);

export type CompetitionLocation = (typeof competitionLocationEnum.enumValues)[number];
export type CompetitionAudience = (typeof competitionAudienceEnum.enumValues)[number];
export type CompetitionMode = (typeof competitionModeEnum.enumValues)[number];
export type CompetitionStatus = (typeof competitionStatusEnum.enumValues)[number];
export type CompetitionTopic = (typeof competitionTopicEnum.enumValues)[number];

// Candidate self-declared current occupation, captured at candidate onboarding. Purely
// descriptive — it does not gate access. Anyone of any age and any occupation may register as a
// candidate; this field records where they are in life for segmentation and display.
export const candidateOccupationEnum = pgEnum("candidate_occupation", [
  "school_student",
  "college_student",
  "new_graduate",
  "professional",
  "other",
]);

export type CandidateOccupation = (typeof candidateOccupationEnum.enumValues)[number];

export type AppUserStatus = (typeof appUserStatusEnum.enumValues)[number];
export type InstitutionInvitationStatus =
  (typeof institutionInvitationStatusEnum.enumValues)[number];
export type InstitutionMembershipRole = (typeof institutionMembershipRoleEnum.enumValues)[number];
export type InstitutionMembershipStatus =
  (typeof institutionMembershipStatusEnum.enumValues)[number];
export type InstitutionStatus = (typeof institutionStatusEnum.enumValues)[number];
export type InstitutionType = (typeof institutionTypeEnum.enumValues)[number];
export type InstitutionVerificationStatus =
  (typeof institutionVerificationStatusEnum.enumValues)[number];
export type PlatformUserRole = (typeof platformUserRoleEnum.enumValues)[number];

// Per-role verification persistence.
// `candidateVerifiedAt` and `recruiterVerifiedAt` independently record whether each user-level
// role mode has been verified for this account. Every account must hold at least one non-null
// timestamp — enforced by a DB-level CHECK constraint (`users_one_verified_role_chk`) so the
// invariant survives any code path that creates or modifies user rows. Tier refinement for the
// recruiter mode lives in `recruiterVerificationTier` below; these two columns carry only the
// per-mode verification timestamp.
//
// `username` added as the canonical public URL handle for the user
// profile shell. Auto-generated at account creation; editable at /profile/edit subject to
// uniqueness + reserved-word validation. Unique index enforced at DB level.
export const users = pgTable(
  "users",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    name: text("name"),
    email: text("email").notNull().unique(),
    emailVerified: timestamp("email_verified", { mode: "date", withTimezone: true }),
    image: text("image"),
    role: appRoleEnum("role").notNull().default(DEFAULT_APP_ROLE),
    status: appUserStatusEnum("status").notNull().default("active"),
    username: text("username").notNull(),
    candidateVerifiedAt: timestamp("candidate_verified_at", {
      mode: "date",
      withTimezone: true,
    }),
    recruiterVerifiedAt: timestamp("recruiter_verified_at", {
      mode: "date",
      withTimezone: true,
    }),
    // Recruiter tier dimension. Placed on `users` (not a
    // parallel table) so it sits adjacent to the per-role verification timestamps and shares
    // their lifecycle. Non-null with default `unverified`; the host step writes `minimal`
    // atomically alongside `recruiterVerifiedAt`. See `assertRecruiterTier` for the read path.
    recruiterVerificationTier: recruiterVerificationTierEnum("recruiter_verification_tier")
      .notNull()
      .default("unverified"),
    // Platform ops moderation. Suspension is an operational gate distinct from the
    // user-level `status` enum and from per-role verification. A non-null `suspendedAt` blocks the
    // account on its next authenticated request via the session-callback DB check (immediate
    // effect, not deferred to JWT rotation). `suspensionReason` records the ops actor's reason.
    suspendedAt: timestamp("suspended_at", { mode: "date", withTimezone: true }),
    suspensionReason: text("suspension_reason"),
    // MFA session-invalidation stamp. Lives on `users`, not on `mfa_factors`, so the
    // DEC-0112 live-session read stays ONE indexed-PK SELECT with one extra projected column rather
    // than gaining a join. A non-null bump (written on recovery-code redemption / reset) means any
    // JWT carrying an `mfaVerifiedAt` claim earlier than this instant is stale and must re-challenge
    // — the same "compare a stamp on the token against a stamp on the row" shape as suspension.
    mfaInvalidatedAt: timestamp("mfa_invalidated_at", { mode: "date", withTimezone: true }),
    // Session-revocation stamp, written when the password is reset or changed. A non-null value
    // means any token whose `signedInAtMs` claim is missing or earlier than this instant is a
    // revoked session. Projected by the same live-account SELECT as `mfaInvalidatedAt`.
    sessionsInvalidBefore: timestamp("sessions_invalid_before", {
      mode: "date",
      withTimezone: true,
    }),
    hostTrustRemovedAt: timestamp("host_trust_removed_at", { mode: "date", withTimezone: true }),
    // An account whose owner never chose holds the default, so the value does not say whether it
    // was chosen.
    language: appLanguageEnum("language").notNull().default(DEFAULT_APP_LANGUAGE),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("users_username_unique_idx").on(table.username),
    index("users_email_lower_prefix_idx").on(sql`lower(${table.email}) text_pattern_ops`),
    index("users_username_lower_prefix_idx").on(sql`lower(${table.username}) text_pattern_ops`),
    check(
      "users_one_verified_role_chk",
      sql`${table.candidateVerifiedAt} IS NOT NULL OR ${table.recruiterVerifiedAt} IS NOT NULL`,
    ),
    // Recruiter tier consistency invariant. Any row holding a non-null
    // recruiterVerifiedAt must also hold a tier above 'unverified'. Enforced at the DB so any
    // write path that forgets to set the tier (e.g. a future verification flow) is rejected at
    // INSERT/UPDATE time rather than silently producing an inconsistent row. The application
    // writes 'minimal' at the host step (role-verification.ts) in the same UPDATE that sets
    // recruiterVerifiedAt, and this CHECK is the safety net.
    check(
      "users_recruiter_tier_consistency_chk",
      sql`${table.recruiterVerifiedAt} IS NULL OR ${table.recruiterVerificationTier} <> 'unverified'`,
    ),
  ],
);

// Profile shell rebuild.
// `summary` column is kept as-is (closing the rename debt is deferred: see CURRENT_STATE.md
// known debt). The new user-profile API exposes it as `bio`. Old student-profile code continues
// to reference it as `summary` → `headline` without disruption.
// `phoneNumber` retained for backward compat with pre-rollback student-profile code.
// Remaining scalar fields are all "shared" — readable/writable by any account, no per-role
// scope gating. The former candidate-scoped (university, major, graduation_year) and
// recruiter-scoped (role_title, organization_name, website_url) columns were retired: their data
// now lives in the multi-row profile collection tables below (profile_educations,
// profile_experiences, profile_social_links), which are role-agnostic.
export const userProfiles = pgTable("user_profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name"),
  phoneNumber: text("phone_number"),
  // `avatar_url` is a legacy external-URL fallback (no longer editable). The uploaded avatar is
  // stored as an R2 object key in `avatar_r2_key`; the read path presigns a short-lived GET URL.
  avatarUrl: text("avatar_url"),
  avatarR2Key: text("avatar_r2_key"),
  // Wide header image behind the profile identity block, stored as an R2 object key and presigned
  // on read like the avatar. Cropped client-side to a fixed 4:1 frame before upload.
  bannerR2Key: text("banner_r2_key"),
  summary: text("summary"),
  location: text("location"),
  // Single resume per user (uploaded to R2). `resume_public` gates whether it appears on the
  // public profile; a resume is public by default and the owner can hide it.
  resumeR2Key: text("resume_r2_key"),
  resumeFileName: text("resume_file_name"),
  resumeSizeBytes: bigint("resume_size_bytes", { mode: "number" }),
  resumeMimeType: text("resume_mime_type"),
  resumeUploadedAt: timestamp("resume_uploaded_at", { mode: "date", withTimezone: true }),
  resumePublic: boolean("resume_public").notNull().default(true),
  createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
});

// Profile detail collections. Every row is scoped to one user (FK ON DELETE CASCADE) and is
// role-agnostic: any signed-in account may add entries regardless of candidate/recruiter
// verification. Verification badges still render on the profile, but they no longer gate which
// sections a user can fill. These tables replace the single scalar profile fields retired above.
export const profileExperiences = pgTable(
  "profile_experiences",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    organizationName: text("organization_name"),
    location: text("location"),
    // Month-granularity in practice (stored as first-of-month). Nullable: "dates optional" UX and
    // the legacy backfill (old recruiter fields carried no dates) both need a null-start entry.
    startDate: date("start_date", { mode: "date" }),
    endDate: date("end_date", { mode: "date" }),
    isCurrent: boolean("is_current").notNull().default(false),
    description: text("description"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("profile_experiences_user_id_idx").on(table.userId),
    // Redundant beside the primary key, and required so profile_skill_links can carry a composite foreign key on (id, user_id).
    uniqueIndex("profile_experiences_id_user_id_unique_idx").on(table.id, table.userId),
    check(
      "profile_experiences_date_order_chk",
      sql`${table.startDate} IS NULL OR ${table.endDate} IS NULL OR ${table.endDate} >= ${table.startDate}`,
    ),
    check(
      "profile_experiences_current_no_end_chk",
      sql`${table.isCurrent} = false OR ${table.endDate} IS NULL`,
    ),
  ],
);

export const profileEducations = pgTable(
  "profile_educations",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    school: text("school").notNull(),
    degree: text("degree"),
    fieldOfStudy: text("field_of_study"),
    startYear: integer("start_year"),
    endYear: integer("end_year"),
    description: text("description"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("profile_educations_user_id_idx").on(table.userId),
    check(
      "profile_educations_year_order_chk",
      sql`${table.startYear} IS NULL OR ${table.endYear} IS NULL OR ${table.endYear} >= ${table.startYear}`,
    ),
  ],
);

export const profileSkills = pgTable(
  "profile_skills",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Display order from 1 per account. Not unique, so saving a new order is a plain update; equal positions read by lower(name).
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("profile_skills_user_id_idx").on(table.userId),
    // Case-insensitive uniqueness per user: no duplicate skill regardless of casing.
    uniqueIndex("profile_skills_user_name_unique_idx").on(table.userId, sql`lower(${table.name})`),
    // Redundant beside the primary key, and required so profile_skill_links can carry a composite foreign key on (id, user_id).
    uniqueIndex("profile_skills_id_user_id_unique_idx").on(table.id, table.userId),
  ],
);

export const profileCertifications = pgTable(
  "profile_certifications",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    issuer: text("issuer"),
    issueDate: date("issue_date", { mode: "date" }),
    expiryDate: date("expiry_date", { mode: "date" }),
    credentialId: text("credential_id"),
    credentialUrl: text("credential_url"),
    // Optional uploaded certificate file, stored as an R2 object key (read path presigns a GET URL).
    fileR2Key: text("file_r2_key"),
    fileName: text("file_name"),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
    fileMimeType: text("file_mime_type"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("profile_certifications_user_id_idx").on(table.userId),
    // Redundant beside the primary key, and required so profile_skill_links can carry a composite foreign key on (id, user_id).
    uniqueIndex("profile_certifications_id_user_id_unique_idx").on(table.id, table.userId),
  ],
);

// A skill linked to one experience or one certification of the same account. user_id is on the row so the composite keys refuse a link across accounts.
export const profileSkillLinks = pgTable(
  "profile_skill_links",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    skillId: text("skill_id").notNull(),
    experienceId: text("experience_id"),
    certificationId: text("certification_id"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("profile_skill_links_user_id_idx").on(table.userId),
    index("profile_skill_links_experience_id_idx").on(table.experienceId),
    index("profile_skill_links_certification_id_idx").on(table.certificationId),
    uniqueIndex("profile_skill_links_skill_experience_unique_idx").on(
      table.skillId,
      table.experienceId,
    ),
    uniqueIndex("profile_skill_links_skill_certification_unique_idx").on(
      table.skillId,
      table.certificationId,
    ),
    check(
      "profile_skill_links_one_item_chk",
      sql`num_nonnulls(${table.experienceId}, ${table.certificationId}) = 1`,
    ),
    foreignKey({
      columns: [table.skillId, table.userId],
      foreignColumns: [profileSkills.id, profileSkills.userId],
      name: "profile_skill_links_skill_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.experienceId, table.userId],
      foreignColumns: [profileExperiences.id, profileExperiences.userId],
      name: "profile_skill_links_experience_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.certificationId, table.userId],
      foreignColumns: [profileCertifications.id, profileCertifications.userId],
      name: "profile_skill_links_certification_fk",
    }).onDelete("cascade"),
  ],
);

export const profileSocialLinks = pgTable(
  "profile_social_links",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    platform: profileSocialPlatformEnum("platform").notNull(),
    url: text("url").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("profile_social_links_user_id_idx").on(table.userId),
    // One link per platform per user (fixed platform set).
    uniqueIndex("profile_social_links_user_platform_unique_idx").on(table.userId, table.platform),
  ],
);

export const userPasswordCredentials = pgTable("user_password_credentials", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
});

export const userEmailVerificationTokens = pgTable(
  "user_email_verification_tokens",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("user_email_verification_tokens_token_hash_unique_idx").on(table.tokenHash),
  ],
);

export const userPasswordResetTokens = pgTable(
  "user_password_reset_tokens",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("user_password_reset_tokens_token_hash_unique_idx").on(table.tokenHash)],
);

export const userPlatformRoles = pgTable(
  "user_platform_roles",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: platformUserRoleEnum("role").notNull(),
    assignedAt: timestamp("assigned_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.userId, table.role],
    }),
  ],
);

export const institutions = pgTable(
  "institutions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    // Every institution of every kind stores its name here, and the name is edited in settings. It
    // never follows the owner's username.
    displayName: text("display_name").notNull(),
    slug: text("slug").notNull(),
    // Defaults to what every creation path writes (`NEW_INSTITUTION_DEFAULT_STATUS`). It was
    // `active`, a value no creation path ever produced, so a fixture that omitted the column got
    // a state production could not reach.
    status: institutionStatusEnum("status").notNull().default("inactive"),
    // Institution type. NOT NULL: every institution declares its kind at creation, on the one create
    // form, and no path changes it. See institution-type.ts for the kind predicates.
    institutionType: institutionTypeEnum("institution_type").notNull(),
    // Short free-text description of the institution, editable in institution settings for EVERY
    // type (personal included) and surfaced on the recruiter dashboard institution list. Nullable —
    // an institution that has not written one falls back to a placeholder. Distinct from the
    // public organizer `about` field below (which drives the competition-detail
    // "Penyelenggara" surface and is edited on the separate /settings/profile sub-page).
    description: text("description"),
    verificationStatus: institutionVerificationStatusEnum("verification_status")
      .notNull()
      .default("pending_verification"),
    verifiedAt: timestamp("verified_at", { mode: "date", withTimezone: true }),
    rejectedAt: timestamp("rejected_at", { mode: "date", withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    // Platform ops moderation. Suspension is a separate operational axis from
    // `verificationStatus`: a verified institution can be suspended, and reinstatement restores
    // operations without touching verification_status. `assertInstitutionNotSuspended` reads this
    // alongside `assertInstitutionVerified` on the competition create/publish paths.
    suspendedAt: timestamp("suspended_at", { mode: "date", withTimezone: true }),
    suspensionReason: text("suspension_reason"),
    // Public organizer profile (competition detail "Penyelenggara" surface). All nullable —
    // an organizer that has not enriched its profile falls back to the stored display name and
    // a placeholder mark. `logoR2Key` is a private R2 object key; the read path signs a fresh GET
    // URL at render time (never a stored public URL). These fields are descriptive only.
    logoR2Key: text("logo_r2_key"),
    // Wide header image on the public institution page, same 4:1 frame as the profile banner.
    // Every kind of institution writes both keys through the media upload, and every surface shows
    // only the keys stored here.
    bannerR2Key: text("banner_r2_key"),
    about: text("about"),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    websiteUrl: text("website_url"),
    // The one platform-run workspace that owns reposts nobody has claimed. It has no members and
    // no public page.
    isHouseWorkspace: boolean("is_house_workspace").notNull().default(false),
    tickPath: institutionTickPathEnum("tick_path"),
    tickDomain: text("tick_domain"),
    nameProofDueAt: timestamp("name_proof_due_at", { mode: "date", withTimezone: true }),
    nameProofRemindedAt: timestamp("name_proof_reminded_at", { mode: "date", withTimezone: true }),
    nameCheckedAt: timestamp("name_checked_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("institutions_slug_unique_idx").on(table.slug),
    uniqueIndex("institutions_house_workspace_unique_idx")
      .on(table.isHouseWorkspace)
      .where(sql`${table.isHouseWorkspace}`),
    check(
      "institutions_tick_path_verified_chk",
      sql`${table.tickPath} IS NULL OR ${table.verificationStatus} = 'verified'`,
    ),
    check(
      "institutions_tick_domain_path_chk",
      sql`${table.tickDomain} IS NULL OR ${table.tickPath} IS NOT DISTINCT FROM 'domain'`,
    ),
    check(
      "institutions_name_proof_path_chk",
      sql`(${table.nameProofDueAt} IS NULL AND ${table.nameCheckedAt} IS NULL) OR ${table.tickPath} IS NOT DISTINCT FROM 'domain'`,
    ),
    check(
      "institutions_name_proof_reminder_chk",
      sql`${table.nameProofRemindedAt} IS NULL OR ${table.nameProofDueAt} IS NOT NULL`,
    ),
    check(
      "institutions_name_check_or_proof_chk",
      sql`${table.nameCheckedAt} IS NULL OR ${table.nameProofDueAt} IS NULL`,
    ),
  ],
);

// Public organizer social links — mirrors profile_social_links but keyed to an institution.
// Reuses profile_social_platform (linkedin | github | instagram | x | website); one link per
// platform per institution. Descriptive only.
export const institutionSocialLinks = pgTable(
  "institution_social_links",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    platform: profileSocialPlatformEnum("platform").notNull(),
    url: text("url").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("institution_social_links_institution_id_idx").on(table.institutionId),
    uniqueIndex("institution_social_links_institution_platform_unique_idx").on(
      table.institutionId,
      table.platform,
    ),
  ],
);

export const institutionMemberships = pgTable(
  "institution_memberships",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    membershipRole: institutionMembershipRoleEnum("membership_role").notNull(),
    status: institutionMembershipStatusEnum("status").notNull().default("active"),
    invitedByUserId: text("invited_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    joinedAt: timestamp("joined_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("institution_membership_institution_user_unique_idx").on(
      table.institutionId,
      table.userId,
    ),
  ],
);

export const accounts = pgTable(
  "accounts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (table) => [
    primaryKey({
      columns: [table.provider, table.providerAccountId],
    }),
  ],
);

export const sessions = pgTable("sessions", {
  sessionToken: text("session_token").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date", withTimezone: true }).notNull(),
});

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date", withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.identifier, table.token],
    }),
  ],
);

// institution_memberships already has institution_membership_institution_user_unique_idx
// on (institution_id, user_id) — no additional constraint needed here.
export const institutionInvitations = pgTable(
  "institution_invitations",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    invitedEmail: text("invited_email").notNull(),
    invitedRole: institutionMembershipRoleEnum("invited_role").notNull(),
    tokenHash: text("token_hash").notNull(),
    status: institutionInvitationStatusEnum("status").notNull().default("pending"),
    invitedByUserId: text("invited_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // Recipient resolution for the in-app inbox. Backfilled (migration 0027) by
    // matching invited_email to an existing user; populated at invite time or claim-at-signup.
    // ON DELETE SET NULL: the invitation row outlives a deleted target user.
    // The inbox queries ONLY by target_user_id — invitations with a null value are invisible
    // until the claim flow attaches them. invited_email remains the token-based acceptance anchor.
    targetUserId: text("target_user_id").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("institution_invitations_token_hash_unique_idx").on(table.tokenHash),
    index("institution_invitations_institution_id_idx").on(table.institutionId),
    index("institution_invitations_status_idx").on(table.status),
    index("institution_invitations_target_user_id_idx").on(table.targetUserId),
  ],
);

export const institutionAuditLogs = pgTable(
  "institution_audit_logs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetMembershipId: text("target_membership_id").references(() => institutionMemberships.id, {
      onDelete: "set null",
    }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("institution_audit_logs_institution_id_idx").on(table.institutionId),
    index("institution_audit_logs_action_idx").on(table.action),
  ],
);

export const institutionVerificationAudit = pgTable(
  "institution_verification_audit",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    fromStatus: institutionVerificationStatusEnum("from_status").notNull(),
    toStatus: institutionVerificationStatusEnum("to_status").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("institution_verification_audit_institution_id_idx").on(table.institutionId),
    index("institution_verification_audit_created_at_idx").on(table.createdAt),
  ],
);

// Platform ops internal notes. A note targets exactly one of a user OR an institution
// (the DB CHECK enforces the XOR). Notes are support context only — never surfaced to the target.
// FKs to the target are ON DELETE CASCADE so notes do not outlive a hard-deleted target;
// `createdById` (the ops actor) has no cascade so the authoring identity is preserved.
export const platformOpsNotes = pgTable(
  "platform_ops_notes",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    targetUserId: text("target_user_id").references(() => users.id, { onDelete: "cascade" }),
    targetInstitutionId: text("target_institution_id").references(() => institutions.id, {
      onDelete: "cascade",
    }),
    note: text("note").notNull(),
    createdById: text("created_by_id")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("platform_ops_notes_target_user_id_idx").on(table.targetUserId),
    index("platform_ops_notes_target_institution_id_idx").on(table.targetInstitutionId),
    // Exactly one target: user XOR institution.
    check(
      "platform_ops_notes_single_target_chk",
      sql`(${table.targetUserId} IS NOT NULL AND ${table.targetInstitutionId} IS NULL) OR (${table.targetUserId} IS NULL AND ${table.targetInstitutionId} IS NOT NULL)`,
    ),
  ],
);

// Append-only platform ops moderation audit trail. Distinct from
// `institution_audit_logs` (institution-scoped, member-level events): this table records
// platform-level actor events (user/institution suspension, reinstatement) keyed on the acting
// platform_ops user. At least one of the two target columns is non-null (DB CHECK).
export const platformOpsAuditLogs = pgTable(
  "platform_ops_audit_logs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => users.id),
    // No ON DELETE behaviour (restrict): hard deletion of users/institutions is out of scope for
    // this step, and an append-only audit trail must keep its target reference valid — a SET NULL
    // would violate the target_present CHECK for a single-target row.
    targetUserId: text("target_user_id").references(() => users.id),
    targetInstitutionId: text("target_institution_id").references(() => institutions.id),
    eventType: text("event_type").notNull(),
    reason: text("reason"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("platform_ops_audit_logs_target_user_id_idx").on(table.targetUserId),
    index("platform_ops_audit_logs_target_institution_id_idx").on(table.targetInstitutionId),
    check(
      "platform_ops_audit_logs_target_present_chk",
      sql`${table.targetUserId} IS NOT NULL OR ${table.targetInstitutionId} IS NOT NULL`,
    ),
  ],
);

// Where a competition's listing came from. A hosted competition is written by its own organiser.
// A repost is written by staff or by a poster from a public announcement, and the channel never
// changes after the row exists.
export const competitionChannelEnum = pgEnum("competition_channel", [
  "hosted",
  "staff_repost",
  "manual_repost",
]);

export const repostSourcePlatformEnum = pgEnum("repost_source_platform", [
  "instagram",
  "tiktok",
  "x",
  "linkedin",
  "whatsapp",
  "facebook",
  "other",
]);

export const repostFeeStateEnum = pgEnum("repost_fee_state", ["free", "stated", "not_stated"]);

export const repostFeeBasisEnum = pgEnum("repost_fee_basis", ["per_person", "per_team"]);

export const repostTakedownKindEnum = pgEnum("repost_takedown_kind", [
  "organizer_request",
  "staff",
  "poster",
]);

export const repostTakedownScopeEnum = pgEnum("repost_takedown_scope", [
  "whole_listing",
  "own_contact_only",
]);

export const repostRequestStatusEnum = pgEnum("repost_request_status", [
  "open",
  "done",
  "dismissed",
]);

export const repostClaimMethodEnum = pgEnum("repost_claim_method", [
  "instagram_bio",
  "organization_email",
  "staff_check",
]);

export const repostClaimActionEnum = pgEnum("repost_claim_action", ["move", "take_down"]);

export const repostClaimStatusEnum = pgEnum("repost_claim_status", [
  "pending",
  "approved",
  "refused",
  "disputed",
  "overturned",
]);

// Which automated reader made a staff repost draft. NULL on every listing a person started.
export const repostOriginEnum = pgEnum("repost_origin", ["instagram_worker"]);

export const instagramSeenPostOutcomeEnum = pgEnum("instagram_seen_post_outcome", [
  "in_progress",
  "draft_created",
  "borderline_draft",
  "no_image_draft",
  "duplicate",
  "no_title",
  "closed",
  "school_only",
  "carousel",
  "video",
  "reading_failed",
  "watermark",
  "below_bar_draft",
  "not_lomba",
]);

export const instagramWorkerRunOutcomeEnum = pgEnum("instagram_worker_run_outcome", [
  "running",
  "completed",
  "failed",
  "token_refused",
  "key_refused",
  "config_missing",
]);
export const instagramWorkerAlertCauseEnum = pgEnum("instagram_worker_alert_cause", [
  "token_refused",
  "key_refused",
  "config_missing",
  "stale_run",
  "empty_runs",
  "readings_failed",
]);

export const savedListingReminderKindEnum = pgEnum("saved_listing_reminder_kind", [
  "three_days",
  "one_day",
]);

export const savedListingDeadlineKindEnum = pgEnum("saved_listing_deadline_kind", [
  "registration_close",
  "submission_deadline",
]);

export const registrantReminderKindEnum = pgEnum("registrant_reminder_kind", [
  "submission_three_days",
  "submission_one_day",
  "event_start_one_day",
]);

export const organizerActivityKindEnum = pgEnum("organizer_activity_kind", [
  "registration",
  "document",
  "submission",
]);

// Competition domain model.
// Slug uniqueness is institution-scoped — UNIQUE (institution_id, slug). Two institutions may
// reuse the same human-readable slug (e.g. "hackathon-2026") without collision.
// Deletion model: drafts soft-delete via deleted_at. Published records are not deletable through
// DELETE — a published competition must be unpublished back to draft first. A finished competition
// stays published so its public record, organizer contact details, and results remain reachable.
// Payment fields (fee_amount, fee_currency) are deferred to Phase 7 — schema-present but must
// be null/0 in MVP flows. CHECK (fee_amount >= 0) is added in the migration.
export const competitions = pgTable(
  "competitions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: competitionStatusEnum("status").notNull().default("draft"),
    // mode, min_team_size and max_team_size are retired on reposts (they live on the cabang,
    // competitions_repost_cabang_columns_retired_chk) and keep their meaning on hosted competitions.
    mode: competitionModeEnum("mode"),
    location: competitionLocationEnum("location"),
    minTeamSize: integer("min_team_size"),
    maxTeamSize: integer("max_team_size"),
    registrationStartAt: timestamp("registration_start_at", { mode: "date", withTimezone: true }),
    registrationEndAt: timestamp("registration_end_at", { mode: "date", withTimezone: true }),
    eventStartAt: timestamp("event_start_at", { mode: "date", withTimezone: true }),
    eventEndAt: timestamp("event_end_at", { mode: "date", withTimezone: true }),
    // The date the organizer commits to announcing results. Nullable while drafting and on legacy
    // rows, but required by publish validation so participants know when to expect an outcome.
    resultAnnouncementAt: timestamp("result_announcement_at", {
      mode: "date",
      withTimezone: true,
    }),
    // A repost's awarding ceremony, at the start of its WIB day. Optional, and never on a hosted
    // competition (competitions_awarding_repost_only_chk).
    awardingAt: timestamp("awarding_at", { mode: "date", withTimezone: true }),
    // Optional minimum-entry commitment. Zero means no minimum; a positive value enables the
    // insufficient-participation decision. One individual registration counts as one entry and one
    // submitted team counts as one entry, regardless of team size. The registration close is when
    // the entries are counted and when participant withdrawals end.
    minimumParticipantEntries: integer("minimum_participant_entries"),
    // Set only when an organizer explicitly commits to proceed despite an unmet minimum. When the
    // count meets the minimum at registration_end_at, confirmation is derived from the
    // stable count instead and this column remains null.
    participationConfirmedAt: timestamp("participation_confirmed_at", {
      mode: "date",
      withTimezone: true,
    }),
    // Competition cancellation is a terminal display axis, separate from publication status:
    // cancelled competitions deliberately remain status='published' so their public record stays
    // reachable. cancellation_reason stores the machine-readable reason token.
    cancelledAt: timestamp("cancelled_at", { mode: "date", withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    // Candidate-cancellation policy. allow_cancellation is the institution
    // opt-in toggle; cancellation_cutoff_days is the number of days before event_start_at after
    // which self-cancellation is closed. cutoff is only meaningful when allow_cancellation is true
    // (enforced by competitions_cancellation_policy_chk below).
    allowCancellation: boolean("allow_cancellation").notNull().default(false),
    cancellationCutoffDays: integer("cancellation_cutoff_days"),
    // INTEGER SMALLEST UNIT, paired with fee_currency. The convention lives in
    // @/lib/finance/money and nowhere else. IDR is exponent 0, so 50000 means Rp 50.000. This was
    // a `numeric(12,2)` read as a string and coerced with Number.parseFloat, which is exactly the
    // shape money.ts exists to forbid: a decimal column invites a float parse, and a float cannot
    // represent money. NULL and 0 both mean free (see isPaidCompetition).
    feeAmount: bigint("fee_amount", { mode: "number" }),
    feeCurrency: text("fee_currency"),
    // How many days a candidate has to send a bukti transfer before the payment lapses. The
    // resolved DEADLINE is snapshotted per payment (finance_payments.due_at) and is never
    // recomputed from this column, so shortening the window cannot move a deadline someone has
    // already been given. The lift of a staff freeze moves a running payment's deadline later by
    // the length of the freeze, and a void of a proof can move one later too. See
    // @/lib/finance/payment-window.
    paymentWindowDays: integer("payment_window_days")
      .notNull()
      .default(DEFAULT_PAYMENT_WINDOW_DAYS),
    // Descriptive, organizer-authored eligibility note. Display ONLY — never read to authorize any
    // action (open candidacy, DEC-0106). Registration remains open to every verified candidate.
    eligibilityNote: text("eligibility_note"),
    // Descriptive audience label, stored in the fixed display order without duplicates. Empty is
    // NULL and never an empty array. Never read to authorize anything (DEC-0106), and deliberately
    // absent from the registration-facing CompetitionRow. Retired on reposts: a repost's audience
    // lives on the cabang (competitions_repost_cabang_columns_retired_chk).
    audience: competitionAudienceEnum("audience").array(),
    isFeatured: boolean("is_featured").notNull().default(false),
    featuredOrder: integer("featured_order"),
    publishedAt: timestamp("published_at", { mode: "date", withTimezone: true }),
    deletedAt: timestamp("deleted_at", { mode: "date", withTimezone: true }),
    frozenAt: timestamp("frozen_at", { mode: "date", withTimezone: true }),
    frozenReason: text("frozen_reason"),
    frozenByUserId: text("frozen_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    dateCheckRequiredAt: timestamp("date_check_required_at", { mode: "date", withTimezone: true }),
    channel: competitionChannelEnum("channel").notNull().default("hosted"),
    // Repost columns. Every one is NULL on a hosted competition
    // (competitions_hosted_no_repost_columns_chk), except guidebook_url and location_city, which a
    // hosted competition also holds. A repost's poster is created_by_user_id.
    organizerDisplayName: text("organizer_display_name"),
    // The organiser's own website when the listing names one. The email claim proof is bound to
    // its domain.
    organizerWebsiteUrl: text("organizer_website_url"),
    // The website as a person typed it. An email claim passes without staff only while its host is
    // the host of organizer_website_url.
    organizerWebsiteTypedUrl: text("organizer_website_typed_url"),
    sourcePlatform: repostSourcePlatformEnum("source_platform"),
    sourcePlatformOther: text("source_platform_other"),
    // A group or channel name for WhatsApp, never a personal number.
    sourceAccount: text("source_account"),
    sourceTakenOn: date("source_taken_on", { mode: "string" }),
    originalPostUrl: text("original_post_url"),
    // Both url keys are computed by application code. They are what the duplicate refusal indexes.
    originalPostUrlKey: text("original_post_url_key"),
    registrationUrl: text("registration_url"),
    registrationUrlKey: text("registration_url_key"),
    guidebookUrl: text("guidebook_url"),
    // Retired on reposts: the images live in competition_images.
    posterR2Key: text("poster_r2_key"),
    locationCity: text("location_city"),
    // False when the post gave a date only (stored as 23:59 WIB), true when it gave a clock time.
    // It decides the time of the saved-listing reminders.
    registrationEndHasTime: boolean("registration_end_has_time"),
    // The four columns below are retired on reposts: the fee lives on the cabang and its fee waves,
    // the prize on the cabang (competitions_repost_cabang_columns_retired_chk).
    repostFeeState: repostFeeStateEnum("repost_fee_state"),
    repostFeeBasis: repostFeeBasisEnum("repost_fee_basis"),
    // Whole rupiah. A repost leaves fee_amount and fee_currency NULL.
    repostFeeAmount: bigint("repost_fee_amount", { mode: "number" }),
    prizeTotalAmount: numeric("prize_total_amount", { precision: 12, scale: 2 }),
    claimedAt: timestamp("claimed_at", { mode: "date", withTimezone: true }),
    claimedByUserId: text("claimed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    takenDownAt: timestamp("taken_down_at", { mode: "date", withTimezone: true }),
    takenDownKind: repostTakedownKindEnum("taken_down_kind"),
    takenDownReason: text("taken_down_reason"),
    takenDownByUserId: text("taken_down_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // Staff allow a removed link again.
    linksReleasedAt: timestamp("links_released_at", { mode: "date", withTimezone: true }),
    linksReleasedByUserId: text("links_released_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    // Set only on a draft the Instagram worker made.
    repostOrigin: repostOriginEnum("repost_origin"),
    // The listing a worker draft may repeat. Removing that listing clears this and keeps the draft (competitions_possible_duplicate_of_id_fk).
    possibleDuplicateOfId: text("possible_duplicate_of_id"),
    // The checks of the worker's reading that staff must look at, each with its candidate values.
    workerReviewNotes: jsonb("worker_review_notes"),
    // The organiser's own Instagram handle when the post prints it.
    organizerInstagramHandle: text("organizer_instagram_handle"),
    // The publish-check keys the worker's reading lacked when it made this draft. Null on a publish-ready worker draft and on every other listing.
    workerMissingFields: jsonb("worker_missing_fields"),
    // Null while the values of a repost stand on its own row, set once they stand on its cabang.
    cabangFieldsMovedAt: timestamp("cabang_fields_moved_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("competitions_institution_id_slug_unique_idx").on(table.institutionId, table.slug),
    index("competitions_institution_id_idx").on(table.institutionId),
    index("competitions_status_idx").on(table.status),
    // Composite index for the public listing query: filters by status=published and optionally
    // by institution_id. Prevents a full-table scan when listing published competitions at scale.
    index("competitions_institution_id_status_idx").on(table.institutionId, table.status),
    index("competitions_claimed_by_user_id_idx").on(table.claimedByUserId),
    index("competitions_taken_down_by_user_id_idx").on(table.takenDownByUserId),
    index("competitions_links_released_by_user_id_idx").on(table.linksReleasedByUserId),
    index("competitions_possible_duplicate_of_id_idx").on(table.possibleDuplicateOfId),
    foreignKey({
      columns: [table.possibleDuplicateOfId],
      foreignColumns: [table.id],
      name: "competitions_possible_duplicate_of_id_fk",
    }).onDelete("set null"),
    check(
      "competitions_fee_amount_non_negative_chk",
      sql`${table.feeAmount} IS NULL OR ${table.feeAmount} >= 0`,
    ),
    // A stored amount is meaningless without the currency that says what its integer counts, so a
    // competition that charges anything must name one. Zero and NULL are exempt: a free
    // competition has no price to denominate.
    check(
      "competitions_fee_currency_required_chk",
      sql`${table.feeAmount} IS NULL OR ${table.feeAmount} = 0 OR ${table.feeCurrency} IS NOT NULL`,
    ),
    check(
      "competitions_fee_currency_shape_chk",
      sql`${table.feeCurrency} IS NULL OR ${table.feeCurrency} ~ '^[A-Z]{3}$'`,
    ),
    // sql.raw on the bounds is required, not stylistic: a bare `${MIN_PAYMENT_WINDOW_DAYS}` is
    // interpolated as a BIND PARAMETER, and drizzle-kit emits the resulting `$1`/`$2` verbatim
    // into the migration file, where it is not runnable SQL.
    check(
      "competitions_payment_window_days_chk",
      sql`${table.paymentWindowDays} >= ${sql.raw(String(MIN_PAYMENT_WINDOW_DAYS))} AND ${table.paymentWindowDays} <= ${sql.raw(String(MAX_PAYMENT_WINDOW_DAYS))}`,
    ),
    // Cutoff is required (and non-negative) when cancellation is allowed; ignored otherwise.
    check(
      "competitions_cancellation_policy_chk",
      sql`${table.allowCancellation} = false OR (${table.cancellationCutoffDays} IS NOT NULL AND ${table.cancellationCutoffDays} >= 0)`,
    ),
    check(
      "competitions_minimum_participation_non_negative_chk",
      sql`${table.minimumParticipantEntries} IS NULL OR ${table.minimumParticipantEntries} >= 0`,
    ),
    // A repost's close is its latest cabang close, which a post may print after the event start.
    check(
      "competitions_registration_end_before_event_start_chk",
      sql`${table.channel} <> 'hosted' OR ${table.registrationEndAt} IS NULL OR ${table.eventStartAt} IS NULL OR ${table.registrationEndAt} < ${table.eventStartAt}`,
    ),
    check(
      "competitions_cancellation_state_chk",
      sql`(${table.cancelledAt} IS NULL AND ${table.cancellationReason} IS NULL) OR (${table.cancelledAt} IS NOT NULL AND ${table.cancellationReason} = 'insufficient_participants' AND ${table.status} = 'published' AND ${table.minimumParticipantEntries} >= 1 AND ${table.registrationEndAt} IS NOT NULL AND ${table.eventStartAt} IS NOT NULL AND ${table.cancelledAt} >= ${table.registrationEndAt} AND ${table.cancelledAt} < ${table.eventStartAt}) OR (${table.cancelledAt} IS NOT NULL AND ${table.cancellationReason} = 'fraud') OR (${table.cancelledAt} IS NOT NULL AND ${table.cancellationReason} = 'all_cabang_cancelled' AND ${table.channel} = 'hosted' AND ${table.status} = 'published' AND ${table.registrationEndAt} IS NOT NULL AND ${table.eventStartAt} IS NOT NULL AND ${table.cancelledAt} >= ${table.registrationEndAt} AND ${table.cancelledAt} < ${table.eventStartAt})`,
    ),
    check(
      "competitions_participation_confirmation_state_chk",
      sql`${table.participationConfirmedAt} IS NULL OR (${table.status} = 'published' AND ${table.minimumParticipantEntries} >= 1 AND ${table.registrationEndAt} IS NOT NULL AND ${table.eventStartAt} IS NOT NULL AND ${table.participationConfirmedAt} >= ${table.registrationEndAt} AND ${table.participationConfirmedAt} < ${table.eventStartAt} AND ${table.cancelledAt} IS NULL)`,
    ),
    check(
      "competitions_participation_terminal_state_chk",
      sql`${table.cancelledAt} IS NULL OR ${table.participationConfirmedAt} IS NULL`,
    ),
    check(
      "competitions_frozen_pair_chk",
      sql`(${table.frozenAt} IS NULL) = (${table.frozenReason} IS NULL)`,
    ),
    check(
      "competitions_hosted_no_repost_columns_chk",
      sql`${table.channel} <> 'hosted' OR (${table.organizerDisplayName} IS NULL AND ${table.organizerWebsiteUrl} IS NULL AND ${table.sourcePlatform} IS NULL AND ${table.sourcePlatformOther} IS NULL AND ${table.sourceAccount} IS NULL AND ${table.sourceTakenOn} IS NULL AND ${table.originalPostUrl} IS NULL AND ${table.originalPostUrlKey} IS NULL AND ${table.registrationUrl} IS NULL AND ${table.registrationUrlKey} IS NULL AND ${table.posterR2Key} IS NULL AND ${table.registrationEndHasTime} IS NULL AND ${table.repostFeeState} IS NULL AND ${table.repostFeeBasis} IS NULL AND ${table.repostFeeAmount} IS NULL AND ${table.prizeTotalAmount} IS NULL AND ${table.claimedAt} IS NULL AND ${table.claimedByUserId} IS NULL AND ${table.takenDownAt} IS NULL AND ${table.takenDownKind} IS NULL AND ${table.takenDownReason} IS NULL AND ${table.takenDownByUserId} IS NULL AND ${table.linksReleasedAt} IS NULL AND ${table.linksReleasedByUserId} IS NULL AND ${table.repostOrigin} IS NULL AND ${table.possibleDuplicateOfId} IS NULL AND ${table.workerReviewNotes} IS NULL AND ${table.organizerInstagramHandle} IS NULL AND ${table.cabangFieldsMovedAt} IS NULL)`,
    ),
    check(
      "competitions_worker_missing_fields_worker_only_chk",
      sql`${table.workerMissingFields} IS NULL OR ${table.repostOrigin} IS NOT NULL`,
    ),
    check(
      "competitions_awarding_repost_only_chk",
      sql`${table.channel} <> 'hosted' OR ${table.awardingAt} IS NULL`,
    ),
    check(
      "competitions_repost_description_length_chk",
      sql`${table.channel} = 'hosted' OR char_length(${table.description}) <= 500`,
    ),
    check(
      "competitions_repost_not_featured_chk",
      sql`${table.channel} = 'hosted' OR (${table.isFeatured} = false AND ${table.featuredOrder} IS NULL)`,
    ),
    check(
      "competitions_repost_no_hosted_fee_chk",
      sql`${table.channel} = 'hosted' OR (${table.feeAmount} IS NULL AND ${table.feeCurrency} IS NULL)`,
    ),
    check(
      "competitions_repost_no_hosted_states_chk",
      sql`${table.channel} = 'hosted' OR (${table.minimumParticipantEntries} IS NULL AND ${table.participationConfirmedAt} IS NULL AND ${table.allowCancellation} = false AND ${table.cancelledAt} IS NULL AND ${table.frozenAt} IS NULL AND ${table.dateCheckRequiredAt} IS NULL)`,
    ),
    // A draft repost may hold any of these NULL. What a published repost needs from its cabang is
    // checked at commit by repost_categories_require_complete.
    check(
      "competitions_repost_published_required_chk",
      sql`${table.channel} = 'hosted' OR ${table.status} <> 'published' OR (${table.registrationEndAt} IS NOT NULL AND ${table.registrationEndHasTime} IS NOT NULL)`,
    ),
    check(
      "competitions_published_repost_not_blank_chk",
      sql`${table.channel} = 'hosted' OR ${table.status} <> 'published' OR ((${table.organizerDisplayName} IS NULL OR btrim(${table.organizerDisplayName}) <> '') AND (${table.sourceAccount} IS NULL OR btrim(${table.sourceAccount}) <> '') AND (coalesce(btrim(${table.organizerDisplayName}), '') <> '' OR coalesce(btrim(${table.sourceAccount}), '') <> '') AND btrim(${table.registrationUrl}) <> '' AND btrim(${table.registrationUrlKey}) <> '')`,
    ),
    check(
      "competitions_repost_cabang_columns_retired_chk",
      sql`${table.channel} = 'hosted' OR (${table.mode} IS NULL AND ${table.minTeamSize} IS NULL AND ${table.maxTeamSize} IS NULL AND ${table.audience} IS NULL AND ${table.posterR2Key} IS NULL AND ${table.repostFeeState} IS NULL AND ${table.repostFeeBasis} IS NULL AND ${table.repostFeeAmount} IS NULL AND ${table.prizeTotalAmount} IS NULL)`,
    ),
    check(
      "competitions_repost_published_city_chk",
      sql`${table.channel} = 'hosted' OR ${table.status} <> 'published' OR ${table.locationCity} IS NULL OR ${table.location} IS NULL OR ${table.location} IN ('offline', 'hybrid')`,
    ),
    check(
      "competitions_organizer_website_typed_url_chk",
      sql`${table.organizerWebsiteTypedUrl} IS NULL OR ${table.channel} = 'staff_repost'`,
    ),
    check(
      "competitions_source_platform_other_chk",
      sql`(${table.sourcePlatform} IS NOT DISTINCT FROM 'other') = (${table.sourcePlatformOther} IS NOT NULL)`,
    ),
    check(
      "competitions_original_post_url_pair_chk",
      sql`(${table.originalPostUrl} IS NULL) = (${table.originalPostUrlKey} IS NULL)`,
    ),
    // While cabang_fields_moved_at is set, the repost row may hold a link without a key.
    check(
      "competitions_registration_url_pair_chk",
      sql`(${table.registrationUrl} IS NULL) = (${table.registrationUrlKey} IS NULL) OR (${table.cabangFieldsMovedAt} IS NOT NULL AND ${table.registrationUrlKey} IS NULL)`,
    ),
    check(
      "competitions_repost_fee_stated_amount_chk",
      sql`(${table.repostFeeState} IS NOT DISTINCT FROM 'stated') = (${table.repostFeeAmount} IS NOT NULL)`,
    ),
    check(
      "competitions_repost_fee_amount_positive_chk",
      sql`${table.repostFeeAmount} IS NULL OR ${table.repostFeeAmount} > 0`,
    ),
    check(
      "competitions_repost_fee_basis_chk",
      sql`(${table.repostFeeBasis} IS NOT NULL) = (${table.repostFeeState} IS NOT DISTINCT FROM 'stated')`,
    ),
    check(
      "competitions_taken_down_pair_chk",
      sql`(${table.takenDownAt} IS NULL) = (${table.takenDownKind} IS NULL)`,
    ),
    check(
      "competitions_taken_down_detail_chk",
      sql`${table.takenDownAt} IS NOT NULL OR (${table.takenDownReason} IS NULL AND ${table.takenDownByUserId} IS NULL)`,
    ),
    // After a claim the organiser's own takedown is written as organizer_request.
    check(
      "competitions_taken_down_claimed_not_poster_chk",
      sql`${table.takenDownKind} IS DISTINCT FROM 'poster' OR ${table.claimedAt} IS NULL`,
    ),
    check(
      "competitions_links_released_after_takedown_chk",
      sql`${table.linksReleasedAt} IS NULL OR ${table.takenDownAt} IS NOT NULL`,
    ),
    check(
      "competitions_links_released_by_chk",
      sql`${table.linksReleasedByUserId} IS NULL OR ${table.linksReleasedAt} IS NOT NULL`,
    ),
    check(
      "competitions_claimed_by_claimed_at_chk",
      sql`${table.claimedByUserId} IS NULL OR ${table.claimedAt} IS NOT NULL`,
    ),
    check(
      "competitions_poster_takedown_manual_chk",
      sql`${table.takenDownKind} IS DISTINCT FROM 'poster' OR ${table.channel} = 'manual_repost'`,
    ),
    // A repost the poster took down before any claim frees its links. One the organiser asked to
    // remove, or staff removed, keeps blocking them until staff release them. A link equal to the
    // other column of another repost is checked by the services under an advisory lock. A draft
    // holds no link, so two drafts may carry the same link and the first to publish wins.
    uniqueIndex("competitions_repost_original_post_url_key_unique_idx")
      .on(table.originalPostUrlKey)
      .where(
        sql`${table.channel} <> 'hosted' AND ${table.deletedAt} IS NULL AND ${table.linksReleasedAt} IS NULL AND (${table.takenDownKind} IS NULL OR ${table.takenDownKind} <> 'poster') AND ${table.status} <> 'draft'`,
      ),
    uniqueIndex("competitions_repost_registration_url_key_unique_idx")
      .on(table.registrationUrlKey)
      .where(
        sql`${table.channel} <> 'hosted' AND ${table.deletedAt} IS NULL AND ${table.linksReleasedAt} IS NULL AND (${table.takenDownKind} IS NULL OR ${table.takenDownKind} <> 'poster') AND ${table.status} <> 'draft'`,
      ),
  ],
);

// A person named as someone to ask: on a repost, or in the committee of a hosted competition. They
// are not users. A repost's takedown removes theirs, and the de-identification removes those of the
// reposts it takes down, the hosted contacts of a workspace it removes, and the hosted contacts that
// carry the phone number of the account it de-identifies. A hosted competition's contacts are also
// replaced by the host's contacts save, removed one at a time by staff, and deleted with a draft
// that is deleted.
export const competitionContacts = pgTable(
  "competition_contacts",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone"),
    roleLabel: text("role_label"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("competition_contacts_competition_id_idx").on(table.competitionId)],
);

// The parts of a hosted competition that the editor saves one at a time.
export const competitionPartEnum = pgEnum("competition_part", [
  "main_fields",
  "eligibility",
  "payment_window",
  "cabang",
  "contacts",
  "prizes",
  "stages",
  "required_documents",
]);

export type CompetitionPart = (typeof competitionPartEnum.enumValues)[number];

// Who changed a part last, and when. scope_id is the cabang for the prizes and the competition for
// every other part. It references nothing, so the row of a removed cabang stays.
export const competitionPartEdits = pgTable(
  "competition_part_edits",
  {
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    part: competitionPartEnum("part").notNull(),
    scopeId: text("scope_id").notNull(),
    editorUserId: text("editor_user_id").references(() => users.id, { onDelete: "set null" }),
    // Millisecond precision, so the value survives the round trip through a JavaScript Date.
    editedAt: timestamp("edited_at", { mode: "date", withTimezone: true, precision: 3 }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.competitionId, table.part, table.scopeId] })],
);

// An old public address that now points at a moved competition.
export const competitionAddressRedirects = pgTable(
  "competition_address_redirects",
  {
    oldInstitutionSlug: text("old_institution_slug").notNull(),
    oldCompetitionSlug: text("old_competition_slug").notNull(),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "competition_address_redirects_pk",
      columns: [table.oldInstitutionSlug, table.oldCompetitionSlug],
    }),
    index("competition_address_redirects_competition_id_idx").on(table.competitionId),
  ],
);

// Never store the requester's internet address.
export const repostTakedownRequests = pgTable(
  "repost_takedown_requests",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    requesterEmail: text("requester_email"),
    reason: text("reason").notNull(),
    scope: repostTakedownScopeEnum("scope").notNull(),
    contactId: text("contact_id").references(() => competitionContacts.id, {
      onDelete: "set null",
    }),
    status: repostRequestStatusEnum("status").notNull().default("open"),
    decidedByUserId: text("decided_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "repost_takedown_requests_open_email_chk",
      sql`${table.requesterEmail} IS NOT NULL OR ${table.status} <> 'open'`,
    ),
    check(
      "repost_takedown_requests_decided_at_chk",
      sql`(${table.status} = 'open') = (${table.decidedAt} IS NULL)`,
    ),
    index("repost_takedown_requests_competition_id_idx").on(table.competitionId),
  ],
);

export const repostClaims = pgTable(
  "repost_claims",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    claimantUserId: text("claimant_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    method: repostClaimMethodEnum("method").notNull(),
    claimAction: repostClaimActionEnum("claim_action").notNull(),
    // The matched organization domain or the Instagram handle, never an email address.
    proofValue: text("proof_value"),
    status: repostClaimStatusEnum("status").notNull().default("pending"),
    targetInstitutionId: text("target_institution_id").references(() => institutions.id, {
      onDelete: "set null",
    }),
    // Stored under repost-claims/{userId}/{claimId}/. Deleting the claimant must remove every key
    // under that user's prefix.
    documentR2Keys: text("document_r2_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    decidedByUserId: text("decided_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "repost_claims_proof_value_chk",
      sql`${table.method} = 'staff_check' OR ${table.proofValue} IS NOT NULL`,
    ),
    check(
      "repost_claims_proof_value_not_email_chk",
      sql`${table.proofValue} IS NULL OR ${table.proofValue} !~ '^[^@[:space:]]+@[^@[:space:]]+$'`,
    ),
    check(
      "repost_claims_decided_at_chk",
      sql`${table.status} IN ('pending', 'disputed') OR ${table.decidedAt} IS NOT NULL`,
    ),
    check(
      "repost_claims_move_target_chk",
      sql`${table.claimAction} <> 'move' OR ${table.status} <> 'approved' OR ${table.targetInstitutionId} IS NOT NULL`,
    ),
    index("repost_claims_claimant_user_id_idx").on(table.claimantUserId),
    uniqueIndex("repost_claims_competition_approved_unique_idx")
      .on(table.competitionId)
      .where(sql`${table.status} = 'approved'`),
    uniqueIndex("repost_claims_competition_claimant_open_unique_idx")
      .on(table.competitionId, table.claimantUserId)
      .where(sql`${table.status} in ('pending', 'disputed')`),
  ],
);

// One row per Instagram post the worker has looked at, removed after 30 days. It never holds the caption, and a unique post_id is the claim that stops two runs reading one post.
export const instagramSeenPosts = pgTable("instagram_seen_posts", {
  postId: text("post_id").primaryKey(),
  account: text("account").notNull(),
  outcome: instagramSeenPostOutcomeEnum("outcome").notNull(),
  attempts: smallint("attempts").notNull().default(0),
  claimedAt: timestamp("claimed_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  draftId: text("draft_id").references(() => competitions.id, { onDelete: "set null" }),
  duplicateOfId: text("duplicate_of_id").references(() => competitions.id, {
    onDelete: "set null",
  }),
  judulKey: text("judul_key"),
  organizerKey: text("organizer_key"),
  latestCloseAt: timestamp("latest_close_at", { mode: "date", withTimezone: true }),
  modelCalls: smallint("model_calls").notNull().default(0),
  seenAt: timestamp("seen_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  permalink: text("permalink"),
});

// One row per run of the Instagram worker. The newest rows give the empty-run streak and the stale check.
export const instagramWorkerRuns = pgTable("instagram_worker_runs", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()::text`),
  startedAt: timestamp("started_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp("finished_at", { mode: "date", withTimezone: true }),
  outcome: instagramWorkerRunOutcomeEnum("outcome").notNull().default("running"),
  newPosts: integer("new_posts").notNull().default(0),
  drafts: integer("drafts").notNull().default(0),
});

// The worker's model requests per WIB day. A request is sent only after its count is written, and the CHECK is the ceiling.
export const instagramWorkerCallDays = pgTable(
  "instagram_worker_call_days",
  {
    wibDate: date("wib_date", { mode: "string" }).primaryKey(),
    calls: integer("calls").notNull().default(0),
  },
  (table) => [check("instagram_worker_call_days_calls_chk", sql`${table.calls} BETWEEN 0 AND 100`)],
);

// The one alert state both alert senders read. The CHECK keeps it to one row.
export const instagramWorkerAlert = pgTable(
  "instagram_worker_alert",
  {
    id: smallint("id").primaryKey(),
    cause: instagramWorkerAlertCauseEnum("cause"),
    since: timestamp("since", { mode: "date", withTimezone: true }),
    alertedAt: timestamp("alerted_at", { mode: "date", withTimezone: true }),
  },
  (table) => [check("instagram_worker_alert_one_row_chk", sql`${table.id} = 1`)],
);

// close_at is the deadline time the reminder was sent for, so a moved deadline arms it again.
// There is no cabang column: cabang that share one deadline time send one reminder.
export const savedListingReminders = pgTable(
  "saved_listing_reminders",
  {
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deadlineKind: savedListingDeadlineKindEnum("deadline_kind")
      .notNull()
      .default("registration_close"),
    reminderKind: savedListingReminderKindEnum("reminder_kind").notNull(),
    closeAt: timestamp("close_at", { mode: "date", withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { mode: "date", withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "saved_listing_reminders_pk",
      columns: [
        table.competitionId,
        table.userId,
        table.deadlineKind,
        table.reminderKind,
        table.closeAt,
      ],
    }),
    index("saved_listing_reminders_user_id_idx").on(table.userId),
  ],
);

export const competitionReportStatusEnum = pgEnum("competition_report_status", [
  "open",
  "closed",
  "actioned",
]);

export const competitionReports = pgTable(
  "competition_reports",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    reporterUserId: text("reporter_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reason: text("reason").notNull(),
    note: text("note"),
    status: competitionReportStatusEnum("status").notNull().default("open"),
    guidelineItem: text("guideline_item"),
    handledByUserId: text("handled_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    handledAt: timestamp("handled_at", { mode: "date", withTimezone: true }),
    handlingNote: text("handling_note"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("competition_reports_competition_id_reporter_user_id_unique_idx").on(
      table.competitionId,
      table.reporterUserId,
    ),
    check(
      "competition_reports_reason_chk",
      sql`${table.reason} IN ('penipuan', 'informasi_palsu', 'konten_tidak_pantas', 'lainnya')`,
    ),
    check(
      "competition_reports_note_required_chk",
      sql`${table.reason} <> 'lainnya' OR (${table.note} IS NOT NULL AND btrim(${table.note}) <> '')`,
    ),
    check(
      "competition_reports_handled_pair_chk",
      sql`(${table.status} = 'open') = (${table.handledAt} IS NULL)`,
    ),
  ],
);

// Structured competition prizes — the "Hadiah" surface on the public detail page. A prize is a
// rank tier with an optional cash amount and/or a certificate. Cash amounts are DISPLAY ONLY:
// no disbursement happens in MVP (payments are Phase 7). Ordered by sort_order for presentation.
export const competitionPrizes = pgTable(
  "competition_prizes",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    categoryId: text("category_id"),
    sortOrder: integer("sort_order").notNull().default(0),
    rankLabel: text("rank_label"),
    title: text("title").notNull(),
    description: text("description"),
    cashAmount: numeric("cash_amount", { precision: 12, scale: 2 }),
    isCertificate: boolean("is_certificate").notNull().default(false),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("competition_prizes_competition_id_idx").on(table.competitionId),
    index("competition_prizes_category_id_idx").on(table.categoryId),
    check(
      "competition_prizes_cash_amount_non_negative_chk",
      sql`${table.cashAmount} IS NULL OR ${table.cashAmount} >= 0`,
    ),
    // A prize's cabang must belong to the same competition the prize does.
    foreignKey({
      columns: [table.competitionId, table.categoryId],
      foreignColumns: [competitionCategories.competitionId, competitionCategories.id],
      name: "competition_prizes_category_fk",
    }).onDelete("cascade"),
  ],
);

// Multi-stage rounds — the "Tahapan & Linimasa" surface on the public detail page. Each round is
// an ordered stage with its own optional date window, description, and platform label (e.g.
// "Online"). When a competition has no rounds the detail page falls back to the flat registration/
// event timeline. Ordered by sort_order for presentation.
export const competitionRounds = pgTable(
  "competition_rounds",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
    title: text("title").notNull(),
    description: text("description"),
    startsAt: timestamp("starts_at", { mode: "date", withTimezone: true }),
    endsAt: timestamp("ends_at", { mode: "date", withTimezone: true }),
    platformLabel: text("platform_label"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("competition_rounds_competition_id_idx").on(table.competitionId)],
);

// The 1 to 5 topics of a competition, in the order the host picked them. Position 0 is the main
// label. The composite PK allows a topic once per competition and the unique index allows a
// position once per competition.
export const competitionTopics = pgTable(
  "competition_topics",
  {
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    topic: competitionTopicEnum("topic").notNull(),
    position: smallint("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.competitionId, table.topic] }),
    uniqueIndex("competition_topics_competition_id_position_idx").on(
      table.competitionId,
      table.position,
    ),
    index("competition_topics_topic_idx").on(table.topic),
    check("competition_topics_position_chk", sql`${table.position} BETWEEN 0 AND 4`),
  ],
);

// The guidebook files of one repost. A save replaces every cabang row, so a file stands in a table of its own and a cabang points at it.
export const repostGuidebookFiles = pgTable(
  "repost_guidebook_files",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    r2Key: text("r2_key").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: bigint("byte_size", { mode: "number" }).notNull(),
    uploadedAt: timestamp("uploaded_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("repost_guidebook_files_r2_key_unique_idx").on(table.r2Key),
    uniqueIndex("repost_guidebook_files_competition_id_id_unique_idx").on(
      table.competitionId,
      table.id,
    ),
    check(
      "repost_guidebook_files_r2_key_prefix_chk",
      sql`left(${table.r2Key}, char_length('repost-guidebooks/' || ${table.competitionId} || '/')) = 'repost-guidebooks/' || ${table.competitionId} || '/' AND substr(${table.r2Key}, char_length('repost-guidebooks/' || ${table.competitionId} || '/') + 1) ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'`,
    ),
  ],
);

// The guidebooks of one repost in display order, each a link or one of its files.
export const repostGuidebooks = pgTable(
  "repost_guidebooks",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    name: text("name").notNull(),
    url: text("url"),
    fileId: text("file_id"),
  },
  (table) => [
    uniqueIndex("repost_guidebooks_competition_id_position_idx").on(
      table.competitionId,
      table.position,
    ),
    uniqueIndex("repost_guidebooks_file_id_unique_idx").on(table.fileId),
    foreignKey({
      columns: [table.competitionId, table.fileId],
      foreignColumns: [repostGuidebookFiles.competitionId, repostGuidebookFiles.id],
      name: "repost_guidebooks_file_fk",
    }),
    check("repost_guidebooks_position_chk", sql`${table.position} >= 0`),
    check(
      "repost_guidebooks_name_chk",
      sql`${table.name} ~ '[^[:space:]]' AND char_length(${table.name}) <= 80`,
    ),
    check(
      "repost_guidebooks_link_or_file_chk",
      sql`(${table.url} IS NULL) <> (${table.fileId} IS NULL)`,
    ),
    check(
      "repost_guidebooks_url_not_blank_chk",
      sql`${table.url} IS NULL OR ${table.url} ~ '[^[:space:]]'`,
    ),
  ],
);

// One cabang lomba of a competition, 1 to 20 per competition, on a repost or a hosted competition.
// A draft's cabang may hold any nullable column NULL. What a published repost needs from its cabang
// is checked at commit by repost_categories_require_complete.
export const competitionCategories = pgTable(
  "competition_categories",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    title: text("title").notNull(),
    // False is a date-only close stored as 23:59 WIB, true a stated clock time.
    registrationEndAt: timestamp("registration_end_at", { mode: "date", withTimezone: true }),
    registrationEndHasTime: boolean("registration_end_has_time"),
    // Read by the reminders, never by a filter.
    submissionDeadlineAt: timestamp("submission_deadline_at", { mode: "date", withTimezone: true }),
    submissionDeadlineHasTime: boolean("submission_deadline_has_time"),
    // Stored in the fixed display order. Empty is NULL.
    audience: competitionAudienceEnum("audience").array(),
    // A repost cabang whose post does not say who may join: it publishes with no audience. Only the
    // repost save writes it.
    audienceNotStated: boolean("audience_not_stated").notNull().default(false),
    // A repost cabang whose post does not say what kind of lomba it is: it publishes with no topic.
    // Only the repost save writes it.
    topicsNotStated: boolean("topics_not_stated").notNull().default(false),
    mode: competitionModeEnum("mode"),
    minTeamSize: integer("min_team_size"),
    maxTeamSize: integer("max_team_size"),
    feeState: repostFeeStateEnum("fee_state"),
    // Optional on a stated fee: some posts print a price and no basis.
    feeBasis: repostFeeBasisEnum("fee_basis"),
    // Whole rupiah.
    prizeTotalAmount: bigint("prize_total_amount", { mode: "number" }),
    prizeFirstAmount: bigint("prize_first_amount", { mode: "number" }),
    // A written summary of the cabang, never a caption copy.
    description: text("description"),
    // The app neither reads nor writes it: competition_category_group_links holds the links.
    // LAUNCH-D881 drops it after a check against link 1 of each cabang.
    groupLink: text("group_link"),
    minimumParticipantEntries: integer("minimum_participant_entries"),
    participationConfirmedAt: timestamp("participation_confirmed_at", {
      mode: "date",
      withTimezone: true,
    }),
    cancelledAt: timestamp("cancelled_at", { mode: "date", withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    resultAnnouncementAt: timestamp("result_announcement_at", {
      mode: "date",
      withTimezone: true,
    }),
    // Values of a repost cabang.
    registrationUrl: text("registration_url"),
    registrationUrlKey: text("registration_url_key"),
    guidebookUrl: text("guidebook_url"),
    guidebookFileId: text("guidebook_file_id"),
    registrationStartAt: timestamp("registration_start_at", { mode: "date", withTimezone: true }),
    eventStartAt: timestamp("event_start_at", { mode: "date", withTimezone: true }),
    eventEndAt: timestamp("event_end_at", { mode: "date", withTimezone: true }),
    location: competitionLocationEnum("location"),
    locationCity: text("location_city"),
    registrationInstructions: text("registration_instructions"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("competition_categories_competition_id_idx").on(table.competitionId),
    uniqueIndex("competition_categories_competition_id_position_idx").on(
      table.competitionId,
      table.position,
    ),
    uniqueIndex("competition_categories_competition_id_id_unique_idx").on(
      table.competitionId,
      table.id,
    ),
    check(
      "competition_categories_minimum_entries_chk",
      sql`${table.minimumParticipantEntries} IS NULL OR ${table.minimumParticipantEntries} >= 0`,
    ),
    check(
      "competition_categories_cancelled_pair_chk",
      sql`(${table.cancelledAt} IS NULL) = (${table.cancellationReason} IS NULL)`,
    ),
    check(
      "competition_categories_cancellation_reason_chk",
      sql`${table.cancellationReason} IS NULL OR ${table.cancellationReason} = 'insufficient_participants'`,
    ),
    check(
      "competition_categories_participation_terminal_chk",
      sql`${table.cancelledAt} IS NULL OR ${table.participationConfirmedAt} IS NULL`,
    ),
    // The event start and the published status that also bound these are on the competition.
    check(
      "competition_categories_cancellation_window_chk",
      sql`${table.cancelledAt} IS NULL OR (COALESCE(${table.minimumParticipantEntries}, 0) >= 1 AND ${table.registrationEndAt} IS NOT NULL AND ${table.cancelledAt} >= ${table.registrationEndAt})`,
    ),
    check(
      "competition_categories_participation_confirmation_chk",
      sql`${table.participationConfirmedAt} IS NULL OR (COALESCE(${table.minimumParticipantEntries}, 0) >= 1 AND ${table.registrationEndAt} IS NOT NULL AND ${table.participationConfirmedAt} >= ${table.registrationEndAt})`,
    ),
    check("competition_categories_position_chk", sql`${table.position} BETWEEN 0 AND 19`),
    check(
      "competition_categories_registration_end_pair_chk",
      sql`(${table.registrationEndAt} IS NULL) = (${table.registrationEndHasTime} IS NULL)`,
    ),
    check(
      "competition_categories_submission_deadline_pair_chk",
      sql`(${table.submissionDeadlineAt} IS NULL) = (${table.submissionDeadlineHasTime} IS NULL)`,
    ),
    check(
      "competition_categories_audience_chk",
      sql`${table.audience} IS NULL OR (cardinality(${table.audience}) > 0 AND array_position(${table.audience}, NULL) IS NULL)`,
    ),
    check(
      "competition_categories_audience_not_stated_chk",
      sql`NOT ${table.audienceNotStated} OR ${table.audience} IS NULL`,
    ),
    check(
      "competition_categories_team_size_mode_chk",
      sql`(${table.mode} IS NOT NULL AND ${table.mode} IN ('team', 'both')) OR (${table.minTeamSize} IS NULL AND ${table.maxTeamSize} IS NULL)`,
    ),
    check(
      "competition_categories_min_team_size_chk",
      sql`${table.minTeamSize} IS NULL OR ${table.minTeamSize} >= 1`,
    ),
    check(
      "competition_categories_team_size_order_chk",
      sql`${table.minTeamSize} IS NULL OR ${table.maxTeamSize} IS NULL OR ${table.maxTeamSize} >= ${table.minTeamSize}`,
    ),
    check(
      "competition_categories_fee_basis_chk",
      sql`${table.feeBasis} IS NULL OR ${table.feeState} IS NOT DISTINCT FROM 'stated'`,
    ),
    check(
      "competition_categories_prize_total_amount_chk",
      sql`${table.prizeTotalAmount} IS NULL OR ${table.prizeTotalAmount} > 0`,
    ),
    check(
      "competition_categories_prize_first_amount_chk",
      sql`${table.prizeFirstAmount} IS NULL OR ${table.prizeFirstAmount} > 0`,
    ),
    check(
      "competition_categories_prize_first_within_total_chk",
      sql`${table.prizeFirstAmount} IS NULL OR ${table.prizeTotalAmount} IS NULL OR ${table.prizeFirstAmount} <= ${table.prizeTotalAmount}`,
    ),
    // A repost cabang may hold this many. The code limits a hosted cabang to fewer.
    check(
      "competition_categories_description_length_chk",
      sql`${table.description} IS NULL OR char_length(${table.description}) <= 2000`,
    ),
    index("competition_categories_registration_url_key_idx").on(table.registrationUrlKey),
    foreignKey({
      columns: [table.competitionId, table.guidebookFileId],
      foreignColumns: [repostGuidebookFiles.competitionId, repostGuidebookFiles.id],
      name: "competition_categories_guidebook_file_fk",
    }),
    check(
      "competition_categories_registration_url_pair_chk",
      sql`(${table.registrationUrl} IS NULL) = (${table.registrationUrlKey} IS NULL)`,
    ),
    check(
      "competition_categories_city_chk",
      sql`${table.locationCity} IS NULL OR ${table.location} IS NULL OR ${table.location} IN ('offline', 'hybrid')`,
    ),
    check(
      "competition_categories_registration_instructions_chk",
      sql`${table.registrationInstructions} IS NULL OR (${table.registrationInstructions} ~ '[^[:space:]]' AND char_length(${table.registrationInstructions}) <= 2000)`,
    ),
  ],
);

// The 1 to 5 topics of a cabang, in the order picked. Mirrors competition_topics.
export const competitionCategoryTopics = pgTable(
  "competition_category_topics",
  {
    categoryId: text("category_id")
      .notNull()
      .references(() => competitionCategories.id, { onDelete: "cascade" }),
    topic: competitionTopicEnum("topic").notNull(),
    position: smallint("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.categoryId, table.topic] }),
    uniqueIndex("competition_category_topics_category_id_position_idx").on(
      table.categoryId,
      table.position,
    ),
    index("competition_category_topics_topic_idx").on(table.topic),
    check("competition_category_topics_position_chk", sql`${table.position} BETWEEN 0 AND 4`),
  ],
);

// The price list of a cabang with a stated fee, in the order its author gave. A hosted cabang holds
// at most 5 prices in ends_on order with the open-ended row last, a repost cabang at most 10. A
// single stated price is one row with ends_on NULL.
export const competitionCategoryFeeWaves = pgTable(
  "competition_category_fee_waves",
  {
    categoryId: text("category_id")
      .notNull()
      .references(() => competitionCategories.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    // Whole rupiah. Zero is a real free first wave.
    amount: bigint("amount", { mode: "number" }).notNull(),
    // The last WIB calendar day this price applies. NULL holds until the cabang's registration close.
    endsOn: date("ends_on", { mode: "string" }),
    // What the post calls this price. Only a repost cabang holds one.
    name: text("name"),
  },
  (table) => [
    primaryKey({ columns: [table.categoryId, table.position] }),
    uniqueIndex("competition_category_fee_waves_one_open_ended_idx")
      .on(table.categoryId)
      .where(sql`${table.endsOn} IS NULL AND ${table.name} IS NULL`),
    check("competition_category_fee_waves_position_chk", sql`${table.position} BETWEEN 0 AND 9`),
    check("competition_category_fee_waves_amount_chk", sql`${table.amount} >= 0`),
    check(
      "competition_category_fee_waves_name_chk",
      sql`${table.name} IS NULL OR (${table.name} ~ '[^[:space:]]' AND char_length(${table.name}) <= 80)`,
    ),
  ],
);

// The 0 to 5 group links of a hosted cabang, in the organiser's order. The organiser's editor and
// the registrants who may see them read them. No public read selects this table.
export const competitionCategoryGroupLinks = pgTable(
  "competition_category_group_links",
  {
    categoryId: text("category_id")
      .notNull()
      .references(() => competitionCategories.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    url: text("url").notNull(),
    // A blank description is stored as NULL.
    description: text("description"),
  },
  (table) => [
    primaryKey({ columns: [table.categoryId, table.position] }),
    check("competition_category_group_links_position_chk", sql`${table.position} BETWEEN 0 AND 4`),
    check("competition_category_group_links_url_scheme_chk", sql`${table.url} ~* '^https?://'`),
    check(
      "competition_category_group_links_url_length_chk",
      sql`char_length(${table.url}) <= 2048`,
    ),
    check(
      "competition_category_group_links_description_length_chk",
      sql`${table.description} IS NULL OR char_length(${table.description}) BETWEEN 1 AND 80`,
    ),
  ],
);

// The 0 to 10 images of a repost or a hosted competition, position 0 the card image. The key stays
// inside the competition's own poster folder, as a prefix compare and never LIKE (a key holds no
// wildcard meaning).
export const competitionImages = pgTable(
  "competition_images",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    r2Key: text("r2_key").notNull(),
    position: smallint("position").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("competition_images_r2_key_unique_idx").on(table.r2Key),
    uniqueIndex("competition_images_competition_id_position_idx").on(
      table.competitionId,
      table.position,
    ),
    check("competition_images_position_chk", sql`${table.position} BETWEEN 0 AND 9`),
    check(
      "competition_images_r2_key_prefix_chk",
      sql`left(${table.r2Key}, char_length('repost-posters/' || ${table.competitionId} || '/')) = 'repost-posters/' || ${table.competitionId} || '/' AND substr(${table.r2Key}, char_length('repost-posters/' || ${table.competitionId} || '/') + 1) ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'`,
    ),
  ],
);

// Participant reviews — public rating/feedback on a competition. Moderation axis: a review is
// `visible` by default; platform_ops can flip it to `hidden` (removed from public reads) while
// preserving the row. One review per (competition, author).
export const competitionReviewStatusEnum = pgEnum("competition_review_status", [
  "visible",
  "hidden",
]);

export const competitionReviews = pgTable(
  "competition_reviews",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Kept for code that still writes it. A trigger fills rating_halves from it, and new code never reads or writes it.
    rating: integer("rating"),
    ratingHalves: integer("rating_halves").notNull(),
    body: text("body"),
    status: competitionReviewStatusEnum("status").notNull().default("visible"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("competition_reviews_competition_id_idx").on(table.competitionId),
    uniqueIndex("competition_reviews_competition_author_unique_idx").on(
      table.competitionId,
      table.authorUserId,
    ),
    check(
      "competition_reviews_rating_halves_range_chk",
      sql`${table.ratingHalves} >= 1 AND ${table.ratingHalves} <= 10`,
    ),
  ],
);

// One upvote per review and account. Both keys cascade, so an upvote goes with its review or its account.
export const competitionReviewUpvotes = pgTable(
  "competition_review_upvotes",
  {
    reviewId: text("review_id")
      .notNull()
      .references(() => competitionReviews.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.reviewId, table.userId] }),
    index("competition_review_upvotes_user_id_idx").on(table.userId),
  ],
);

// Student-scoped competition saves.
// Composite PK on (user_id, competition_id) enforces the one-save-per-user-per-competition
// invariant at the DB layer. ON DELETE CASCADE on both FKs — if a user or competition is
// destroyed, saves are cleaned up automatically.
export const competitionSaves = pgTable(
  "competition_saves",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    savedAt: timestamp("saved_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.competitionId] }),
    index("competition_saves_user_id_idx").on(table.userId),
  ],
);

// Competition registration enums.
// `competition_registration_type` distinguishes individual from team registrations.
export const competitionRegistrationTypeEnum = pgEnum("competition_registration_type", [
  "individual",
  "team",
]);

// `competition_registration_status` is the state machine for a registration row.
// `confirmed` is the only initial state, for a paid registration too (DEC-0175). `cancelled` is
// terminal for the row: nothing moves a cancelled row back to confirmed, except the host's undo of
// a removal within its window (participant-removal-service.ts). Registering again inserts a new row
// and keeps the cancelled one as history.
// `pending_payment` is an enum member that no code path writes. Dropping it would take a
// destructive enum migration.
export const competitionRegistrationStatusEnum = pgEnum("competition_registration_status", [
  "confirmed",
  "cancelled",
  "pending_payment",
]);

// Institution-internal review state on a registration. Distinct from the
// candidate-visible `status` lifecycle above — this value is never exposed through any
// candidate-facing response and never alters `status`. Free transitions between all values
// at MVP (no state-machine guard).
export const competitionRegistrationReviewStatusEnum = pgEnum(
  "competition_registration_review_status",
  ["pending_review", "under_review", "shortlisted", "rejected"],
);

export type CompetitionRegistrationType =
  (typeof competitionRegistrationTypeEnum.enumValues)[number];
export type CompetitionRegistrationStatus =
  (typeof competitionRegistrationStatusEnum.enumValues)[number];
export type CompetitionRegistrationReviewStatus =
  (typeof competitionRegistrationReviewStatusEnum.enumValues)[number];

// Individual competition registration.
// One non-cancelled row per (student_id, category_id), enforced by a partial unique index in the
// migration on (student_id, category_id) WHERE status <> 'cancelled'. Cancelled
// rows are kept as history and sit outside the index, so registering again inserts a new row.
// A cancelled individual row that a payment proof was sent for still blocks registering again
// as an individual, in the service (DEC-0264), until an unpublish closes its publication.
//
// `team_id` joins a registration row to a `teams` row when registration_type='team'.
// The DB CHECK `competition_registrations_type_team_id_chk` enforces co-presence: a 'team' row
// must carry team_id non-null; an 'individual' row must carry team_id null. The partial unique
// index on (student_id, category_id) WHERE status<>'cancelled' covers individual and team
// registrations: a candidate holds at most one registration that is not cancelled per cabang.
export const competitionRegistrations = pgTable(
  "competition_registrations",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    teamId: text("team_id").references(() => teams.id, { onDelete: "cascade" }),
    categoryId: text("category_id").notNull(),
    registrationType: competitionRegistrationTypeEnum("registration_type")
      .notNull()
      .default("individual"),
    status: competitionRegistrationStatusEnum("status").notNull().default("confirmed"),
    // DEC-0262: a payment's expiry cancels the team rows registered no later than the payment's own
    // row, so this column is never rewritten after insert. Its value comes from the app server's clock.
    registeredAt: timestamp("registered_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    cancelledAt: timestamp("cancelled_at", { mode: "date", withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    // Set when an unpublish ends the publication this row was made in. Such a row refuses nothing
    // once the competition is published again.
    publicationClosedAt: timestamp("publication_closed_at", { mode: "date", withTimezone: true }),
    // The LEGAL_DOCUMENT version of the code that wrote the row. NULL when older code wrote it.
    legalVersion: text("legal_version"),
    // Institution-internal review — not candidate-visible.
    internalReviewStatus: competitionRegistrationReviewStatusEnum("internal_review_status")
      .notNull()
      .default("pending_review"),
    internalNotes: text("internal_notes"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("competition_registrations_competition_id_idx").on(table.competitionId),
    index("competition_registrations_student_id_idx").on(table.studentId),
    index("competition_registrations_team_id_idx").on(table.teamId),
    index("competition_registrations_category_id_idx").on(table.categoryId),
    // Partial unique index — see migration for the WHERE clause. Drizzle expresses this via the
    // `where` option on uniqueIndex.
    uniqueIndex("competition_registrations_student_category_active_unique_idx")
      .on(table.studentId, table.categoryId)
      .where(sql`${table.status} <> 'cancelled'`),
    // Co-presence invariant: registration_type and team_id must agree.
    check(
      "competition_registrations_type_team_id_chk",
      sql`(${table.registrationType} = 'team' AND ${table.teamId} IS NOT NULL) OR (${table.registrationType} = 'individual' AND ${table.teamId} IS NULL)`,
    ),
    // A registration's team must belong to the same competition and the same cabang the
    // registration does. The single-column keys each hold on their own while the triple is
    // nonsense: a row pointing at one cabang and at a team of another satisfies both. The triple is
    // what the payment group and the entry count are derived from, so a mismatched one puts one
    // cabang's registrations into another cabang's payment.
    //
    // MATCH SIMPLE (the default) is what makes this correct for individual registrations: with
    // team_id NULL the constraint is satisfied without a referenced row, so nothing here forces a
    // team onto a registration that has none.
    foreignKey({
      columns: [table.competitionId, table.categoryId, table.teamId],
      foreignColumns: [teams.competitionId, teams.categoryId, teams.id],
      name: "competition_registrations_cabang_team_fk",
    }).onDelete("cascade"),
    // A registration's cabang must belong to the same competition the registration does.
    foreignKey({
      columns: [table.competitionId, table.categoryId],
      foreignColumns: [competitionCategories.competitionId, competitionCategories.id],
      name: "competition_registrations_category_fk",
    }).onDelete("no action"),
  ],
);

// When an account last opened one of its own registrations. Both keys cascade, so a mark goes with its registration or its account.
export const registrationSeenMarks = pgTable(
  "registration_seen_marks",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    registrationId: text("registration_id").notNull(),
    seenAt: timestamp("seen_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.registrationId] }),
    // Named because the generated name runs past the 63-character identifier limit.
    foreignKey({
      columns: [table.registrationId],
      foreignColumns: [competitionRegistrations.id],
      name: "registration_seen_marks_registration_id_fk",
    }).onDelete("cascade"),
    index("registration_seen_marks_registration_id_idx").on(table.registrationId),
  ],
);

// Participant document verification.
//
// An organizer asks ONE named participant for ONE named document by a named date. The request
// hangs off a single competition_registrations row, so a team of four is four independent
// requests — proof of personal status is personal, and nobody hands their ID card to their
// captain. This is the deliberate opposite of updateRegistrationReview, which fans a review
// verdict out across every row sharing a team_id.
//
// A request is orthogonal to participation: it never gates registration, submission, results, or
// the participant count. It is also independent of competition phase — an organizer may ask
// during registration, mid-competition, or after results are published.
//
// `unfulfilled` is deliberately NOT a value here. A lapsed request is derived
// (status = 'requested' AND due_at < now()), so no scheduled job is needed to keep the column
// honest and the state can never drift from the clock.
export const registrationDocumentRequestStatusEnum = pgEnum(
  "registration_document_request_status",
  ["requested", "submitted", "accepted", "rejected", "cancelled"],
);

export type RegistrationDocumentRequestStatus =
  (typeof registrationDocumentRequestStatusEnum.enumValues)[number];

export const competitionDocumentScopeEnum = pgEnum("competition_document_scope", [
  "each_member",
  "once_per_team",
]);

export type CompetitionDocumentScope = (typeof competitionDocumentScopeEnum.enumValues)[number];

// The optional list of documents a host needs from every participant, at most 10 per competition.
// Positions 100 to 109 exist only inside the list PUT, which parks rows there before it rewrites
// positions 0 to 9 in one transaction.
export const competitionRequiredDocuments = pgTable(
  "competition_required_documents",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id").notNull(),
    position: smallint("position").notNull(),
    title: text("title").notNull(),
    note: text("note"),
    scope: competitionDocumentScopeEnum("scope").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.competitionId],
      foreignColumns: [competitions.id],
      name: "competition_required_documents_competition_id_fk",
    }).onDelete("cascade"),
    uniqueIndex("competition_required_documents_competition_position_unique_idx").on(
      table.competitionId,
      table.position,
    ),
    check(
      "competition_required_documents_position_chk",
      sql`(${table.position} between 0 and 9) or (${table.position} between 100 and 109)`,
    ),
  ],
);

export type CompetitionRequiredDocumentRecord = typeof competitionRequiredDocuments.$inferSelect;

export const competitionDocumentRequests = pgTable(
  "competition_document_requests",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    registrationId: text("registration_id").notNull(),
    requiredDocumentId: text("required_document_id"),
    title: text("title").notNull(),
    instructions: text("instructions"),
    dueAt: timestamp("due_at", { mode: "date", withTimezone: true }).notNull(),
    status: registrationDocumentRequestStatusEnum("status").notNull().default("requested"),
    // "once_per_team" marks a request that belongs to the whole team and sits on the captain's
    // registration row; every member of the team may act on it.
    scope: competitionDocumentScopeEnum("scope").notNull().default("each_member"),
    requestedByUserId: text("requested_by_user_id"),
    // Stamped when the first file finalizes. Compared against due_at to mark a late response;
    // a late upload is still accepted, because nothing about a request blocks the candidate.
    submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true }),
    reviewedByUserId: text("reviewed_by_user_id"),
    reviewedAt: timestamp("reviewed_at", { mode: "date", withTimezone: true }),
    // Reason for the most recent rejection. Retained when a rejection reopens the request for a
    // re-upload, so the candidate keeps seeing what was wrong with the previous attempt.
    reviewNote: text("review_note"),
    // Counts rejections, not uploads, so a later reviewer can tell a first attempt from a third.
    revisionCount: integer("revision_count").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Foreign keys are named explicitly. Drizzle's auto-generated names concatenate both table
    // names and would run to 77-81 characters here, past Postgres's 63-character identifier
    // limit, where they are silently truncated on creation and then diverge from this file.
    foreignKey({
      columns: [table.registrationId],
      foreignColumns: [competitionRegistrations.id],
      name: "competition_document_requests_registration_id_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.requestedByUserId],
      foreignColumns: [users.id],
      name: "competition_document_requests_requested_by_fk",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.reviewedByUserId],
      foreignColumns: [users.id],
      name: "competition_document_requests_reviewed_by_fk",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.requiredDocumentId],
      foreignColumns: [competitionRequiredDocuments.id],
      name: "competition_document_requests_required_document_id_fk",
    }),
    index("competition_document_requests_registration_id_idx").on(table.registrationId),
    index("competition_document_requests_required_document_id_idx").on(table.requiredDocumentId),
    // At most one OPEN request per participant and title, where open means awaiting an upload or
    // awaiting a verdict. Closed rows are unaffected, which is what lets an organizer raise a fresh
    // request months later — after results, for instance.
    uniqueIndex("competition_document_requests_open_title_unique_idx")
      .on(table.registrationId, table.title)
      .where(sql`${table.status} in ('requested', 'submitted')`),
  ],
);

// Files attached to a document request. Mirrors recruiter_verification_documents: the row is
// written only after the stored object's real size and magic-byte type have been inspected, so a
// row here always describes bytes that exist and are of an accepted type.
export const competitionDocumentRequestFiles = pgTable(
  "competition_document_request_files",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    requestId: text("request_id").notNull(),
    r2Key: text("r2_key").notNull(),
    originalFileName: text("original_file_name").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    // Null for a file uploaded before uploaders were recorded, and after the uploader's account
    // is deleted.
    uploadedByUserId: text("uploaded_by_user_id"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.requestId],
      foreignColumns: [competitionDocumentRequests.id],
      name: "competition_document_request_files_request_id_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.uploadedByUserId],
      foreignColumns: [users.id],
      name: "competition_document_request_files_uploaded_by_fk",
    }).onDelete("set null"),
    index("competition_document_request_files_request_id_idx").on(table.requestId),
    index("competition_document_request_files_uploaded_by_idx").on(table.uploadedByUserId),
  ],
);

export type CompetitionDocumentRequestRecord = typeof competitionDocumentRequests.$inferSelect;
export type CompetitionDocumentRequestFileRecord =
  typeof competitionDocumentRequestFiles.$inferSelect;

// Candidate onboarding profile.
// Captured when an account first declares the candidate role, in the same transaction that grants
// candidate verification. These are self-declared descriptive fields, not an eligibility gate:
// there is no age or enrollment restriction on becoming a candidate. Separate from user_profiles
// because these fields are candidate-specific and are not exposed via the generic profile shell
// endpoint. `full_name` is the candidate's own declared full name, distinct from the profile
// display name. Every field is required; the profile is one uniform shape with no conditional
// fields.
export const candidateProfiles = pgTable("candidate_profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  fullName: text("full_name").notNull(),
  phoneNumber: text("phone_number").notNull(),
  occupation: candidateOccupationEnum("occupation").notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
});

// Team lifecycle enums + tables.
// `team_status` is the team-level lifecycle: `forming`, `submitted` (the team has registered
// for a competition), and `cancelled`.
export const teamStatusEnum = pgEnum("team_status", ["forming", "submitted", "cancelled"]);

// `team_membership_role` distinguishes the captain seat from regular member seats. Captain
// counts toward the size total just like any other seat.
export const teamMembershipRoleEnum = pgEnum("team_membership_role", ["captain", "member"]);

// `team_membership_status` is the per-member lifecycle. `removed` is terminal — a removed row
// is retained as a historical artefact and does not block re-invitation (the partial unique
// index filters it out). The one way back is the host's undo of a removal within its window
// (participant-removal-service.ts).
export const teamMembershipStatusEnum = pgEnum("team_membership_status", ["active", "removed"]);

// `team_invitation_status` mirrors the institution_invitation_status shape but excludes
// `expired` as an explicit terminal — expired invitations are detected at accept-time against
// the row's expires_at column and transitioned to `cancelled` (operationally equivalent for
// MVP).
export const teamInvitationStatusEnum = pgEnum("team_invitation_status", [
  "pending",
  "accepted",
  "declined",
  "cancelled",
  // Parallels institution_invitation_status.pending_claim: invited email has no
  // account yet (target_user_id IS NULL), inbox-invisible, claimed at verified signup → `pending`.
  "pending_claim",
]);

export type TeamStatus = (typeof teamStatusEnum.enumValues)[number];
export type TeamMembershipRole = (typeof teamMembershipRoleEnum.enumValues)[number];
export type TeamMembershipStatus = (typeof teamMembershipStatusEnum.enumValues)[number];
export type TeamInvitationStatus = (typeof teamInvitationStatusEnum.enumValues)[number];

// Team entity. Captain is tracked via a FK to users on the team row (for fast lookup
// and disambiguation), and also via a team_memberships row with role=captain inserted in the
// same transaction as team creation. The two views must stay consistent — the team_memberships
// row is the source of truth for the roster.
export const teams = pgTable(
  "teams",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    categoryId: text("category_id").notNull(),
    name: text("name").notNull(),
    captainId: text("captain_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: teamStatusEnum("status").notNull().default("forming"),
    // The registration close the captain's reminder was sent for: a moved close no longer matches.
    joinReminderCloseAt: timestamp("join_reminder_close_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // A team name is unique per cabang among teams not cancelled. A cancelled team keeps its row and
    // gives up its name.
    uniqueIndex("teams_category_name_unique_idx")
      .on(table.categoryId, table.name)
      .where(sql`${table.status} <> 'cancelled'`),
    index("teams_competition_id_idx").on(table.competitionId),
    index("teams_category_id_idx").on(table.categoryId),
    index("teams_captain_id_idx").on(table.captainId),
    // Redundant on its own, since `id` is already the primary key, and required by Postgres so that
    // competition_registrations can carry a composite foreign key on (competition_id, category_id,
    // team_id). A referenced column list must be backed by a unique constraint.
    uniqueIndex("teams_competition_id_category_id_id_unique_idx").on(
      table.competitionId,
      table.categoryId,
      table.id,
    ),
    // A team's cabang must belong to the same competition the team does.
    foreignKey({
      columns: [table.competitionId, table.categoryId],
      foreignColumns: [competitionCategories.competitionId, competitionCategories.id],
      name: "teams_category_fk",
    }).onDelete("no action"),
  ],
);

// Team membership roster row. Captain holds a row with role=captain inserted in the
// same transaction as the team. Members accept invitations to land here.
// One active row per (team_id, user_id) — enforced by a partial unique index in the migration.
// Removed rows are retained but excluded from the unique scope.
// A candidate's at-most-one-active-membership-per-cabang invariant is enforced at the
// service layer (the partial unique covers only the per-team scope).
export const teamMemberships = pgTable(
  "team_memberships",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: teamMembershipRoleEnum("role").notNull(),
    status: teamMembershipStatusEnum("status").notNull().default("active"),
    joinedAt: timestamp("joined_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    // The LEGAL_DOCUMENT version of the code that wrote the membership. A team submit copies it to the
    // member's registration row, so the version is the member's own and never the captain's.
    legalVersion: text("legal_version"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("team_memberships_team_id_idx").on(table.teamId),
    index("team_memberships_user_id_idx").on(table.userId),
    uniqueIndex("team_memberships_team_user_active_unique_idx")
      .on(table.teamId, table.userId)
      .where(sql`${table.status} = 'active'`),
    // Not deferrable: a role swap demotes the old captain before it promotes the new one.
    uniqueIndex("team_memberships_team_active_captain_unique_idx")
      .on(table.teamId)
      .where(sql`${table.role} = 'captain' AND ${table.status} = 'active'`),
  ],
);

export const teamCaptainOfferStatusEnum = pgEnum("team_captain_offer_status", [
  "open",
  "accepted",
  "declined",
  "withdrawn",
  "lapsed",
  "superseded",
  "expired",
]);

export type TeamCaptainOfferStatus = (typeof teamCaptainOfferStatusEnum.enumValues)[number];

// A captain's offer to hand the role to an active member. The old captain stays captain until the
// member accepts. Both user keys are set null on delete so the row outlives an account.
export const teamCaptainOffers = pgTable(
  "team_captain_offers",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    fromUserId: text("from_user_id").references(() => users.id, { onDelete: "set null" }),
    toUserId: text("to_user_id").references(() => users.id, { onDelete: "set null" }),
    status: teamCaptainOfferStatusEnum("status").notNull().default("open"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    uniqueIndex("team_captain_offers_team_open_unique_idx")
      .on(table.teamId)
      .where(sql`${table.status} = 'open'`),
    index("team_captain_offers_to_user_id_idx").on(table.toUserId),
    index("team_captain_offers_from_user_id_idx").on(table.fromUserId),
  ],
);

// Team invitation. SHA-256 token hash pattern mirrors institution_invitations.
// Raw token is generated in memory, emailed via Resend, and discarded — only the hash is
// persisted. invited_email is normalized to lowercase on insert.
export const teamInvitations = pgTable(
  "team_invitations",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    invitedEmail: text("invited_email").notNull(),
    invitedByUserId: text("invited_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    tokenHash: text("token_hash").notNull(),
    status: teamInvitationStatusEnum("status").notNull().default("pending"),
    // Recipient resolution for the in-app inbox. Mirrors institution_invitations:
    // backfilled (migration 0027) from invited_email, ON DELETE SET NULL, inbox queries by
    // target_user_id only. See the institution_invitations.target_user_id note above.
    targetUserId: text("target_user_id").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("team_invitations_token_hash_unique_idx").on(table.tokenHash),
    index("team_invitations_team_id_idx").on(table.teamId),
    index("team_invitations_status_idx").on(table.status),
    index("team_invitations_target_user_id_idx").on(table.targetUserId),
  ],
);

// `participant_removal_scope` is how much of a team one host removal took.
export const participantRemovalScopeEnum = pgEnum("participant_removal_scope", [
  "participant",
  "team_member",
  "team",
]);

export type ParticipantRemovalScope = (typeof participantRemovalScopeEnum.enumValues)[number];

// The log of a host's removal of a participant: one row per removed person, and the rows of one
// removal action share removal_group_id. Rows are never deleted. Every key is nullable and set null
// on delete so the log outlives an account or a row (B36). The undo fills undone_at and
// undone_by_user_id on every row of its group.
export const competitionParticipantRemovals = pgTable(
  "competition_participant_removals",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    removalGroupId: text("removal_group_id").notNull(),
    competitionId: text("competition_id").notNull(),
    teamId: text("team_id"),
    registrationId: text("registration_id"),
    removedUserId: text("removed_user_id"),
    removedUserName: text("removed_user_name").notNull(),
    previousStatus: competitionRegistrationStatusEnum("previous_status").notNull(),
    previousMembershipRole: teamMembershipRoleEnum("previous_membership_role"),
    removedByUserId: text("removed_by_user_id"),
    reason: text("reason").notNull(),
    scope: participantRemovalScopeEnum("scope").notNull(),
    newCaptainUserId: text("new_captain_user_id"),
    removedAt: timestamp("removed_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    removedAfterRegistrationClose: boolean("removed_after_registration_close")
      .notNull()
      .default(false),
    undoneAt: timestamp("undone_at", { mode: "date", withTimezone: true }),
    undoneByUserId: text("undone_by_user_id"),
  },
  (table) => [
    foreignKey({
      columns: [table.competitionId],
      foreignColumns: [competitions.id],
      name: "competition_participant_removals_competition_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.teamId],
      foreignColumns: [teams.id],
      name: "competition_participant_removals_team_fk",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.registrationId],
      foreignColumns: [competitionRegistrations.id],
      name: "competition_participant_removals_registration_fk",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.removedUserId],
      foreignColumns: [users.id],
      name: "competition_participant_removals_removed_user_fk",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.removedByUserId],
      foreignColumns: [users.id],
      name: "competition_participant_removals_removed_by_fk",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.newCaptainUserId],
      foreignColumns: [users.id],
      name: "competition_participant_removals_new_captain_fk",
    }).onDelete("set null"),
    foreignKey({
      columns: [table.undoneByUserId],
      foreignColumns: [users.id],
      name: "competition_participant_removals_undone_by_fk",
    }).onDelete("set null"),
    check(
      "competition_participant_removals_reason_length_chk",
      sql`char_length(${table.reason}) between 1 and 1000`,
    ),
    index("competition_participant_removals_competition_user_idx").on(
      table.competitionId,
      table.removedUserId,
    ),
    index("competition_participant_removals_removal_group_idx").on(table.removalGroupId),
    index("competition_participant_removals_registration_idx").on(table.registrationId),
  ],
);

// Competition submission intake.
// One submission row per registration — enforced by a UNIQUE constraint on registration_id at
// the DB layer (not just application-layer). Replace semantics: a candidate may overwrite their
// submission (incrementing `version`) while the competition's entry window is open (event start
// to event end). The window decides when an entry can change, and an entry is never purged.
// Only file metadata is stored. The file itself lives in Cloudflare R2, addressed by `file_key`.
// We do not verify the object exists in R2 — key-prefix validation (submissions/{registrationId}/)
// is the MVP security boundary. Download (presigned GET) is deferred to a later step.
export const competitionSubmissions = pgTable(
  "competition_submissions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    registrationId: text("registration_id")
      .notNull()
      .references(() => competitionRegistrations.id, { onDelete: "cascade" }),
    submittedById: text("submitted_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
    fileMimeType: text("file_mime_type"),
    // The participant's note on the current file. Null when the last upload carried none.
    description: text("description"),
    // The account that wrote the current description: the uploader who sent it or the member whose
    // edit set it. Null when there is no description. De-identification clears descriptions by it.
    descriptionById: text("description_by_id").references(() => users.id, { onDelete: "set null" }),
    version: integer("version").notNull().default(1),
    submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Exactly one submission per registration — the one-active-submission invariant.
    uniqueIndex("competition_submissions_registration_id_unique_idx").on(table.registrationId),
    index("competition_submissions_submitted_by_id_idx").on(table.submittedById),
    // De-identification and the SET NULL of an account delete find descriptions by their writer.
    index("competition_submissions_description_by_id_idx").on(table.descriptionById),
    check(
      "competition_submissions_description_length_chk",
      sql`char_length(${table.description}) <= 2000`,
    ),
  ],
);

export type SubmissionRecord = typeof competitionSubmissions.$inferSelect;

// Competition result publication.
// One result row per registration — UNIQUE on registration_id. Result state is either draft
// (institution-internal, not visible to candidate) or published (visible to candidate as
// result_label + result_notes only). published_at must be null when draft — enforced by a
// DB CHECK constraint. Publishing one team member's registration publishes all member rows
// for the same team_id + competition_id atomically.
export const competitionResultStatusEnum = pgEnum("competition_result_status", [
  "draft",
  "published",
]);

export type CompetitionResultStatus = (typeof competitionResultStatusEnum.enumValues)[number];

export const competitionResults = pgTable(
  "competition_results",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    registrationId: text("registration_id")
      .notNull()
      .references(() => competitionRegistrations.id, { onDelete: "cascade" }),
    competitionId: text("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    resultStatus: competitionResultStatusEnum("result_status").notNull().default("draft"),
    resultLabel: text("result_label"),
    resultNotes: text("result_notes"),
    publishedAt: timestamp("published_at", { mode: "date", withTimezone: true }),
    isWinner: boolean("is_winner").notNull().default(false),
    // Set on the first publish and kept through unpublish and republish.
    firstPublishedAt: timestamp("first_published_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("competition_results_registration_id_unique_idx").on(table.registrationId),
    index("competition_results_competition_id_status_idx").on(
      table.competitionId,
      table.resultStatus,
    ),
    check(
      "competition_results_published_at_status_chk",
      sql`${table.publishedAt} IS NULL OR ${table.resultStatus} = 'published'`,
    ),
  ],
);

export type CompetitionResultRecord = typeof competitionResults.$inferSelect;

// due_for is the time the reminder was sent for, so a moved deadline arms it again. sent_at lets a
// sweep skip a kind sent a short while ago.
export const registrantReminders = pgTable(
  "registrant_reminders",
  {
    categoryId: text("category_id").notNull(),
    userId: text("user_id").notNull(),
    reminderKind: registrantReminderKindEnum("reminder_kind").notNull(),
    dueFor: timestamp("due_for", { mode: "date", withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { mode: "date", withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "registrant_reminders_pk",
      columns: [table.categoryId, table.userId, table.reminderKind, table.dueFor],
    }),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [competitionCategories.id],
      name: "registrant_reminders_category_id_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.id],
      name: "registrant_reminders_user_id_fk",
    }).onDelete("cascade"),
    index("registrant_reminders_user_id_idx").on(table.userId),
  ],
);

// One row per cabang holds the edits waiting to be announced. first_at is the first edit of the
// batch, so continued editing cannot hold a batch back for ever.
export const pendingCabangEditNotices = pgTable(
  "pending_cabang_edit_notices",
  {
    categoryId: text("category_id").notNull(),
    competitionId: text("competition_id").notNull(),
    changedFields: text("changed_fields").array().notNull(),
    firstAt: timestamp("first_at", { mode: "date", withTimezone: true }).notNull(),
    lastEditAt: timestamp("last_edit_at", { mode: "date", withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "pending_cabang_edit_notices_pk",
      columns: [table.categoryId],
    }),
    foreignKey({
      columns: [table.competitionId, table.categoryId],
      foreignColumns: [competitionCategories.competitionId, competitionCategories.id],
      name: "pending_cabang_edit_notices_cabang_fk",
    }).onDelete("cascade"),
  ],
);

// One row per cabang and kind counts the activity waiting to be announced to the organizer.
export const pendingOrganizerActivity = pgTable(
  "pending_organizer_activity",
  {
    categoryId: text("category_id").notNull(),
    activityKind: organizerActivityKindEnum("activity_kind").notNull(),
    count: integer("count").notNull(),
    firstAt: timestamp("first_at", { mode: "date", withTimezone: true }).notNull(),
    lastAt: timestamp("last_at", { mode: "date", withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "pending_organizer_activity_pk",
      columns: [table.categoryId, table.activityKind],
    }),
    foreignKey({
      columns: [table.categoryId],
      foreignColumns: [competitionCategories.id],
      name: "pending_organizer_activity_category_id_fk",
    }).onDelete("cascade"),
  ],
);

// In-app notification storage (the dual-channel half of DEC-0076: every
// participant-facing event fires a Resend email AND writes a row here). This PostgreSQL table
// shares the name `notifications` with the BullMQ queue of the same name — they are different
// systems in different runtimes; the collision is intentional and must not be renamed.
// `type` is stored as free text (validated against the NotificationType union at the application
// layer) so new event types can ship without an enum migration.
export const notifications = pgTable(
  "notifications",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    // The recipient's own registration this notice is about, written only on the types that mark a dashboard row. Set to null when that registration is deleted.
    registrationId: text("registration_id").references(() => competitionRegistrations.id, {
      onDelete: "set null",
    }),
    readAt: timestamp("read_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Inbox listing: per-user newest-first.
    index("notifications_user_id_created_at_idx").on(table.userId, table.createdAt.desc()),
    // Unread count: partial index over only the unread rows per user.
    index("notifications_user_id_unread_idx")
      .on(table.userId)
      .where(sql`${table.readAt} IS NULL`),
    // Dashboard news per registration, and the SET NULL when a registration is deleted.
    index("notifications_registration_id_idx").on(table.registrationId),
  ],
);

export type NotificationRecord = typeof notifications.$inferSelect;

// Institution document verification submission system.
// An institution owner submits identity documents to platform ops for review. On approval,
// verification_status transitions to verified. The institution's type never changes.
// `draft` stays for older host request rows. No path writes it, and institution verification never
// writes it.
export const verificationSubmissionStatusEnum = pgEnum("verification_submission_status", [
  "draft",
  "pending_review",
  "approved",
  "rejected",
]);

export type VerificationSubmissionStatus =
  (typeof verificationSubmissionStatusEnum.enumValues)[number];

export const institutionVerificationSubmissions = pgTable(
  "institution_verification_submissions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    submittedByUserId: text("submitted_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    targetInstitutionType: institutionTypeEnum("target_institution_type").notNull(),
    proposedDisplayName: text("proposed_display_name"),
    status: verificationSubmissionStatusEnum("status").notNull().default("pending_review"),
    // For university and campus_organization submissions only: true = institutional domain
    // (e.g. @unpad.ac.id), false = known personal-provider domain (e.g. @gmail.com). NULL for
    // all other institution types.
    emailDomainFlag: boolean("email_domain_flag"),
    reviewerUserId: text("reviewer_user_id").references(() => users.id, { onDelete: "set null" }),
    reviewerNotes: text("reviewer_notes"),
    submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    reviewedAt: timestamp("reviewed_at", { mode: "date", withTimezone: true }),
    requestedPath: institutionTickPathEnum("requested_path").notNull().default("documents"),
    // The official social media profile link of any listed network. The column and the
    // requested_path value keep the name instagram.
    instagramUrl: text("instagram_url"),
  },
  (table) => [
    index("institution_verification_submissions_institution_id_status_idx").on(
      table.institutionId,
      table.status,
    ),
    // At most one queued submission per institution. Institution verification never writes
    // `draft` (recruiter-only), so unlike the recruiter-side equivalent this only needs to cover
    // `pending_review`. Belt-and-braces alongside the pg_advisory_xact_lock in
    // acquireInstitutionSubmissionLock — confirmed zero pre-existing duplicates against the live
    // DB before adding this (INST-VERIF-D1).
    uniqueIndex("institution_verification_submissions_pending_unique_idx")
      .on(table.institutionId)
      .where(sql`${table.status} = 'pending_review'`),
    check(
      "institution_verification_submissions_requested_path_chk",
      sql`${table.requestedPath} IN ('instagram', 'documents')`,
    ),
    check(
      "institution_verification_submissions_instagram_chk",
      sql`(${table.requestedPath} = 'instagram') = (${table.instagramUrl} IS NOT NULL)`,
    ),
  ],
);

export const institutionVerificationDocuments = pgTable(
  "institution_verification_documents",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    submissionId: text("submission_id")
      .notNull()
      .references(() => institutionVerificationSubmissions.id, { onDelete: "cascade" }),
    documentType: text("document_type").notNull(),
    r2Key: text("r2_key").notNull(),
    originalFileName: text("original_file_name").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("institution_verification_documents_submission_id_idx").on(table.submissionId)],
);

// Host checks, and the older host requests they replaced. A host check is a row with competition_id
// set: the first publish press of a host who is not trusted opens it, and a staff approval trusts
// the account and publishes that draft. A row with competition_id null is an older host request,
// kept until the account is deleted. No path opens or approves one any more.
export const recruiterVerificationSubmissions = pgTable(
  "recruiter_verification_submissions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    mobileNumber: text("mobile_number").notNull(),
    // The work email an older host request declared, never proven. No path writes it any more.
    corporateEmail: text("corporate_email"),
    // true = corporate_email uses a non-personal-provider domain, false = known personal
    // provider (e.g. @gmail.com), NULL = no corporate email declared.
    emailDomainFlag: boolean("email_domain_flag"),
    // Not written any more. Rows vouched before host checks replaced host requests keep their value.
    vouchedAt: timestamp("vouched_at", { mode: "date", withTimezone: true }),
    status: verificationSubmissionStatusEnum("status").notNull().default("pending_review"),
    reviewerUserId: text("reviewer_user_id").references(() => users.id, { onDelete: "set null" }),
    // The staff note of a turned-down host check or older host request, or the reason a row was
    // closed without a staff decision.
    rejectionReason: text("rejection_reason"),
    // Whether an older host request could be reopened after a rejection. A host check never reopens,
    // so every close and turn-down writes false.
    resubmissionAllowed: boolean("resubmission_allowed").notNull().default(true),
    // How many times an older host request was reopened after a rejection. No path writes it any
    // more.
    resubmissionCount: integer("resubmission_count").notNull().default(0),
    // When the row was first sent. The staff queue orders by submitted_at, not by this.
    firstSubmittedAt: timestamp("first_submitted_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    // When the row was last sent: the publish press that opened a host check, or the last send of an
    // older host request. The staff queue orders host checks by it, oldest first.
    submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    reviewedAt: timestamp("reviewed_at", { mode: "date", withTimezone: true }),
    competitionId: text("competition_id").references(() => competitions.id, {
      onDelete: "set null",
    }),
    guidelineItem: text("guideline_item"),
  },
  (table) => [
    index("recruiter_verification_submissions_user_id_idx").on(table.userId),
    // At most one open row per account: an open host check, or an older host request that a publish
    // press has not closed yet. Rejected and approved rows are unaffected.
    uniqueIndex("recruiter_verification_submissions_user_pending_unique_idx")
      .on(table.userId)
      .where(sql`${table.status} in ('draft', 'pending_review')`),
    // Review-queue scan: only pending rows, ordered by submission time.
    index("recruiter_verification_submissions_pending_submitted_idx")
      .on(table.submittedAt)
      .where(sql`${table.status} = 'pending_review'`),
  ],
);

// Proof files of older host requests. Nothing uploads new ones, and they stay until the account is
// deleted.
export const recruiterVerificationDocuments = pgTable(
  "recruiter_verification_documents",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    submissionId: text("submission_id")
      .notNull()
      .references(() => recruiterVerificationSubmissions.id, { onDelete: "cascade" }),
    r2Key: text("r2_key").notNull(),
    originalFileName: text("original_file_name").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("recruiter_verification_documents_submission_id_idx").on(table.submissionId)],
);

export const hostOrganizationEmails = pgTable(
  "host_organization_emails",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    domain: text("domain").notNull(),
    confirmedAt: timestamp("confirmed_at", { mode: "date", withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("host_organization_emails_email_unique_idx").on(table.email),
    check(
      "host_organization_emails_email_normalized_chk",
      sql`${table.email} = lower(btrim(${table.email}))`,
    ),
    check(
      "host_organization_emails_email_domain_chk",
      sql`${table.email} ~ '^[^@]+@[^@]+$' AND ${table.domain} = split_part(${table.email}, '@', 2)`,
    ),
  ],
);

export const organizationEmailChallenges = pgTable(
  "organization_email_challenges",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }).notNull(),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "organization_email_challenges_email_normalized_chk",
      sql`${table.email} = lower(btrim(${table.email}))`,
    ),
    check("organization_email_challenges_failed_attempts_chk", sql`${table.failedAttempts} >= 0`),
    index("organization_email_challenges_email_created_at_idx").on(table.email, table.createdAt),
    index("organization_email_challenges_user_id_created_at_idx").on(table.userId, table.createdAt),
  ],
);

// The record of a staff trust removal, kept when the account is deleted and matched against new
// accounts for 2 years from the removal. Every writer copies users.host_trust_removed_at into
// removed_at. The hash arrays and key_check hold only HMAC-SHA256 hex, so a raw address or number
// can never be stored.
export const hostTrustRemovals = pgTable(
  "host_trust_removals",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    removedAt: timestamp("removed_at", { mode: "date", withTimezone: true }).notNull(),
    organizationDomain: text("organization_domain"),
    emailHashes: text("email_hashes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    phoneHashes: text("phone_hashes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    keyCheck: text("key_check").notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // One standing record per account.
    uniqueIndex("host_trust_removals_user_id_unique_idx")
      .on(table.userId)
      .where(sql`${table.userId} is not null`),
    index("host_trust_removals_removed_at_idx").on(table.removedAt),
    check(
      "host_trust_removals_organization_domain_lower_chk",
      sql`${table.organizationDomain} = lower(${table.organizationDomain})`,
    ),
    // array_to_string skips a NULL element unless it is given a text for one, so a NULL is written as
    // null and fails the pattern. The length check refuses an empty element and an element that
    // holds two hashes joined by a comma, which the pattern alone would accept.
    check(
      "host_trust_removals_email_hashes_hex_chk",
      sql`array_to_string(${table.emailHashes}, ',', 'null') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$' and length(array_to_string(${table.emailHashes}, '')) = 64 * cardinality(${table.emailHashes})`,
    ),
    check(
      "host_trust_removals_phone_hashes_hex_chk",
      sql`array_to_string(${table.phoneHashes}, ',', 'null') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$' and length(array_to_string(${table.phoneHashes}, '')) = 64 * cardinality(${table.phoneHashes})`,
    ),
    check("host_trust_removals_key_check_hex_chk", sql`${table.keyCheck} ~ '^[0-9a-f]{64}$'`),
  ],
);

export type RecruiterVerificationSubmissionRecord =
  typeof recruiterVerificationSubmissions.$inferSelect;
export type RecruiterVerificationDocumentRecord =
  typeof recruiterVerificationDocuments.$inferSelect;

// ---------------------------------------------------------------------------------------------
// Finance domain.
//
// THE PLATFORM NEVER CUSTODIES FUNDS (DEC-0130). A payer pays into the institution's own gateway
// sub-account and the platform fee splits at transaction time, so no Lombakita-controlled balance
// ever exists. Every row below answers "what happened", never "what does the platform hold" —
// there is deliberately no balance table, no payout-owed table, and no unclaimed-funds concept,
// and no column here may ever acquire that meaning.
//
// THE LEDGER IS APPEND-ONLY (DEC-0133). `finance_payment_events` rows are INSERTed and never
// UPDATEd or DELETEd; a correction is a compensating event and a refund is a reversing event.
// Enforced at the service layer, following the house convention of `platform_ops_audit_logs` and
// `institution_audit_logs` — no database triggers or rules, which this codebase uses nowhere.
//
// MONEY IS INTEGER MINOR UNITS, always paired with an ISO-4217 currency. `bigint` rather than
// `integer`: a realistic IDR gross approaches the 32-bit ceiling (int4 tops out at 2,147,483,647,
// which is only Rp 2,1 miliar), and a silent overflow in a financial column is unrecoverable.
// Read as JS `number` (mode: "number"), safe to 2^53 ≈ Rp 9 quadriliun. The exponent convention
// is documented once, in `@/lib/finance/money`.
// ---------------------------------------------------------------------------------------------

export const financePaymentSubjectEnum = pgEnum("finance_payment_subject", PAYMENT_SUBJECT_TYPES);

export const financePaymentEventTypeEnum = pgEnum(
  "finance_payment_event_type",
  PAYMENT_EVENT_TYPES,
);

export const financePaymentEventActorEnum = pgEnum(
  "finance_payment_event_actor",
  PAYMENT_EVENT_ACTOR_TYPES,
);

export const financePaymentOriginEnum = pgEnum("finance_payment_origin", PAYMENT_ORIGINS);

export const financeFeeAccrualEntryEnum = pgEnum(
  "finance_fee_accrual_entry",
  FEE_ACCRUAL_ENTRY_TYPES,
);

export const financeManualProofStatusEnum = pgEnum(
  "finance_manual_proof_status",
  MANUAL_PAYMENT_PROOF_STATUSES,
);

// Effective-dated platform fee rules. `institution_id` NULL is the global default; a non-null row
// overrides it for that institution over its own effective window.
//
// Rows are configuration, not money — but a payment snapshots the terms it was priced under and
// keeps a provenance pointer here, so a rule that has priced anything must survive. Hence NO ACTION
// (no cascade, no set-null) on every finance foreign key: the delete is refused, and nothing in
// this domain disappears because a neighbouring row did.
export const financeFeeRules = pgTable(
  "finance_fee_rules",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    // NULL = the platform-wide default rule.
    institutionId: text("institution_id").references(() => institutions.id),
    currency: text("currency").notNull(),
    // Proportional component, 1/100th of a percent. 250 = 2,5%.
    basisPoints: integer("basis_points").notNull().default(0),
    // Fixed component in minor units, charged on top of the proportional one.
    flatAmount: bigint("flat_amount", { mode: "number" }).notNull().default(0),
    minimumFeeAmount: bigint("minimum_fee_amount", { mode: "number" }),
    maximumFeeAmount: bigint("maximum_fee_amount", { mode: "number" }),
    effectiveFrom: timestamp("effective_from", { mode: "date", withTimezone: true }).notNull(),
    // NULL = open-ended.
    effectiveTo: timestamp("effective_to", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    // FINANCE-D56. No database default: a raw insert that leaves it out is refused. The ORM
    // default keeps a rule written without it from asking.
    asksConsent: boolean("asks_consent")
      .notNull()
      .$defaultFn(() => false),
  },
  (table) => [
    index("finance_fee_rules_scope_effective_idx").on(table.institutionId, table.effectiveFrom),
    check("finance_fee_rules_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      "finance_fee_rules_basis_points_chk",
      sql`${table.basisPoints} >= 0 AND ${table.basisPoints} <= 10000`,
    ),
    check("finance_fee_rules_flat_amount_chk", sql`${table.flatAmount} >= 0`),
    check(
      "finance_fee_rules_bounds_chk",
      sql`(${table.minimumFeeAmount} IS NULL OR ${table.minimumFeeAmount} >= 0) AND (${table.maximumFeeAmount} IS NULL OR ${table.maximumFeeAmount} >= 0) AND (${table.minimumFeeAmount} IS NULL OR ${table.maximumFeeAmount} IS NULL OR ${table.minimumFeeAmount} <= ${table.maximumFeeAmount})`,
    ),
    check(
      "finance_fee_rules_window_chk",
      sql`${table.effectiveTo} IS NULL OR ${table.effectiveTo} > ${table.effectiveFrom}`,
    ),
  ],
);

// One row per payment. Immutable after creation — it carries no status column (state is folded
// from `finance_payment_events`) and nothing in the service layer updates it.
//
// `receiving_institution_id` is NOT NULL by design (DEC-0130): a payment that cannot name who
// receives the money is a payment the platform would implicitly be holding, which is the exact
// concept this schema must be unable to express.
//
// THE FEE SNAPSHOT IS STRUCTURAL, NOT AN ADD-ON. `fee_basis_points`, `fee_flat_amount`,
// `platform_fee_amount`, `institution_net_amount`, `gross_amount` and `currency` are written at
// creation and never recomputed. Changing a fee rule next month must not restate what a payment
// recorded last month; `fee_rule_id` records only WHICH rule priced it, and is never re-read to
// derive a figure.
export const financePayments = pgTable(
  "finance_payments",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    payerUserId: text("payer_user_id").notNull(),
    receivingInstitutionId: text("receiving_institution_id").notNull(),
    // Which lane carried the money. NOT NULL with NO DEFAULT, deliberately: a default would let a
    // future insert that forgot to declare its lane land silently as whichever value was chosen
    // here, and the fee columns mean different things per lane. Every caller states it.
    origin: financePaymentOriginEnum("origin").notNull(),
    subjectType: financePaymentSubjectEnum("subject_type").notNull(),
    // One nullable real foreign key per subject type. A new subject type adds its own column
    // here and widens the XOR CHECK below in the same migration.
    competitionRegistrationId: text("competition_registration_id"),
    currency: text("currency").notNull(),
    grossAmount: bigint("gross_amount", { mode: "number" }).notNull(),
    // --- fee snapshot ---
    feeRuleId: text("fee_rule_id").notNull(),
    feeBasisPoints: integer("fee_basis_points").notNull(),
    feeFlatAmount: bigint("fee_flat_amount", { mode: "number" }).notNull(),
    platformFeeAmount: bigint("platform_fee_amount", { mode: "number" }).notNull(),
    institutionNetAmount: bigint("institution_net_amount", { mode: "number" }).notNull(),
    // THE DEADLINE THIS PAYMENT WAS GIVEN, snapshotted at creation from the competition's window.
    // Its later writes are the lift of a freeze, which moves a running deadline later by the freeze
    // length, and a void of a proof, which leaves at least 24 hours. Editing the window does not
    // reach back, which is the entire reason this is a column rather than a join. Required on the manual lane (CHECK below) and null on
    // the gateway lane, where the provider owns expiry.
    dueAt: timestamp("due_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Foreign keys are named explicitly: Drizzle's generated names concatenate both table names
    // and would exceed Postgres's 63-character identifier limit here, where they truncate silently
    // and then diverge from this file.
    foreignKey({
      columns: [table.payerUserId],
      foreignColumns: [users.id],
      name: "finance_payments_payer_user_id_fk",
    }),
    foreignKey({
      columns: [table.receivingInstitutionId],
      foreignColumns: [institutions.id],
      name: "finance_payments_receiving_institution_id_fk",
    }),
    foreignKey({
      columns: [table.competitionRegistrationId],
      foreignColumns: [competitionRegistrations.id],
      name: "finance_payments_competition_registration_id_fk",
    }),
    foreignKey({
      columns: [table.feeRuleId],
      foreignColumns: [financeFeeRules.id],
      name: "finance_payments_fee_rule_id_fk",
    }),
    index("finance_payments_receiving_institution_id_idx").on(table.receivingInstitutionId),
    index("finance_payments_payer_user_id_idx").on(table.payerUserId),
    // NOT unique, deliberately. Capping a registration to one live payment is a cross-row count
    // race whose correct mechanism is the per-owner advisory lock convention (DEC-0099), and whose
    // semantics — what counts as live, and what a second attempt after a failure means — belong to
    // the checkout flow that will own them. Duplicate payments per registration are unconstrained
    // until then; half-building the cap here would look like a guard without being one.
    index("finance_payments_competition_registration_id_idx").on(table.competitionRegistrationId),
    // Exactly one subject key, agreeing with subject_type. One arm per subject type today; adding
    // a subject adds its own arm, which must assert its key non-null AND every other subject key
    // null.
    check(
      "finance_payments_subject_xor_chk",
      sql`(${table.subjectType} = 'competition_registration' AND ${table.competitionRegistrationId} IS NOT NULL)`,
    ),
    check("finance_payments_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("finance_payments_gross_amount_chk", sql`${table.grossAmount} >= 0`),
    check(
      "finance_payments_fee_snapshot_chk",
      sql`${table.feeBasisPoints} >= 0 AND ${table.feeBasisPoints} <= 10000 AND ${table.feeFlatAmount} >= 0 AND ${table.platformFeeAmount} >= 0 AND ${table.institutionNetAmount} >= 0`,
    ),
    // The split has to add up, in the database, forever. A fee larger than the gross would mean an
    // institution owing money on a sale it made.
    check(
      "finance_payments_split_balance_chk",
      sql`${table.platformFeeAmount} + ${table.institutionNetAmount} = ${table.grossAmount}`,
    ),
    // THE MANUAL LANE SPLITS NOTHING. The fee columns on this table mean "what moved apart at
    // transaction time"; on a manual transfer the payer sent the whole amount straight to the
    // institution's own account, so the truthful record is a zero platform fee and a net equal to
    // gross. The platform's fee on that payment is a SEPARATE debt, recorded in
    // finance_fee_accruals. Without this CHECK the same columns would quietly carry two different
    // meanings depending on origin, which is how a reconciliation ends up double-counting a fee.
    check(
      "finance_payments_manual_lane_no_split_chk",
      sql`${table.origin} <> 'manual_transfer' OR (${table.platformFeeAmount} = 0 AND ${table.institutionNetAmount} = ${table.grossAmount})`,
    ),
    // A manual payment without a deadline never lapses, so an expiry sweep would step over it
    // forever and the payment would sit pending indefinitely.
    check(
      "finance_payments_manual_due_at_chk",
      sql`${table.origin} <> 'manual_transfer' OR ${table.dueAt} IS NOT NULL`,
    ),
  ],
);

// WHAT AN INSTITUTION OWES THE PLATFORM on a manual-lane payment. Append-only (DEC-0133): a
// correction is a compensating `reversed` row, never an edit.
//
// THIS IS NOT A BALANCE TABLE AND MUST NOT BECOME ONE. DEC-0130 forbids the platform recording
// what it HOLDS on someone else's behalf: money owed TO an institution, custodied by us. This
// table records the OPPOSITE DIRECTION: a fee the institution owes US, on money it already
// received directly and that never touched a platform-controlled account. The two are not
// symmetric and collapsing them would be wrong in both directions.
//
// Concretely, so a later reader does not "clean this up":
//   - Do NOT delete this table as a DEC-0130 violation. It is not one.
//   - Do NOT generalise it into one by adding a column meaning "owed to the institution", a
//     running balance, a settled/unsettled flag pair used as a wallet, or a netting column. A
//     statement or an invoice is DERIVED by summing these rows; it is never stored here.
//
// One accrual per payment is a DATABASE guarantee (partial unique index on the `accrued` arm),
// not a service read-then-write, because the write races: the platform idempotency arm mints a
// fresh UUID per call by design, so two clicks produce two `succeeded` events. The fold tolerates
// that; a doubled fee does not.
export const financeFeeAccruals = pgTable(
  "finance_fee_accruals",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    paymentId: text("payment_id").notNull(),
    // Who owes it. Denormalised from the payment deliberately: this is the axis every statement
    // groups by, and re-deriving it through a join would make the owing institution a property of
    // a row that can be read without it.
    owingInstitutionId: text("owing_institution_id").notNull(),
    entryType: financeFeeAccrualEntryEnum("entry_type").notNull(),
    currency: text("currency").notNull(),
    // Signed. Positive on `accrued`, non-positive on `reversed`. A compensating row has no other
    // way to express itself in a table with no update path.
    amount: bigint("amount", { mode: "number" }).notNull(),
    // --- the rule snapshot, mirroring finance_payments and never recomputed ---
    // `fee_rule_id` records only WHICH rule priced this accrual. Every figure that matters is
    // copied here, so editing a rule next month cannot restate what was accrued last month.
    feeRuleId: text("fee_rule_id").notNull(),
    feeBasisPoints: integer("fee_basis_points").notNull(),
    feeFlatAmount: bigint("fee_flat_amount", { mode: "number" }).notNull(),
    // The gross the fee was computed against, so a row is auditable without reading the payment.
    grossAmount: bigint("gross_amount", { mode: "number" }).notNull(),
    // Mandatory on `reversed` (CHECK below): a fee walked back without a stated why is the one
    // thing an auditor cannot reconstruct later.
    reason: text("reason"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.paymentId],
      foreignColumns: [financePayments.id],
      name: "finance_fee_accruals_payment_id_fk",
    }),
    foreignKey({
      columns: [table.owingInstitutionId],
      foreignColumns: [institutions.id],
      name: "finance_fee_accruals_owing_institution_id_fk",
    }),
    foreignKey({
      columns: [table.feeRuleId],
      foreignColumns: [financeFeeRules.id],
      name: "finance_fee_accruals_fee_rule_id_fk",
    }),
    // EXACTLY ONE accrual per payment, enforced by Postgres rather than by a service that reads
    // first and writes second.
    uniqueIndex("finance_fee_accruals_payment_accrued_unique_idx")
      .on(table.paymentId)
      .where(sql`${table.entryType} = 'accrued'`),
    // EXACTLY ONE reversal per payment, for a reason that is about direction rather than tidiness.
    // A reversal negates the accrued amount exactly, so with both arms capped at one row the signed
    // SUM of a payment's rows can only be the fee or zero. Leaving this arm unbounded lets repeated
    // reversals drive that sum NEGATIVE, and a negative total reads as the platform owing the
    // institution money, which is the custody direction DEC-0130 forbids the platform to be in.
    //
    // The cost is real and accepted: a fee is now charge-once, reverse-once, terminal. Correcting a
    // reversal is not expressible and would need a decision about what a second correction means
    // before it could be, which is a better place to be than a table that can silently go negative.
    uniqueIndex("finance_fee_accruals_payment_reversed_unique_idx")
      .on(table.paymentId)
      .where(sql`${table.entryType} = 'reversed'`),
    index("finance_fee_accruals_owing_institution_id_idx").on(table.owingInstitutionId),
    check("finance_fee_accruals_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      "finance_fee_accruals_amount_sign_chk",
      sql`(${table.entryType} = 'accrued' AND ${table.amount} >= 0) OR (${table.entryType} = 'reversed' AND ${table.amount} <= 0)`,
    ),
    check(
      "finance_fee_accruals_reason_required_chk",
      sql`${table.entryType} <> 'reversed' OR (${table.reason} IS NOT NULL AND btrim(${table.reason}) <> '')`,
    ),
    check(
      "finance_fee_accruals_fee_snapshot_chk",
      sql`${table.feeBasisPoints} >= 0 AND ${table.feeBasisPoints} <= 10000 AND ${table.feeFlatAmount} >= 0 AND ${table.grossAmount} >= 0`,
    ),
  ],
);

// The bukti transfer: a candidate's evidence that they sent the money, and the organiser's review
// of it. ONE row per payment, reopened in place through the DEC-0115 revision loop rather than
// stacked as new rows, so `rejection_reason` survives the reopen and the reviewer of attempt two
// can read what attempt one was refused for.
//
// NOT part of the append-only ledger, and deliberately so. This row carries a REVIEW STATUS that
// transitions (pending_review → verified / rejected → pending_review …); the money facts live in
// finance_payments and finance_payment_events, which do not move. Its status changes are the one
// mutation in the finance domain, made through an optimistic CAS on the status column.
//
// RETENTION: a sent bukti transfer is FINANCIAL EVIDENCE AND IS NEVER PURGED, at any age. The
// competition-scoped retention sweep must never reach it. The daily job deletes only an uploaded
// file that neither this table nor the attempts table names. See the assertion in
// finance-retention-exclusion.test.ts, which fails if any other module of the job's purge surface
// names the object prefix, or if any module of it deletes from a finance table.
export const financeManualPaymentProofs = pgTable(
  "finance_manual_payment_proofs",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    paymentId: text("payment_id").notNull(),
    // Scope carried on the row so every organiser-side read filters in the query rather than
    // trusting the caller to filter afterwards.
    competitionId: text("competition_id").notNull(),
    submittedByUserId: text("submitted_by_user_id").notNull(),
    status: financeManualProofStatusEnum("status").notNull().default("pending_review"),
    // --- file metadata, the DEC-0125/0126 hardened shape ---
    r2Key: text("r2_key").notNull(),
    originalFileName: text("original_file_name").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    reviewerUserId: text("reviewer_user_id"),
    // Retained across a reopen, never cleared on resubmission.
    rejectionReason: text("rejection_reason"),
    // Whether the candidate may resubmit after a rejection. ORGANISER-CONTROLLED, default allowed,
    // and enforced in the reopen CAS rather than by hiding a control. A bar that only exists in
    // the UI is not a bar.
    resubmissionAllowed: boolean("resubmission_allowed").notNull().default(true),
    resubmissionCount: integer("resubmission_count").notNull().default(0),
    submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    reviewedAt: timestamp("reviewed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.paymentId],
      foreignColumns: [financePayments.id],
      name: "finance_manual_payment_proofs_payment_id_fk",
    }),
    foreignKey({
      columns: [table.competitionId],
      foreignColumns: [competitions.id],
      name: "finance_manual_payment_proofs_competition_id_fk",
    }),
    foreignKey({
      columns: [table.submittedByUserId],
      foreignColumns: [users.id],
      name: "finance_manual_payment_proofs_submitted_by_user_id_fk",
    }),
    foreignKey({
      columns: [table.reviewerUserId],
      foreignColumns: [users.id],
      name: "finance_manual_payment_proofs_reviewer_user_id_fk",
    }),
    // One proof per payment. The revision loop reopens THIS row; it never inserts a second.
    uniqueIndex("finance_manual_payment_proofs_payment_unique_idx").on(table.paymentId),
    // Serves the payment-in-flight predicate and the organiser review queue in one shape.
    index("finance_manual_payment_proofs_competition_status_idx").on(
      table.competitionId,
      table.status,
    ),
    check(
      "finance_manual_payment_proofs_rejection_reason_chk",
      sql`${table.status} <> 'rejected' OR (${table.rejectionReason} IS NOT NULL AND btrim(${table.rejectionReason}) <> '')`,
    ),
    check(
      "finance_manual_payment_proofs_reviewed_chk",
      sql`${table.status} IN ('pending_review') OR ${table.reviewedAt} IS NOT NULL`,
    ),
    check("finance_manual_payment_proofs_file_size_chk", sql`${table.fileSizeBytes} > 0`),
    check(
      "finance_manual_payment_proofs_resubmission_count_chk",
      sql`${table.resubmissionCount} >= 0`,
    ),
  ],
);

// Where an institution wants to be paid on the manual lane. INSTITUTION-LEVEL and reused across
// every competition it runs. There is deliberately no per-competition override, because an
// organiser maintaining N copies of one bank account is how a stale account number ends up
// collecting nobody's money.
//
// The platform never holds these funds (DEC-0130); this is the institution's own account, shown
// to a payer so they can transfer to it directly.
export const institutionPaymentInstructions = pgTable(
  "institution_payment_instructions",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id").notNull(),
    bankName: text("bank_name"),
    accountNumber: text("account_number"),
    accountHolderName: text("account_holder_name"),
    // R2 key of an uploaded QRIS image, when the institution offers one.
    qrisR2Key: text("qris_r2_key"),
    // Free-text notes shown alongside the account details ("cantumkan nama tim di berita acara").
    instructionsNote: text("instructions_note"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Named explicitly for the same reason the finance foreign keys are: Drizzle's generated name
    // concatenates both table names and lands at 66 characters here, which Postgres truncates
    // silently at 63, leaving the live constraint name permanently different from the one this
    // file appears to declare.
    foreignKey({
      columns: [table.institutionId],
      foreignColumns: [institutions.id],
      name: "institution_payment_instructions_institution_id_fk",
    }).onDelete("cascade"),
    uniqueIndex("institution_payment_instructions_institution_unique_idx").on(table.institutionId),
    // A row that names neither a bank account nor a QRIS tells a payer nothing, so it must not
    // exist: an institution with no instructions has no row, which is a state the reader already
    // handles. A bank account needs all three parts to be usable.
    check(
      "institution_payment_instructions_payable_chk",
      sql`${table.qrisR2Key} IS NOT NULL OR (${table.bankName} IS NOT NULL AND ${table.accountNumber} IS NOT NULL AND ${table.accountHolderName} IS NOT NULL)`,
    ),
  ],
);

// The append-only ledger. INSERT ONLY: no service function updates or deletes a row here, and a
// test asserts that no such function exists. The payment FK carries no ON DELETE action, so
// deleting a payment that has events is refused and an event can never be orphaned.
export const financePaymentEvents = pgTable(
  "finance_payment_events",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    paymentId: text("payment_id").notNull(),
    eventType: financePaymentEventTypeEnum("event_type").notNull(),
    // When it happened, per the source of truth (a gateway callback carries its own instant).
    occurredAt: timestamp("occurred_at", { mode: "date", withTimezone: true }).notNull(),
    // When we wrote it down. Distinct from occurred_at because the gap between the two is itself
    // diagnostic — a webhook replayed hours late is a different situation from one handled live.
    recordedAt: timestamp("recorded_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    // Monetary events carry both; non-monetary events carry neither (CHECK enforces the pairing).
    amount: bigint("amount", { mode: "number" }),
    currency: text("currency"),
    actorType: financePaymentEventActorEnum("actor_type").notNull(),
    actorUserId: text("actor_user_id"),
    // Required for a refund, a correction and a reprice.
    reason: text("reason"),
    metadata: jsonb("metadata"),
    // The replay guard, enforced by the unique index below — NOT by a read-then-insert check,
    // which cannot close the race it appears to close.
    idempotencyKey: text("idempotency_key").notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.paymentId],
      foreignColumns: [financePayments.id],
      name: "finance_payment_events_payment_id_fk",
    }),
    foreignKey({
      columns: [table.actorUserId],
      foreignColumns: [users.id],
      name: "finance_payment_events_actor_user_id_fk",
    }),
    uniqueIndex("finance_payment_events_idempotency_key_idx").on(table.idempotencyKey),
    // The fold's read path: every event for one payment, in canonical order.
    index("finance_payment_events_payment_occurred_idx").on(table.paymentId, table.occurredAt),
    // event_type is read as text in the two checks below: a database built from no migration adds
    // repriced in the run that adds them, and Postgres refuses an enum value in that run (DEC-0330).
    check(
      "finance_payment_events_amount_currency_chk",
      sql`((${table.amount} IS NULL AND ${table.currency} IS NULL) OR (${table.amount} IS NOT NULL AND ${table.currency} IS NOT NULL AND ${table.currency} ~ '^[A-Z]{3}$')) AND (${table.eventType}::text <> 'repriced' OR ${table.amount} IS NOT NULL)`,
    ),
    // Only a correction may be negative — it is the only way an append-only table can walk back an
    // over-recorded figure.
    check(
      "finance_payment_events_amount_sign_chk",
      sql`${table.amount} IS NULL OR ${table.amount} >= 0 OR ${table.eventType} = 'corrected'`,
    ),
    check(
      "finance_payment_events_reason_required_chk",
      sql`${table.eventType}::text NOT IN ('refunded', 'corrected', 'repriced') OR (${table.reason} IS NOT NULL AND btrim(${table.reason}) <> '')`,
    ),
    // A named human is required for, and only for, a 'user' event.
    check(
      "finance_payment_events_actor_chk",
      sql`(${table.actorType} = 'user' AND ${table.actorUserId} IS NOT NULL) OR (${table.actorType} <> 'user' AND ${table.actorUserId} IS NULL)`,
    ),
  ],
);

// WHAT THE PAYER WAS TOLD, frozen at the moment their payment was created.
//
// The same reasoning that puts `due_at` on the payment rather than joining to the competition: bank
// details that change after a candidate has been told where to send money leave that candidate
// holding instructions the platform no longer displays anywhere, and under the rule that the
// platform never touches the funds, this snapshot is the only record of where it told them to send
// it. A join would answer with today's account number and quietly rewrite history.
//
// A SEPARATE TABLE rather than columns on `finance_payments`, for two reasons. The value is
// compound (five fields) and the ledger table is append-only, so a snapshot that had to be
// written alongside a payment would either widen that table by five nullable columns or require a
// backfill for rows that predate it. An empty side table needs neither.
//
// Written in the SAME TRANSACTION as the payment it belongs to. Nothing enforces that at the
// schema level (a payment row is legal without one, which is what makes the table addable at all);
// the writer is the enforcement, and a test proves the two are inseparable.
export const financePaymentInstructionSnapshots = pgTable(
  "finance_payment_instruction_snapshots",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    paymentId: text("payment_id").notNull(),
    bankName: text("bank_name"),
    accountNumber: text("account_number"),
    accountHolderName: text("account_holder_name"),
    qrisR2Key: text("qris_r2_key"),
    instructionsNote: text("instructions_note"),
    capturedAt: timestamp("captured_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.paymentId],
      foreignColumns: [financePayments.id],
      name: "finance_payment_instruction_snapshots_payment_id_fk",
    }),
    // One snapshot per payment. A second would mean the payer was told two different things.
    uniqueIndex("finance_payment_instruction_snapshots_payment_unique_idx").on(table.paymentId),
    // THE SAME DISJUNCTION the source row is held to, restated rather than referenced. An
    // institution may publish a QRIS and no bank account at all, so the bank columns cannot be
    // NOT NULL, but a snapshot naming neither channel tells a payer nothing, which is the state
    // this refuses. Copying the constraint is what stops the snapshot being weaker than the row it
    // was taken from.
    check(
      "finance_payment_instruction_snapshots_payable_chk",
      sql`${table.qrisR2Key} IS NOT NULL OR (${table.bankName} IS NOT NULL AND ${table.accountNumber} IS NOT NULL AND ${table.accountHolderName} IS NOT NULL)`,
    ),
  ],
);

// EVERY VERDICT EVER RENDERED on a bukti transfer, one row per closed attempt.
//
// The live proof row holds ONE attempt, the current one, and a resubmission overwrites its
// `r2_key`, file name, size, content type and `submitted_at` in place. Without this table, the
// first thing a dispute reader sees after a single resubmission is attempt two and no indication
// that attempt one existed. Since the uploaded file is the platform's only artifact that money
// moved, losing the earlier ones loses the evidence itself.
//
// APPEND-ONLY, and written at the moment an attempt CLOSES rather than when it opens. A row
// inserted at submission would have to be updated later to carry its verdict, and an update is
// exactly what this table may not take. So: attempts 1..N-1 live here with their outcomes, and the
// open attempt N is the live proof row. The two together are the complete history, with no row
// ever moving.
//
// The prior `r2_key` values stay referenced from here, which is also what stops them becoming
// orphaned objects when a resubmission replaces the live pointer. The daily clean-up leaves every
// file a row names, so nothing deletes them.
export const financeManualPaymentProofAttempts = pgTable(
  "finance_manual_payment_proof_attempts",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    proofId: text("proof_id").notNull(),
    // The attempt's OWN record of the scope it closed in, so the history stays readable without the
    // live proof row, the same reason `r2_key` is kept here. No reader filters on either column
    // today: both the dispute view and the organiser queue reach attempts by `proof_id`.
    paymentId: text("payment_id").notNull(),
    competitionId: text("competition_id").notNull(),
    // The value `resubmission_count` held while this attempt was open. Attempt 0 is the first
    // submission, matching the counter's own base.
    attemptNumber: integer("attempt_number").notNull(),
    submittedByUserId: text("submitted_by_user_id").notNull(),
    r2Key: text("r2_key").notNull(),
    originalFileName: text("original_file_name").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    contentType: text("content_type").notNull(),
    submittedAt: timestamp("submitted_at", { mode: "date", withTimezone: true }).notNull(),
    // Reuses the proof status enum rather than declaring a second one: a verdict IS the status the
    // attempt closed in. Constrained below to the three closing values, so `pending_review` (an
    // attempt that has not closed and therefore has no row here) cannot be written.
    verdict: financeManualProofStatusEnum("verdict").notNull(),
    verdictReason: text("verdict_reason"),
    reviewerUserId: text("reviewer_user_id").notNull(),
    reviewedAt: timestamp("reviewed_at", { mode: "date", withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.proofId],
      foreignColumns: [financeManualPaymentProofs.id],
      name: "finance_manual_payment_proof_attempts_proof_id_fk",
    }),
    foreignKey({
      columns: [table.paymentId],
      foreignColumns: [financePayments.id],
      name: "finance_manual_payment_proof_attempts_payment_id_fk",
    }),
    foreignKey({
      columns: [table.competitionId],
      foreignColumns: [competitions.id],
      name: "finance_manual_payment_proof_attempts_competition_id_fk",
    }),
    foreignKey({
      columns: [table.submittedByUserId],
      foreignColumns: [users.id],
      name: "finance_manual_payment_proof_attempts_submitted_by_user_id_fk",
    }),
    foreignKey({
      columns: [table.reviewerUserId],
      foreignColumns: [users.id],
      name: "finance_manual_payment_proof_attempts_reviewer_user_id_fk",
    }),
    // ONE VERDICT PER ATTEMPT. Each attempt closes through a compare-and-set out of
    // `pending_review`, so a second row for the same attempt could only come from a replayed write;
    // this index is what turns that into a refusal rather than a duplicated history entry.
    uniqueIndex("finance_manual_payment_proof_attempts_attempt_unique_idx").on(
      table.proofId,
      table.attemptNumber,
    ),
    check(
      "finance_manual_payment_proof_attempts_verdict_chk",
      sql`${table.verdict} IN ('verified', 'rejected', 'voided')`,
    ),
    check(
      "finance_manual_payment_proof_attempts_attempt_number_chk",
      sql`${table.attemptNumber} >= 0`,
    ),
    check("finance_manual_payment_proof_attempts_file_size_chk", sql`${table.fileSizeBytes} > 0`),
    // A refusal with no stated reason is not reviewable after the fact. Verification needs none:
    // accepting a transfer says everything it has to say.
    check(
      "finance_manual_payment_proof_attempts_reason_chk",
      sql`${table.verdict} = 'verified' OR (${table.verdictReason} IS NOT NULL AND btrim(${table.verdictReason}) <> '')`,
    ),
  ],
);

// THE ORGANISER SAW THE PLATFORM'S RATE BEFORE THEY CHARGED ANYBODY, recorded once per act of
// enabling a fee.
//
// Append-only, and a table rather than a pair of columns on `competitions`, because re-enabling or
// repricing produces a NEW acknowledgement and the sequence is the evidence. A column would hold
// only the most recent one, which is the wrong one in the case that matters: an organiser disputing
// a bill is disputing the rate in force when the fee they are being billed for was switched on.
//
// The resolved terms are copied in rather than joined to the rule, for the same reason the payment
// snapshots its own fee terms. A rule edited afterwards would otherwise rewrite what the organiser
// is recorded as having agreed to.
export const financeFeeDisclosureAcknowledgements = pgTable(
  "finance_fee_disclosure_acknowledgements",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    competitionId: text("competition_id").notNull(),
    categoryId: text("category_id"),
    // Who is billed. Carried explicitly so a statement of fees owed can be assembled without
    // walking back through the competition, which may have moved or been deleted.
    institutionId: text("institution_id").notNull(),
    acknowledgedByUserId: text("acknowledged_by_user_id").notNull(),
    // DEC-0337: the default is dropped by LAUNCH-D739.
    acknowledgedByRole: institutionMembershipRoleEnum("acknowledged_by_role")
      .notNull()
      .default("institution_owner"),
    // Empty means that the row is older than the column or that the page named no language.
    acknowledgedLanguage: appLanguageEnum("acknowledged_language"),
    // --- the rule in force, and the terms it resolved to at this instant ---
    feeRuleId: text("fee_rule_id").notNull(),
    feeBasisPoints: integer("fee_basis_points").notNull(),
    feeFlatAmount: bigint("fee_flat_amount", { mode: "number" }).notNull(),
    // --- the price being enabled, which is what the terms above will be applied to ---
    feeAmount: bigint("fee_amount", { mode: "number" }).notNull(),
    feeCurrency: text("fee_currency").notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    wavePosition: smallint("wave_position"),
  },
  (table) => [
    foreignKey({
      columns: [table.competitionId],
      foreignColumns: [competitions.id],
      name: "finance_fee_disclosure_acknowledgements_competition_id_fk",
    }),
    foreignKey({
      columns: [table.institutionId],
      foreignColumns: [institutions.id],
      name: "finance_fee_disclosure_acknowledgements_institution_id_fk",
    }),
    foreignKey({
      columns: [table.acknowledgedByUserId],
      foreignColumns: [users.id],
      name: "finance_fee_disclosure_acknowledgements_user_id_fk",
    }),
    foreignKey({
      columns: [table.feeRuleId],
      foreignColumns: [financeFeeRules.id],
      name: "finance_fee_disclosure_acknowledgements_fee_rule_id_fk",
    }),
    // NO unique index, deliberately. Repeated acknowledgements are the expected shape, one per act
    // of enabling a price, and collapsing them to the latest is exactly the loss this table exists
    // to prevent.
    foreignKey({
      columns: [table.competitionId, table.categoryId],
      foreignColumns: [competitionCategories.competitionId, competitionCategories.id],
      name: "finance_fee_disclosure_acknowledgements_category_fk",
    }).onDelete("no action"),
    index("finance_fee_disclosure_acknowledgements_competition_id_idx").on(table.competitionId),
    index("finance_fee_disclosure_acknowledgements_category_id_idx").on(table.categoryId),
    index("finance_fee_disclosure_acknowledgements_institution_id_idx").on(table.institutionId),
    // An acknowledgement is only meaningful against a price actually being charged. Disclosing a
    // rate while setting a competition back to free would record consent to a bill nobody incurs.
    check("finance_fee_disclosure_acknowledgements_fee_amount_chk", sql`${table.feeAmount} > 0`),
    check(
      "finance_fee_disclosure_acknowledgements_fee_terms_chk",
      sql`${table.feeBasisPoints} >= 0 AND ${table.feeFlatAmount} >= 0`,
    ),
    check(
      "finance_fee_disclosure_acknowledgements_currency_shape_chk",
      sql`${table.feeCurrency} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "finance_fee_disclosure_acknowledgements_wave_position_chk",
      sql`${table.wavePosition} IS NULL OR ${table.wavePosition} BETWEEN 0 AND 4`,
    ),
    check(
      "finance_fee_disclosure_acknowledgements_role_chk",
      sql`${table.acknowledgedByRole} IN ('institution_owner', 'institution_staff')`,
    ),
  ],
);

// A row is the fee terms one wave was shown at for the publish press of the owner or a staff
// member that opened the host check. It is compared exactly with the terms in force when staff
// approval publishes the draft.
export const hostCheckFeeConsents = pgTable(
  "host_check_fee_consents",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    checkId: text("check_id")
      .notNull()
      .references(() => recruiterVerificationSubmissions.id, { onDelete: "cascade" }),
    competitionId: text("competition_id").notNull(),
    categoryId: text("category_id").notNull(),
    wavePosition: smallint("wave_position").notNull(),
    feeRuleId: text("fee_rule_id")
      .notNull()
      .references(() => financeFeeRules.id),
    feeBasisPoints: integer("fee_basis_points").notNull(),
    feeFlatAmount: bigint("fee_flat_amount", { mode: "number" }).notNull(),
    feeAmount: bigint("fee_amount", { mode: "number" }).notNull(),
    consentedByUserId: text("consented_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // DEC-0337: the default is dropped by LAUNCH-D739.
    consentedByRole: institutionMembershipRoleEnum("consented_by_role")
      .notNull()
      .default("institution_owner"),
    consentedLanguage: appLanguageEnum("consented_language"),
    consentedAt: timestamp("consented_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.competitionId, table.categoryId],
      foreignColumns: [competitionCategories.competitionId, competitionCategories.id],
      name: "host_check_fee_consents_category_fk",
    }).onDelete("cascade"),
    uniqueIndex("host_check_fee_consents_check_category_wave_unique_idx").on(
      table.checkId,
      table.categoryId,
      table.wavePosition,
    ),
    index("host_check_fee_consents_check_id_idx").on(table.checkId),
    check("host_check_fee_consents_wave_position_chk", sql`${table.wavePosition} BETWEEN 0 AND 4`),
    check("host_check_fee_consents_fee_amount_chk", sql`${table.feeAmount} > 0`),
    check(
      "host_check_fee_consents_consented_by_role_chk",
      sql`${table.consentedByRole} IN ('institution_owner', 'institution_staff')`,
    ),
  ],
);

// One row per institution and fee rule: an owner or a staff member agreed that this rule may price
// the institution's paid registrations (FINANCE-D56, DEC-0337). The terms are copied in, so the row
// still says what was agreed if the rule is ever read differently. Rows are only inserted.
export const financeFeeRuleConsents = pgTable(
  "finance_fee_rule_consents",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id),
    feeRuleId: text("fee_rule_id")
      .notNull()
      .references(() => financeFeeRules.id),
    consentedByUserId: text("consented_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    consentedByRole: institutionMembershipRoleEnum("consented_by_role").notNull(),
    consentedLanguage: appLanguageEnum("consented_language"),
    feeBasisPoints: integer("fee_basis_points").notNull(),
    feeFlatAmount: bigint("fee_flat_amount", { mode: "number" }).notNull(),
    minimumFeeAmount: bigint("minimum_fee_amount", { mode: "number" }),
    maximumFeeAmount: bigint("maximum_fee_amount", { mode: "number" }),
    currency: text("currency").notNull(),
    consentedAt: timestamp("consented_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("finance_fee_rule_consents_institution_rule_unique_idx").on(
      table.institutionId,
      table.feeRuleId,
    ),
    index("finance_fee_rule_consents_fee_rule_id_idx").on(table.feeRuleId),
    check(
      "finance_fee_rule_consents_role_chk",
      sql`${table.consentedByRole} IN ('institution_owner', 'institution_staff')`,
    ),
    check("finance_fee_rule_consents_currency_chk", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  ],
);

// One row per cancelled fee rule: finance_ops withdrew a scheduled rule before its start
// (FINANCE-D56). The finance tables are append-only (DEC-0133), so a cancel is a row of its own
// and never an edit of the rule. The key refuses a second cancel of the same rule.
export const financeFeeRuleCancellations = pgTable("finance_fee_rule_cancellations", {
  feeRuleId: text("fee_rule_id")
    .primaryKey()
    .references(() => financeFeeRules.id),
  cancelledByUserId: text("cancelled_by_user_id")
    .notNull()
    .references(() => users.id),
  cancelledAt: timestamp("cancelled_at", { mode: "date", withTimezone: true })
    .defaultNow()
    .notNull(),
});

// One row per fee rule, institution and kind of notice: the notice job told the institution's
// owners and staff, and wrote this row in the transaction of their inbox rows (FINANCE-D56). The
// key lets one job per rule, institution and kind write it, so an institution is told once. Rows
// are only inserted (DEC-0133).
export const financeFeeRuleNotices = pgTable(
  "finance_fee_rule_notices",
  {
    feeRuleId: text("fee_rule_id")
      .notNull()
      .references(() => financeFeeRules.id),
    institutionId: text("institution_id")
      .notNull()
      .references(() => institutions.id),
    kind: text("kind").notNull(),
    sentAt: timestamp("sent_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.feeRuleId, table.institutionId, table.kind] }),
    check("finance_fee_rule_notices_kind_chk", sql`${table.kind} IN ('scheduled', 'cancelled')`),
  ],
);

export type FinanceFeeRuleRecord = typeof financeFeeRules.$inferSelect;
export type FinanceFeeRuleConsentRecord = typeof financeFeeRuleConsents.$inferSelect;
export type FinancePaymentRecord = typeof financePayments.$inferSelect;
export type FinancePaymentEventRecord = typeof financePaymentEvents.$inferSelect;
export type FinanceFeeAccrualRecord = typeof financeFeeAccruals.$inferSelect;
export type FinanceManualPaymentProofRecord = typeof financeManualPaymentProofs.$inferSelect;
export type InstitutionPaymentInstructionsRecord =
  typeof institutionPaymentInstructions.$inferSelect;

// ---------------------------------------------------------------------------------------------
// Platform-ops MFA. One verified TOTP factor per account and its ten
// single-use recovery codes. `platform_ops` / `finance_ops` sign in through the existing
// providers unchanged; this is the SECOND gate, checked at the two authorization choke points
// (`assertSessionRole`, `requireRolePage`), never per-route.
// ---------------------------------------------------------------------------------------------

// One row per account, at most. `verified_at` is NULL for a factor mid-enrolment (the operator has
// scanned the QR but not yet confirmed a code) and non-null once confirmed — the row is created at
// the START of enrolment so the one-factor-per-user unique index can refuse a second concurrent
// enrolment attempt, not only a second confirmed factor. The secret is AES-256-GCM at rest
// (`mfa-encryption.ts`); `secret_iv` and `secret_auth_tag` are stored alongside the ciphertext
// because GCM needs both to decrypt and to prove the ciphertext was not tampered with.
// `last_used_step` is the replay guard: a code valid inside its own 30s window must not be
// accepted twice, so a successful verification never accepts a step at or below this one.
// `failed_attempt_count` / `locked_until` are shared between a TOTP challenge and a recovery-code
// attempt against the SAME factor — both are "prove you are the operator" attempts, and a database
// counter (not the fail-open Redis limiter) is what makes lockout hold during a Redis outage.
export const mfaFactors = pgTable(
  "mfa_factors",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    encryptedSecret: text("encrypted_secret").notNull(),
    secretIv: text("secret_iv").notNull(),
    secretAuthTag: text("secret_auth_tag").notNull(),
    verifiedAt: timestamp("verified_at", { mode: "date", withTimezone: true }),
    lastUsedStep: bigint("last_used_step", { mode: "number" }),
    failedAttemptCount: integer("failed_attempt_count").notNull().default(0),
    lockedUntil: timestamp("locked_until", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("mfa_factors_user_id_unique_idx").on(table.userId),
    check("mfa_factors_failed_attempt_count_chk", sql`${table.failedAttemptCount} >= 0`),
  ],
);

// Ten single-use codes minted when enrolment is CONFIRMED (not at QR-display time — an abandoned
// enrolment never gets codes it cannot use). Looked up by hash, not by a slow KDF: a recovery code
// is high-entropy (128+ bits) and generated by us, not chosen by a human, so there is no low-entropy
// guessing surface a bcrypt-class hash would be defending against — a plain SHA-256 lookup index is
// both correct and O(1). `code_hash` is globally unique (not scoped to user_id) purely because the
// codes are drawn from a large random space and a collision would only ever indicate a generation
// bug worth surfacing loudly rather than silently overwriting.
export const mfaRecoveryCodes = pgTable(
  "mfa_recovery_codes",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("mfa_recovery_codes_user_id_idx").on(table.userId),
    uniqueIndex("mfa_recovery_codes_code_hash_unique_idx").on(table.codeHash),
  ],
);

export type MfaFactorRecord = typeof mfaFactors.$inferSelect;
export type MfaRecoveryCodeRecord = typeof mfaRecoveryCodes.$inferSelect;

export const connectedAppScopeEnum = pgEnum("connected_app_scope", [
  "repost_details",
  "competitions_view",
]);

export const connectedAppEndReasonEnum = pgEnum("connected_app_end_reason", [
  "disconnected",
  "token_reused",
  "code_reused",
]);

export const connectedAppTokenKindEnum = pgEnum("connected_app_token_kind", ["access", "refresh"]);

export const connectedAppCallOutcomeEnum = pgEnum("connected_app_call_outcome", [
  "answered",
  "refused",
  "failed",
]);

// One row for each time a person allowed an outside app, such as Claude, to act for them. The row
// stays after it ended, so that a token of an ended grant is recognised and refused.
// session_signed_in_at is the sign-in the person allowed it from, so that revoking that session
// also stops the app.
export const connectedAppGrants = pgTable(
  "connected_app_grants",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    scopes: connectedAppScopeEnum("scopes").array().notNull(),
    sessionSignedInAt: timestamp("session_signed_in_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
    lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
    endedAt: timestamp("ended_at", { mode: "date", withTimezone: true }),
    endedReason: connectedAppEndReasonEnum("ended_reason"),
  },
  (table) => [
    check(
      "connected_app_grants_scopes_chk",
      sql`cardinality(${table.scopes}) > 0 AND array_position(${table.scopes}, NULL) IS NULL`,
    ),
    check(
      "connected_app_grants_ended_chk",
      sql`(${table.endedAt} IS NULL) = (${table.endedReason} IS NULL)`,
    ),
    index("connected_app_grants_user_id_idx").on(table.userId),
  ],
);

// The one-time code that an app exchanges for its first tokens. Only the hash is stored.
export const connectedAppCodes = pgTable(
  "connected_app_codes",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    grantId: text("grant_id")
      .notNull()
      .references(() => connectedAppGrants.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("connected_app_codes_code_hash_unique_idx").on(table.codeHash),
    index("connected_app_codes_grant_id_idx").on(table.grantId),
    index("connected_app_codes_expires_at_idx").on(table.expiresAt),
  ],
);

// Access and refresh tokens, stored as hashes only. A used or superseded refresh token stays until
// it expires, because a second use of it is how a stolen one is noticed.
export const connectedAppTokens = pgTable(
  "connected_app_tokens",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    grantId: text("grant_id")
      .notNull()
      .references(() => connectedAppGrants.id, { onDelete: "cascade" }),
    kind: connectedAppTokenKindEnum("kind").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { mode: "date", withTimezone: true }),
    leewayUsedAt: timestamp("leeway_used_at", { mode: "date", withTimezone: true }),
    supersededAt: timestamp("superseded_at", { mode: "date", withTimezone: true }),
    // The refresh token this one was made from. It references nothing, because that token is deleted at
    // its own expiry.
    rotatedFromId: text("rotated_from_id"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "connected_app_tokens_refresh_only_chk",
      sql`${table.kind} = 'refresh' OR (${table.consumedAt} IS NULL AND ${table.leewayUsedAt} IS NULL AND ${table.supersededAt} IS NULL)`,
    ),
    check(
      "connected_app_tokens_leeway_chk",
      sql`${table.leewayUsedAt} IS NULL OR ${table.consumedAt} IS NOT NULL`,
    ),
    check(
      "connected_app_tokens_used_or_superseded_chk",
      sql`${table.consumedAt} IS NULL OR ${table.supersededAt} IS NULL`,
    ),
    uniqueIndex("connected_app_tokens_token_hash_unique_idx").on(table.tokenHash),
    index("connected_app_tokens_grant_id_idx").on(table.grantId),
    index("connected_app_tokens_expires_at_idx").on(table.expiresAt),
  ],
);

// Which tool an app called for a person, and how it ended. It holds no input and no answer.
export const connectedAppCalls = pgTable(
  "connected_app_calls",
  {
    id: text("id")
      .primaryKey()
      .default(sql`gen_random_uuid()::text`),
    grantId: text("grant_id")
      .notNull()
      .references(() => connectedAppGrants.id, { onDelete: "cascade" }),
    tool: text("tool").notNull(),
    outcome: connectedAppCallOutcomeEnum("outcome").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("connected_app_calls_grant_id_idx").on(table.grantId),
    index("connected_app_calls_created_at_idx").on(table.createdAt),
  ],
);

export type ConnectedAppGrantRecord = typeof connectedAppGrants.$inferSelect;
export type ConnectedAppCodeRecord = typeof connectedAppCodes.$inferSelect;
export type ConnectedAppTokenRecord = typeof connectedAppTokens.$inferSelect;
export type ConnectedAppCallRecord = typeof connectedAppCalls.$inferSelect;

// Non-domain bootstrap table for validating migration workflow only.
export const infrastructureProbe = pgTable("infrastructure_probe", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
