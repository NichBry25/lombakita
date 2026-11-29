/**
 * The operator accounts, and the acts only an operator can perform on the testing matrix.
 *
 * SPLIT OUT OF THE MATRIX SEED, the way the money lane was, because the boundary has to live in the
 * module graph rather than in a flag: the default `npm run db:reset` path cannot create what it
 * does not import. Two facts decide it. The repository is public, so anything committed here is
 * known to everyone; and NO PRODUCT PATH CREATES A `platform_ops` OR `finance_ops` ACCOUNT
 * (`registerUserWithCredentials` accepts `candidate` and `recruiter` only, there is no operator
 * invitation flow, and no endpoint grants either role), so the account rows below are a raw
 * insert by necessity and not a routing gap. That absence is LAUNCH-D47's root and Block C2's
 * question.
 *
 * WHAT IS NOT COMMITTED. The password is the published seed password. The second factor is not:
 * each run enrols every factor through the production enrolment path, which mints a fresh secret,
 * so nothing in this file or in git is a usable second factor for any account this file creates.
 * The secrets a run minted are written to a git-ignored local file for the testing lane and the
 * operator running the Stage 9 checklist.
 *
 * WHAT TRAVELS A PRODUCTION PATH. The MFA factors (`startMfaEnrolment` → `confirmMfaEnrolment`,
 * which also mints recovery codes and writes `mfa.enrolled`), the two host check decisions
 * (`decideHostCheck`, which on approval is what elevates a host's tier and writes
 * `host_check.approved`, one story in the audit log rather than two), and the freeze fixtures
 * (`performOperatorFreezes`: the reports, the freezes, the lift, the fraud cancellation, and the
 * suspension that a matrix re-run lifts and this seed puts back). The raw writes are the account
 * rows and the factor reset that makes re-enrolment possible.
 */
import type { Sql } from "postgres";
import type { HostCheckDecisionInput } from "@/server/host-trust/host-check-decision-service";
import type { createCompetitionReport } from "@/server/competitions/competition-report-service";
import type {
  cancelCompetitionForFraud,
  freezeCompetition,
  liftCompetitionFreeze,
} from "@/server/competitions/competition-freeze-service";
import type { Database } from "@/server/db/client";
import type { suspendInstitution } from "@/server/moderation/moderation-service";

export type OperatorAccount = {
  id: string;
  name: string;
  email: string;
  role: "platform_ops" | "finance_ops";
  username: string;
  /** Whether a run enrols a verified factor. `seed-user-ops-enrol` stays in enrolment_required. */
  enrolFactor: boolean;
};

export const OPERATOR_ACCOUNTS: readonly OperatorAccount[] = Object.freeze([
  {
    id: "seed-user-ops",
    name: "Ops Seed",
    email: "seed.ops@seed.lombakita.local",
    role: "platform_ops",
    username: "seed_ops",
    enrolFactor: true,
  },
  // The three MFA states an operational account can be in. `seed-user-ops` is the working operator
  // and every /admin surface is reachable once the harness elevates its session; these two sit
  // permanently in the gate as the fixtures for the enrolment and challenge pages themselves.
  {
    id: "seed-user-ops-enrol",
    name: "Ops Belum Enrol",
    email: "seed.ops.enrol@seed.lombakita.local",
    role: "platform_ops",
    username: "seed_ops_enrol",
    enrolFactor: false,
  },
  {
    id: "seed-user-ops-chal",
    name: "Ops Perlu Tantangan",
    email: "seed.ops.chal@seed.lombakita.local",
    role: "platform_ops",
    username: "seed_ops_chal",
    enrolFactor: true,
  },
  // finance_ops: the dispute reader. Distinct from platform_ops on purpose. The two roles reach
  // different shells and neither may reach the other's, which is what the audits assert.
  {
    id: "seed-user-fin",
    name: "Fina Operasional",
    email: "seed.fin@seed.lombakita.local",
    role: "finance_ops",
    username: "seed_fin",
    enrolFactor: true,
  },
]);

/** The operator every audited act in the seeds names as its actor. */
export const OPERATOR_ACTOR_ID = "seed-user-ops";

/** Where a run leaves the secrets it minted, for the testing lane and the Stage 9 operator. */
export const OPERATOR_SECRETS_FILE = "test-artifacts/seed-operator-secrets.json";

export type OperatorSecret = { secretBase32: string; secretHex: string; otpauthUri: string };

/**
 * Writes the account rows. Raw by necessity; see the header.
 *
 * `candidate_verified_at` is the `users_one_verified_role_chk` satisfier only (the migration-0015
 * carve-out) and deliberately no `candidate_profiles` row is written. The role and tier are set on
 * first insert only; nothing here demotes or re-roles an account on a re-run.
 */
export const seedOperatorAccountRows = async (
  sql: Sql,
  passwordHash: string,
  verifiedAt: Date,
): Promise<void> => {
  for (const account of OPERATOR_ACCOUNTS) {
    await sql`
      INSERT INTO users (id, name, email, email_verified, role, username, candidate_verified_at,
        recruiter_verified_at, recruiter_verification_tier)
      VALUES (${account.id}, ${account.name}, ${account.email}, ${verifiedAt}, ${account.role},
        ${account.username}, ${verifiedAt}, ${null}, 'unverified')
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name, email = EXCLUDED.email, username = EXCLUDED.username,
        updated_at = now()
    `;
    await sql`
      INSERT INTO user_password_credentials (user_id, password_hash)
      VALUES (${account.id}, ${passwordHash})
      ON CONFLICT (user_id) DO UPDATE SET password_hash = EXCLUDED.password_hash, updated_at = now()
    `;
    await sql`
      INSERT INTO user_profiles (user_id, display_name, summary, location)
      VALUES (${account.id}, ${account.name}, ${"Akun data uji (seed)."}, ${"Jakarta, Indonesia"})
      ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = now()
    `;
  }

  // Every factor is re-enrolled fresh below, and enrolment refuses an account that already holds a
  // verified one. This also returns `seed-user-ops-enrol` to enrolment_required after a harness
  // run enrolled it through the page it exists to exercise.
  await sql`
    DELETE FROM mfa_factors
    WHERE user_id IN ${sql(OPERATOR_ACCOUNTS.map((account) => account.id))}
  `;
};

export type MfaEnrolmentServices = {
  startMfaEnrolment: (userId: string) => Promise<{ secretBase32: string; otpauthUri: string }>;
  confirmMfaEnrolment: (userId: string, code: string, now: Date) => Promise<unknown>;
  generateTotpCode: (secret: Buffer, atSeconds: number) => string;
  base32Decode: (input: string) => Buffer;
};

/**
 * Enrols a verified factor for each account that carries one, through the production path.
 *
 * The confirmation code is generated from the secret the enrolment just returned, exactly as an
 * authenticator app would. Returns what the operator and the harness need to generate codes later.
 */
export const enrolOperatorFactors = async (
  services: MfaEnrolmentServices,
): Promise<Record<string, OperatorSecret>> => {
  const secrets: Record<string, OperatorSecret> = {};

  for (const account of OPERATOR_ACCOUNTS) {
    if (!account.enrolFactor) {
      continue;
    }

    const started = await services.startMfaEnrolment(account.id);
    const secret = services.base32Decode(started.secretBase32);
    const now = new Date();
    const code = services.generateTotpCode(secret, Math.floor(now.getTime() / 1000));

    await services.confirmMfaEnrolment(account.id, code, now);

    secrets[account.id] = {
      secretBase32: started.secretBase32,
      secretHex: secret.toString("hex"),
      otpauthUri: started.otpauthUri,
    };
  }

  return secrets;
};

export type ReviewService = {
  decideHostCheck: (
    staffUserId: string,
    checkId: string,
    input: HostCheckDecisionInput,
  ) => Promise<unknown>;
};

// The host checks the matrix leaves pending for an operator to decide.
export const OPERATOR_REVIEWS: readonly { submissionId: string; input: HostCheckDecisionInput }[] =
  Object.freeze([
    { submissionId: "seed-rvs-elev", input: { decision: "approve" } },
    {
      submissionId: "seed-rvs-rej",
      input: {
        decision: "turn_down",
        guidelineItem: "kontak-nyata",
        note: "Nomor tidak dapat dihubungi dan dokumen tidak jelas.",
      },
    },
  ]);

/**
 * Decides the two pending host checks as `seed-user-ops`, through the production decision path.
 *
 * Approval is what elevates `seed-user-rec-elev`: the service flips the tier and writes
 * `host_check.approved` in the same transaction. A check an earlier run already closed is left
 * alone; the end state is asserted afterwards either way.
 */
export const performOperatorReviews = async (sql: Sql, services: ReviewService): Promise<void> => {
  for (const review of OPERATOR_REVIEWS) {
    try {
      await services.decideHostCheck(OPERATOR_ACTOR_ID, review.submissionId, review.input);
    } catch (error) {
      if (!isAlreadyReviewed(error)) {
        throw error;
      }
    }
  }

  await assertOperatorReviewsLanded(sql);
};

const isAlreadyReviewed = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "host_check_already_decided";

/**
 * The end state, not the absence of an error. `elevated` gates full-institution creation and
 * competition publishing, so if the approval did not land, the rest of the matrix is silently
 * hollow rather than visibly broken.
 */
const assertOperatorReviewsLanded = async (sql: Sql): Promise<void> => {
  const [state] = await sql<{ tier: string; approved: string; rejected: string }[]>`
    SELECT
      (SELECT recruiter_verification_tier FROM users WHERE id = 'seed-user-rec-elev') AS tier,
      (SELECT status FROM recruiter_verification_submissions WHERE id = 'seed-rvs-elev') AS approved,
      (SELECT status FROM recruiter_verification_submissions WHERE id = 'seed-rvs-rej') AS rejected
  `;

  if (
    state?.tier !== "elevated" ||
    state.approved !== "approved" ||
    state.rejected !== "rejected"
  ) {
    throw new Error(
      `operator reviews did not land: seed-user-rec-elev is "${state?.tier}", seed-rvs-elev is ` +
        `"${state?.approved}", seed-rvs-rej is "${state?.rejected}". Expected elevated / approved / ` +
        "rejected.",
    );
  }
};

export type FreezeServices = {
  db: Database;
  createCompetitionReport: typeof createCompetitionReport;
  freezeCompetition: typeof freezeCompetition;
  liftCompetitionFreeze: typeof liftCompetitionFreeze;
  cancelCompetitionForFraud: typeof cancelCompetitionForFraud;
  suspendInstitution: typeof suspendInstitution;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

type FixtureReport = {
  competitionId: string;
  reporterUserId: string;
  reason: "penipuan" | "informasi_palsu" | "lainnya";
  note: string;
  filedAgoMs: number;
};

const LIVE_REPORT: FixtureReport = {
  competitionId: "seed-comp-upcoming",
  reporterUserId: "seed-user-cand-b",
  reason: "lainnya",
  note: "Tanggal pengumuman di poster berbeda dengan tanggal di halaman ini.",
  filedAgoMs: 0,
};

const FROZEN_REPORT: FixtureReport = {
  competitionId: "seed-comp-frozen",
  reporterUserId: "seed-user-cand-c",
  reason: "penipuan",
  note: "Panitia meminta transfer ke rekening pribadi lewat WhatsApp.",
  filedAgoMs: 9 * DAY_MS,
};

const WAITING_REPORT: FixtureReport = {
  competitionId: "seed-comp-waiting",
  reporterUserId: "seed-user-cand-c",
  reason: "informasi_palsu",
  note: "Hadiah yang tertulis tidak sesuai dengan pengumuman panitia.",
  filedAgoMs: 4 * DAY_MS,
};

const FRAUD_REPORT: FixtureReport = {
  competitionId: "seed-comp-fraud",
  reporterUserId: "seed-user-cand-c",
  reason: "penipuan",
  note: "Panitia meminta kode OTP untuk verifikasi pendaftaran.",
  filedAgoMs: DAY_MS,
};

const CASCADE_COMPETITION_ID = "seed-comp-cascade";
const FRAUD_WORKSPACE_ID = "seed-inst-f";

const FREEZE_FIXTURE_COMPETITION_IDS = [
  LIVE_REPORT.competitionId,
  FROZEN_REPORT.competitionId,
  WAITING_REPORT.competitionId,
  FRAUD_REPORT.competitionId,
  CASCADE_COMPETITION_ID,
];

type FixtureCompetition = {
  id: string;
  frozen_at: Date | null;
  date_check_required_at: Date | null;
  cancelled_at: Date | null;
  cancellation_reason: string | null;
};

type FixtureCompetitions = Map<string, FixtureCompetition>;

const readFixtureCompetitions = async (sql: Sql): Promise<FixtureCompetitions> => {
  const rows = await sql<FixtureCompetition[]>`
    SELECT id, frozen_at, date_check_required_at, cancelled_at, cancellation_reason
    FROM competitions
    WHERE id IN ${sql(FREEZE_FIXTURE_COMPETITION_IDS)}
  `;

  if (rows.length !== FREEZE_FIXTURE_COMPETITION_IDS.length) {
    throw new Error(
      `the testing matrix holds ${rows.length} of the ${FREEZE_FIXTURE_COMPETITION_IDS.length} ` +
        "competitions the freeze fixtures act on. Run `npm run db:seed` (or `npm run db:reset`) first.",
    );
  }

  return new Map(rows.map((row) => [row.id, row]));
};

const fixtureCompetitionOf = (
  competitions: FixtureCompetitions,
  competitionId: string,
): FixtureCompetition => {
  const competition = competitions.get(competitionId);
  if (!competition) throw new Error(`the freeze fixtures read no row for ${competitionId}`);
  return competition;
};

// An account reports a competition once, so a report an earlier run filed is read back.
const ensureFixtureReport = async (
  sql: Sql,
  services: FreezeServices,
  report: FixtureReport,
  now: Date,
): Promise<string> => {
  const [filed] = await sql<{ id: string }[]>`
    SELECT id FROM competition_reports
    WHERE competition_id = ${report.competitionId} AND reporter_user_id = ${report.reporterUserId}
  `;
  if (filed) return filed.id;

  const created = await services.createCompetitionReport(
    report.reporterUserId,
    report.competitionId,
    { reason: report.reason, note: report.note },
    services.db,
    new Date(now.getTime() - report.filedAgoMs),
  );
  return created.id;
};

// Frozen eight days ago, so its decision shows as overdue.
const seedFrozenFixture = async (
  sql: Sql,
  services: FreezeServices,
  competitions: FixtureCompetitions,
  now: Date,
): Promise<void> => {
  const competition = fixtureCompetitionOf(competitions, FROZEN_REPORT.competitionId);
  if (competition.frozen_at !== null) return;

  const reportId = await ensureFixtureReport(sql, services, FROZEN_REPORT, now);
  await services.freezeCompetition(
    OPERATOR_ACTOR_ID,
    FROZEN_REPORT.competitionId,
    {
      reportIds: [reportId],
      guidelineItem: "biaya-jelas",
      note: "Kami memeriksa laporan tentang permintaan transfer di luar halaman pembayaran.",
    },
    services.db,
    new Date(now.getTime() - 8 * DAY_MS),
  );
};

// Frozen three days ago and lifted now, so its registration close, a day ago, fell inside the
// freeze while its event start and participant confirmation are ahead, and the lift leaves it
// waiting.
const seedWaitingFixture = async (
  sql: Sql,
  services: FreezeServices,
  competitions: FixtureCompetitions,
  now: Date,
): Promise<void> => {
  const competition = fixtureCompetitionOf(competitions, WAITING_REPORT.competitionId);
  if (competition.date_check_required_at !== null) return;

  if (competition.frozen_at === null) {
    const reportId = await ensureFixtureReport(sql, services, WAITING_REPORT, now);
    await services.freezeCompetition(
      OPERATOR_ACTOR_ID,
      WAITING_REPORT.competitionId,
      {
        reportIds: [reportId],
        guidelineItem: "hadiah-jujur",
        note: "Kami memeriksa kesesuaian hadiah dengan pengumuman panitia.",
      },
      services.db,
      new Date(now.getTime() - 3 * DAY_MS),
    );
  }

  await services.liftCompetitionFreeze(
    OPERATOR_ACTOR_ID,
    WAITING_REPORT.competitionId,
    { note: "Hadiah sudah sesuai dengan pengumuman panitia." },
    services.db,
    now,
  );
};

const seedFraudFixture = async (
  sql: Sql,
  services: FreezeServices,
  competitions: FixtureCompetitions,
  now: Date,
): Promise<void> => {
  const competition = fixtureCompetitionOf(competitions, FRAUD_REPORT.competitionId);
  if (competition.cancelled_at !== null) return;

  if (competition.frozen_at === null) {
    const reportId = await ensureFixtureReport(sql, services, FRAUD_REPORT, now);
    await services.freezeCompetition(
      OPERATOR_ACTOR_ID,
      FRAUD_REPORT.competitionId,
      {
        reportIds: [reportId],
        guidelineItem: "tanpa-kata-sandi",
        note: "Kami memeriksa laporan tentang permintaan kode OTP peserta.",
      },
      services.db,
      new Date(now.getTime() - 2 * HOUR_MS),
    );
  }

  await services.cancelCompetitionForFraud(
    OPERATOR_ACTOR_ID,
    FRAUD_REPORT.competitionId,
    {
      reportIds: [],
      guidelineItem: "tanpa-kata-sandi",
      note: "Penipuan terkonfirmasi: panitia meminta kode OTP peserta.",
    },
    services.db,
    now,
  );
};

// The matrix seed writes the workspace unsuspended on every run, so a re-run puts the suspension
// back through the moderation path once the fraud cancellation is in place.
const resuspendFraudWorkspace = async (sql: Sql, services: FreezeServices): Promise<void> => {
  const [workspace] = await sql<{ suspended_at: Date | null }[]>`
    SELECT suspended_at FROM institutions WHERE id = ${FRAUD_WORKSPACE_ID}
  `;
  if (!workspace || workspace.suspended_at !== null) return;

  await services.suspendInstitution(
    OPERATOR_ACTOR_ID,
    FRAUD_WORKSPACE_ID,
    "Penipuan terkonfirmasi (data uji).",
    services.db,
  );
};

const assertOperatorFreezesLanded = async (sql: Sql): Promise<void> => {
  const competitions = await readFixtureCompetitions(sql);
  const [liveReport] = await sql<{ status: string }[]>`
    SELECT status FROM competition_reports
    WHERE competition_id = ${LIVE_REPORT.competitionId}
      AND reporter_user_id = ${LIVE_REPORT.reporterUserId}
  `;
  const [workspace] = await sql<{ suspended_at: Date | null }[]>`
    SELECT suspended_at FROM institutions WHERE id = ${FRAUD_WORKSPACE_ID}
  `;

  const live = fixtureCompetitionOf(competitions, LIVE_REPORT.competitionId);
  const frozen = fixtureCompetitionOf(competitions, FROZEN_REPORT.competitionId);
  const waiting = fixtureCompetitionOf(competitions, WAITING_REPORT.competitionId);
  const fraud = fixtureCompetitionOf(competitions, FRAUD_REPORT.competitionId);
  const cascade = fixtureCompetitionOf(competitions, CASCADE_COMPETITION_ID);

  const liveHolds = liveReport?.status === "open" && live.frozen_at === null;
  const waitingHolds = waiting.frozen_at === null && waiting.date_check_required_at !== null;
  const fraudHolds =
    fraud.cancelled_at !== null &&
    fraud.cancellation_reason === "fraud" &&
    fraud.frozen_at === null;

  const misses = [
    liveHolds ? null : `${live.id} holds no open report on a live competition`,
    frozen.frozen_at !== null ? null : `${frozen.id} is not frozen`,
    waitingHolds ? null : `${waiting.id} is not waiting for its date check`,
    fraudHolds ? null : `${fraud.id} is not cancelled for fraud`,
    cascade.frozen_at !== null ? null : `${cascade.id} is not frozen`,
    workspace?.suspended_at ? null : `${FRAUD_WORKSPACE_ID} is not suspended`,
  ].filter((miss): miss is string => miss !== null);

  if (misses.length > 0) {
    throw new Error(
      `operator freezes did not land: ${misses.join("; ")}. A hand test that closed, froze, ` +
        "lifted or cancelled one of them leaves it there. Run `npm run db:reset`, then this seed " +
        "and `npm run db:seed:payments`.",
    );
  }
};

/**
 * Acts as `seed-user-ops` through each production service so every state of a reported competition
 * exists for the pages and the audits. A fixture already in its end state is left alone; the end
 * state is asserted afterwards either way.
 */
export const performOperatorFreezes = async (sql: Sql, services: FreezeServices): Promise<void> => {
  const now = new Date();
  const competitions = await readFixtureCompetitions(sql);

  await ensureFixtureReport(sql, services, LIVE_REPORT, now);
  await seedFrozenFixture(sql, services, competitions, now);
  await seedWaitingFixture(sql, services, competitions, now);
  await seedFraudFixture(sql, services, competitions, now);
  await resuspendFraudWorkspace(sql, services);

  await assertOperatorFreezesLanded(sql);
};
