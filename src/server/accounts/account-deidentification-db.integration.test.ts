// @vitest-environment node
//
// The de-identification action against a real Postgres, with object storage mocked at the only three
// calls that reach the network.
//
// WHY THIS FILE COMMITS NOTHING. Every test runs inside a transaction that is ALWAYS rolled back, and
// the action under test is handed a shim whose `transaction` opens a SAVEPOINT on that same
// connection. So the service's own stages — pre-read, rehearsal, storage, commit — run for real, in
// real transactions, against real constraints, and the whole fixture still disappears at the end.
// The alternative shape, calling `deidentifyAccount` on the pool, would commit a de-identification of
// a real row into the developer's database on every run.
//
// WHAT A SAVEPOINT DOES NOT BUY, and where the concurrency proof therefore cannot live: two racers in
// one outer transaction share one connection, and one connection cannot block on itself. That claim
// needs two backends and is made in `account-deidentification-race-db.integration.test.ts`.
//
// THE REHEARSAL IS PROVEN BY A CONSTRAINT, not by reading the code. `alter table ... add constraint`
// a CHECK the scrub violates, run the action, and the commitment boundary is observable from outside:
// the action reports 500, storage was never reached, and every row is where it was. The constraint is
// dropped in a `finally` and its absence asserted, because a temporary DDL that outlives its test is
// a fixture that changes every later run (Rule 35).

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomInt, randomUUID } from "node:crypto";
import { TransactionRollbackError, and, eq, sql } from "drizzle-orm";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  TEST_DATABASE_URL,
  TEST_DDL_DATABASE_URL,
  skipWithoutDatabase,
} from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { membershipIdOf } from "@/server/testing/team-seed";
import {
  accounts,
  candidateProfiles,
  competitionDocumentRequestFiles,
  competitionDocumentRequests,
  competitionRegistrations,
  competitionContacts,
  competitionParticipantRemovals,
  competitionReports,
  competitionResults,
  competitionReviewUpvotes,
  competitionReviews,
  competitionSaves,
  competitionSubmissions,
  competitions,
  connectedAppCalls,
  connectedAppCodes,
  connectedAppGrants,
  connectedAppTokens,
  financeFeeRules,
  financeManualPaymentProofs,
  financePaymentInstructionSnapshots,
  financePayments,
  hostOrganizationEmails,
  institutionAuditLogs,
  institutionInvitations,
  institutionMemberships,
  institutionPaymentInstructions,
  institutionSocialLinks,
  institutionVerificationDocuments,
  institutionVerificationSubmissions,
  institutions,
  mfaFactors,
  mfaRecoveryCodes,
  notifications,
  organizationEmailChallenges,
  platformOpsAuditLogs,
  platformOpsNotes,
  profileCertifications,
  profileSkillLinks,
  profileSkills,
  recruiterVerificationDocuments,
  recruiterVerificationSubmissions,
  registrationSeenMarks,
  sessions,
  teamInvitations,
  teamMemberships,
  teams,
  userEmailVerificationTokens,
  userPasswordCredentials,
  userPasswordResetTokens,
  userPlatformRoles,
  userProfiles,
  users,
  verificationTokens,
} from "@/server/db/schema";

/**
 * The storage seam. Only the three functions the action calls are replaced, and they answer from an
 * in-memory bucket rather than a fake verdict — so a prefix that reached further than it should is
 * visible as a key that left the bucket, not as a flag someone had to remember to check.
 */
const r2 = vi.hoisted(() => ({
  available: true,
  objects: [] as string[],
  listed: [] as string[],
  deleted: [] as string[],
  /** When each listed object was last written, by key. An object with no entry lists as `null`. */
  modifiedAt: {} as Record<string, Date>,
  /** Refuse every list whose prefix starts with this, to drive the 502 ordering proof. */
  failFrom: null as string | null,
  /** Awaited at the start of each header read, so a test can act between a finalize's two reads. */
  beforeReadingObjectHead: null as (() => Promise<void>) | null,
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  isR2Available: () => r2.available,
  listObjects: async (prefix: string) => {
    r2.listed.push(prefix);

    if (r2.failFrom !== null && prefix.startsWith(r2.failFrom)) {
      throw new Error("storage is down");
    }

    return r2.objects
      .filter((key) => key.startsWith(prefix))
      .map((key) => ({ key, lastModified: r2.modifiedAt[key] ?? null }));
  },
  deleteObject: async (key: string) => {
    r2.deleted.push(key);

    const at = r2.objects.indexOf(key);
    if (at !== -1) r2.objects.splice(at, 1);
  },
  headObject: async () => ({
    sizeBytes: 2048,
    contentType: "image/jpeg",
    lastModified: new Date(),
  }),
  generatePresignedPutUrl: async () => "https://r2.test/put",
  readObjectHead: async () => {
    const hook = r2.beforeReadingObjectHead;
    r2.beforeReadingObjectHead = null;
    if (hook !== null) await hook();

    return new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
  },
}));

const institutionLock = vi.hoisted(() => ({
  /** Awaited after each institution lock the service takes, so a test can act while a run waits. */
  afterTaking: null as ((tx: unknown) => Promise<void>) | null,
}));

vi.mock("@/server/institution-members/owner-membership-lock", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/institution-members/owner-membership-lock")>();

  return {
    ...actual,
    lockInstitutionOwnership: async (
      ...args: Parameters<typeof actual.lockInstitutionOwnership>
    ) => {
      await actual.lockInstitutionOwnership(...args);
      await institutionLock.afterTaking?.(args[0]);
    },
  };
});

const enqueueSpies = vi.hoisted(() => ({
  enqueueRegistrationConfirmed: vi.fn(),
  enqueuePaymentProofSubmitted: vi.fn(),
  enqueuePaymentOutcome: vi.fn(),
  enqueueCompetitionSearchSync: vi.fn(),
  enqueueInstitutionInvitationDispatch: vi.fn(),
  enqueueParticipantRemoved: vi.fn(),
  enqueueRegistrationDocumentRequested: vi.fn(),
  enqueueRegistrationDocumentReviewed: vi.fn(),
  enqueueTeamCaptainOfferReceived: vi.fn(),
  enqueueTeamCaptainOfferAnswered: vi.fn(),
  enqueueTeamCaptainChanged: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...enqueueSpies,
}));

import {
  DEIDENTIFY_RETRY_MESSAGE,
  deidentificationObjectPrefixes,
  deidentifyAccount,
  DeidentificationError,
  selectDocumentRequestIdsDeidentificationWrites,
} from "./account-deidentification-service";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import {
  closeCompetitionReports,
  createCompetitionReport,
} from "@/server/competitions/competition-report-service";
import { removeParticipant } from "@/server/participants/participant-removal-service";
import { replaceCompetitionContactsForEditor } from "@/server/competitions/competition-contacts-service";
import { changeMemberRole, removeMember } from "@/server/institution-members/member-service";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import {
  createInstitutionWorkspaceForUser,
  updateInstitutionWorkspaceForOwnerBySlug,
} from "@/server/institution-workspace/institution-service";
import {
  acceptInstitutionInvitationForUser,
  createInstitutionInvitation,
} from "@/server/institution-invitations/invitation-service";
import { AccessError } from "@/server/auth/access-core";
import { changeTeamCaptain } from "@/server/teams/team-captain-change";
import {
  createDocumentRequest,
  finalizeRequestDocumentUpload,
  prepareRequestDocumentUpload,
  reviewDocumentRequest,
} from "@/server/registration-documents/registration-document-service";
import { acceptCaptainOffer, offerCaptainRole } from "@/server/teams/team-captain-offer-service";
import { createIndividualRegistration } from "@/server/registrations/registration-service";
import {
  submitManualPaymentProof,
  verifyManualPaymentProof,
} from "@/server/finance/manual-payment-proof-service";
import {
  getPublicCompetitionDetail,
  listPublicCompetitions,
} from "@/server/competitions/competition-public-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<NonNullable<typeof db>["transaction"]>[0]>[0];
type AccountDb = Parameters<typeof deidentifyAccount>[3];

/** The sentinel `inRollback` catches; anything else is a real failure and is rethrown. */
const inRollback = async (body: (tx: Tx) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");

  try {
    await db.transaction(async (tx) => {
      await body(tx);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

type Hooks = {
  /**
   * Run immediately before the Nth `transaction` call on the shim (1-based). The action makes exactly
   * three: the pre-read, the rehearsal and the commit.
   */
  beforeTransaction?: { nth: number; run: () => Promise<void> };
};

/**
 * The handle the action writes through.
 *
 * `deidentifyAccount` takes a `Database`, and every stage it runs opens a transaction on it. This
 * hands it the outer test transaction instead, so the action's own transactions are savepoints and
 * the fixture survives to be asserted on.
 */
const shimFor = (tx: Tx, hooks: Hooks = {}): AccountDb => {
  let calls = 0;

  return {
    transaction: async (fn: (nested: Tx) => Promise<unknown>) => {
      calls += 1;

      if (hooks.beforeTransaction?.nth === calls) {
        await hooks.beforeTransaction.run();
      }

      return tx.transaction(fn);
    },
    // The storage stage's sweep of unconfirmed uploads reads file rows outside any transaction.
    select: tx.select.bind(tx),
  } as unknown as AccountDb;
};

const run = async (
  tx: Tx,
  actorUserId: string,
  accountId: string,
  input: { confirmUsername: string; reason: string },
  hooks?: Hooks,
) => deidentifyAccount(actorUserId, accountId, input, shimFor(tx, hooks));

const rejection = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }

  throw new Error("expected the action to refuse, but it resolved");
};

const COMMIT_RETRY_SENTENCE =
  "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.";

const expectCode = async (promise: Promise<unknown>, code: string, status: number) => {
  const error = await rejection(promise);

  expect(error, `expected a ${code} refusal`).toBeInstanceOf(DeidentificationError);
  expect((error as DeidentificationError).code).toBe(code);
  expect((error as DeidentificationError).status).toBe(status);

  return error as DeidentificationError;
};

let seq = 0;
const uniqueSuffix = (): string => `${Date.now().toString(36)}${seq++}`;

// ---------------------------------------------------------------------------------------------
// The fixture.
//
// Every value is written through the schema objects rather than as raw SQL, so a column this file
// names wrongly is a type error here rather than a runtime failure in the middle of a suite that
// takes a minute to reach the line.

type Fixture = ReturnType<typeof identityOf>;

const identityOf = (suffix: string) => ({
  suffix,
  operator: randomUUID(),
  target: randomUUID(),
  bystander: randomUUID(),
  institution: randomUUID(),
  competition: randomUUID(),
  registration: randomUUID(),
  otherRegistration: randomUUID(),
  team: randomUUID(),
  request: randomUUID(),
  recruiterSubmission: randomUUID(),
  verificationSubmission: randomUUID(),
  payment: randomUUID(),
  targetGrant: randomUUID(),
  bystanderGrant: randomUUID(),
  targetEmail: `deident_target_${suffix}@example.test`,
  targetUsername: `deident_target_${suffix}`,
  targetName: `Rina Sasmita ${suffix}`,
});

/** One connected app of a person: the grant, its code, one token of each kind and one call. */
const plantConnectedApp = async (tx: Tx, grantId: string, userId: string): Promise<void> => {
  const expiresAt = new Date(Date.now() + 86_400_000);

  await tx.insert(connectedAppGrants).values({
    id: grantId,
    userId,
    clientId: "https://app.example.test/client",
    scopes: ["repost_details"],
    sessionSignedInAt: new Date(),
  });

  await tx.insert(connectedAppCodes).values({
    grantId,
    codeHash: `code-${grantId}`,
    codeChallenge: "challenge",
    redirectUri: "https://app.example.test/callback",
    expiresAt,
  });

  await tx.insert(connectedAppTokens).values([
    { grantId, kind: "access", tokenHash: `access-${grantId}`, expiresAt },
    { grantId, kind: "refresh", tokenHash: `refresh-${grantId}`, expiresAt },
  ]);

  await tx.insert(connectedAppCalls).values({ grantId, tool: "test_tool", outcome: "answered" });
};

const buildFixture = async (tx: Tx): Promise<Fixture> => {
  const f = identityOf(uniqueSuffix());

  await tx.insert(users).values([
    {
      id: f.operator,
      email: `deident_ops_${f.suffix}@example.test`,
      username: `deident_ops_${f.suffix}`,
      name: "Ops Fixture",
      role: "platform_ops",
      candidateVerifiedAt: new Date(),
    },
    {
      id: f.target,
      email: f.targetEmail,
      username: f.targetUsername,
      name: f.targetName,
      candidateVerifiedAt: new Date(),
    },
    {
      id: f.bystander,
      email: `deident_by_${f.suffix}@example.test`,
      username: `deident_by_${f.suffix}`,
      name: "Bystander Fixture",
      candidateVerifiedAt: new Date(),
    },
  ]);

  await tx.insert(userProfiles).values({
    userId: f.target,
    displayName: f.targetName,
    phoneNumber: "+628123456789",
    avatarR2Key: `avatars/${f.target}/a.jpg`,
    bannerR2Key: `banners/${f.target}/b.jpg`,
    summary: "Ringkasan pribadi",
    location: "Bandung",
    resumeR2Key: `resumes/${f.target}/cv.pdf`,
    resumeFileName: "cv-rina.pdf",
    resumeSizeBytes: 2048,
    resumeMimeType: "application/pdf",
    resumeUploadedAt: new Date(),
    resumePublic: true,
  });

  await tx.insert(candidateProfiles).values({
    userId: f.target,
    fullName: f.targetName,
    phoneNumber: "+628123456789",
    occupation: "college_student",
    dateOfBirth: "2004-03-11",
  });

  await tx.insert(institutions).values({
    id: f.institution,
    slug: `personal-${f.suffix}`,
    institutionType: "personal",
    displayName: `Rina ${f.suffix}`,
    status: "active",
    verificationStatus: "verified",
    description: "Institusi personal milik Rina",
    contactName: "Rina",
    contactEmail: f.targetEmail,
  });

  await tx.insert(institutionMemberships).values({
    id: randomUUID(),
    institutionId: f.institution,
    userId: f.target,
    membershipRole: "institution_owner",
    status: "active",
  });

  await tx.insert(institutionSocialLinks).values({
    id: randomUUID(),
    institutionId: f.institution,
    platform: "instagram",
    url: "https://instagram.com/rina",
  });

  await tx.insert(institutionPaymentInstructions).values({
    id: randomUUID(),
    institutionId: f.institution,
    qrisR2Key: `payment-instructions/${f.institution}/qris.png`,
  });

  await tx.insert(institutionVerificationSubmissions).values({
    id: f.verificationSubmission,
    institutionId: f.institution,
    submittedByUserId: f.target,
    targetInstitutionType: "personal",
    proposedDisplayName: `Rina ${f.suffix}`,
    status: "pending_review",
    reviewerNotes: "Berkas lengkap, disetujui peninjau.",
  });

  await tx.insert(institutionVerificationDocuments).values({
    id: randomUUID(),
    submissionId: f.verificationSubmission,
    documentType: "ktp",
    r2Key: `verification/${f.institution}/${f.verificationSubmission}/ktp.pdf`,
    originalFileName: "ktp-rina.pdf",
    fileSizeBytes: 1024,
    contentType: "application/pdf",
  });

  await tx.insert(competitions).values({
    id: f.competition,
    institutionId: f.institution,
    slug: `kuis-${f.suffix}`,
    title: `Kuis ${f.suffix}`,
    status: "draft",
    createdByUserId: f.target,
  });
  const cabangId = await plantCabangFromCompetition(tx, f.competition);

  await tx.insert(competitionRegistrations).values([
    {
      id: f.registration,
      competitionId: f.competition,
      categoryId: cabangId,
      studentId: f.target,
      registrationType: "individual",
      status: "confirmed",
      internalNotes: "Catatan internal tentang Rina",
    },
    {
      id: f.otherRegistration,
      competitionId: f.competition,
      categoryId: cabangId,
      studentId: f.bystander,
      registrationType: "individual",
      status: "confirmed",
      internalNotes: "Catatan internal tentang bystander",
    },
  ]);

  // The target captains this team, so its status decides whether the run is refused. `cancelled` is
  // the state a team reaches when it is disbanded with no registration behind it, which is this
  // team's shape — the run's own eligibility refusal is exercised on a `forming` team elsewhere.
  await tx.insert(teams).values({
    id: f.team,
    competitionId: f.competition,
    categoryId: cabangId,
    name: `Tim ${f.suffix}`,
    captainId: f.target,
    status: "cancelled",
  });

  await tx.insert(teamMemberships).values({
    id: randomUUID(),
    teamId: f.team,
    userId: f.target,
    role: "captain",
    status: "active",
  });

  await tx.insert(competitionSubmissions).values({
    id: randomUUID(),
    registrationId: f.registration,
    submittedById: f.target,
    fileKey: `submissions/${f.competition}/${f.registration}/entry.pdf`,
    fileName: "entry-rina.pdf",
    description: "Tautan video Rina",
    descriptionById: f.target,
    fileMimeType: "application/pdf",
  });

  await tx.insert(competitionDocumentRequests).values({
    id: f.request,
    registrationId: f.registration,
    title: "Kartu pelajar",
    instructions: "Unggah kartu pelajar",
    dueAt: new Date(Date.now() + 7 * 86_400_000),
    status: "requested",
    requestedByUserId: f.bystander,
    reviewNote: "Kurang jelas, unggah ulang",
  });

  await tx.insert(competitionDocumentRequestFiles).values({
    id: randomUUID(),
    requestId: f.request,
    r2Key: `registration-documents/${f.competition}/${f.registration}/${f.request}/scan.pdf`,
    originalFileName: "scan-rina.pdf",
    fileSizeBytes: 512,
    contentType: "application/pdf",
  });

  await tx.insert(competitionResults).values({
    id: randomUUID(),
    registrationId: f.registration,
    competitionId: f.competition,
    resultStatus: "published",
    resultLabel: "Juara 1",
    resultNotes: "Catatan hasil tentang Rina",
    publishedAt: new Date(),
  });

  await tx.insert(competitionReviews).values({
    id: randomUUID(),
    competitionId: f.competition,
    authorUserId: f.target,
    ratingHalves: 10,
    body: "Ulasan pribadi Rina",
  });

  await tx.insert(recruiterVerificationSubmissions).values({
    id: f.recruiterSubmission,
    userId: f.target,
    fullName: f.targetName,
    mobileNumber: "+628123456789",
    status: "approved",
  });

  await tx.insert(recruiterVerificationDocuments).values({
    id: randomUUID(),
    submissionId: f.recruiterSubmission,
    r2Key: `recruiter-verification/${f.target}/${f.recruiterSubmission}/ktp.pdf`,
    originalFileName: "ktp.pdf",
    fileSizeBytes: 256,
    contentType: "application/pdf",
  });

  await tx.insert(hostOrganizationEmails).values([
    {
      userId: f.target,
      email: `deident_org_${f.suffix}@example.test`,
      domain: "example.test",
      confirmedAt: new Date(),
    },
    {
      userId: f.bystander,
      email: `deident_by_org_${f.suffix}@example.test`,
      domain: "example.test",
      confirmedAt: new Date(),
    },
  ]);

  await tx.insert(organizationEmailChallenges).values([
    {
      userId: f.target,
      email: `deident_org_${f.suffix}@example.test`,
      codeHash: "fixture-code-hash",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
    {
      userId: f.bystander,
      email: `deident_by_org_${f.suffix}@example.test`,
      codeHash: "fixture-code-hash",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
  ]);

  await tx.insert(platformOpsNotes).values([
    {
      id: randomUUID(),
      targetUserId: f.target,
      note: "Catatan operator tentang akun ini",
      createdById: f.operator,
    },
    {
      // The other half of the note rule: a note filed against the personal institution rather than
      // against the person, which names them just as surely and goes with them.
      id: randomUUID(),
      targetInstitutionId: f.institution,
      note: "Catatan operator tentang institusi personal akun ini",
      createdById: f.operator,
    },
  ]);

  // Expired, so the open-invitation refusal of the account's own institution leaves them out, while
  // the deletion still removes them by the address they were sent to.
  await tx.insert(institutionInvitations).values([
    {
      id: randomUUID(),
      institutionId: f.institution,
      invitedEmail: f.targetEmail,
      invitedRole: "institution_staff",
      tokenHash: `hash-a-${f.suffix}`,
      status: "pending",
      targetUserId: f.target,
      expiresAt: new Date(Date.now() - 86_400_000),
    },
    {
      id: randomUUID(),
      institutionId: f.institution,
      invitedEmail: f.targetEmail,
      invitedRole: "institution_staff",
      tokenHash: `hash-b-${f.suffix}`,
      status: "pending_claim",
      expiresAt: new Date(Date.now() - 86_400_000),
    },
  ]);

  await tx.insert(teamInvitations).values({
    id: randomUUID(),
    teamId: f.team,
    invitedEmail: f.targetEmail,
    tokenHash: `hash-c-${f.suffix}`,
    status: "pending",
    targetUserId: f.target,
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
  });

  await tx.insert(accounts).values({
    userId: f.target,
    type: "oauth",
    provider: "google",
    providerAccountId: `google-${f.suffix}`,
  });

  await tx.insert(sessions).values({
    sessionToken: `session-${f.suffix}`,
    userId: f.target,
    expires: new Date(Date.now() + 30 * 86_400_000),
  });

  await tx.insert(userPasswordCredentials).values({
    userId: f.target,
    passwordHash: "hash-fixture",
  });

  await tx.insert(userEmailVerificationTokens).values({
    id: randomUUID(),
    userId: f.target,
    tokenHash: `verify-${f.suffix}`,
    expiresAt: new Date(Date.now() + 86_400_000),
  });

  await tx.insert(userPasswordResetTokens).values({
    id: randomUUID(),
    userId: f.target,
    tokenHash: `reset-${f.suffix}`,
    expiresAt: new Date(Date.now() + 1_800_000),
  });

  await tx.insert(mfaFactors).values({
    id: randomUUID(),
    userId: f.target,
    encryptedSecret: "enc",
    secretIv: "iv",
    secretAuthTag: "tag",
    verifiedAt: new Date(),
  });

  await tx.insert(mfaRecoveryCodes).values({
    id: randomUUID(),
    userId: f.target,
    codeHash: `recovery-${f.suffix}`,
  });

  await plantConnectedApp(tx, f.targetGrant, f.target);
  await plantConnectedApp(tx, f.bystanderGrant, f.bystander);

  await tx.insert(userPlatformRoles).values({ userId: f.target, role: "finance_ops" });

  const skillId = randomUUID();
  await tx
    .insert(profileSkills)
    .values({ id: skillId, userId: f.target, name: "Desain", position: 1 });

  const certificationId = randomUUID();
  await tx.insert(profileCertifications).values({
    id: certificationId,
    userId: f.target,
    name: "Sertifikat Rina",
    issuer: "Lembaga",
  });

  await tx
    .insert(profileSkillLinks)
    .values({ id: randomUUID(), userId: f.target, skillId, certificationId });

  await tx.insert(notifications).values({
    id: randomUUID(),
    userId: f.target,
    type: "registration_confirmed",
    title: "Pendaftaran diterima",
    body: "Rina",
  });

  await tx.insert(competitionSaves).values({ userId: f.target, competitionId: f.competition });

  const bystanderReviewId = randomUUID();
  await tx.insert(competitionReviews).values({
    id: bystanderReviewId,
    competitionId: f.competition,
    authorUserId: f.bystander,
    ratingHalves: 8,
    body: "Ulasan orang lain",
  });
  await tx
    .insert(competitionReviewUpvotes)
    .values({ reviewId: bystanderReviewId, userId: f.target });

  await tx.insert(registrationSeenMarks).values([
    { userId: f.target, registrationId: f.registration },
    { userId: f.bystander, registrationId: f.otherRegistration },
  ]);

  await tx.insert(verificationTokens).values({
    identifier: f.targetEmail,
    token: `vt-${f.suffix}`,
    expires: new Date(Date.now() + 86_400_000),
  });

  // The objects the action is expected to remove, plus two it must leave alone: a payment proof
  // behind an immutable ledger row, and a bystander's avatar.
  r2.objects.push(
    `avatars/${f.target}/a.jpg`,
    `banners/${f.target}/b.jpg`,
    `resumes/${f.target}/cv.pdf`,
    `profile-certifications/${f.target}/cert.pdf`,
    `recruiter-verification/${f.target}/${f.recruiterSubmission}/ktp.pdf`,
    `submissions/${f.competition}/${f.registration}/entry.pdf`,
    `registration-documents/${f.competition}/${f.registration}/${f.request}/scan.pdf`,
    `institution-logos/${f.institution}/logo.png`,
    `institution-banners/${f.institution}/banner.png`,
    `payment-instructions/${f.institution}/qris.png`,
    `verification/${f.institution}/${f.verificationSubmission}/ktp.pdf`,
    `payment-proofs/${f.competition}/${f.payment}/proof.jpg`,
    `avatars/${f.bystander}/other.jpg`,
  );

  return f;
};

/** Every object key the action is expected to have removed, for the fixture it ran on. */
const expectedDeletedKeys = (f: Fixture): string[] => [
  `avatars/${f.target}/a.jpg`,
  `banners/${f.target}/b.jpg`,
  `resumes/${f.target}/cv.pdf`,
  `profile-certifications/${f.target}/cert.pdf`,
  `recruiter-verification/${f.target}/${f.recruiterSubmission}/ktp.pdf`,
  `submissions/${f.competition}/${f.registration}/entry.pdf`,
  `registration-documents/${f.competition}/${f.registration}/${f.request}/scan.pdf`,
  `institution-logos/${f.institution}/logo.png`,
  `institution-banners/${f.institution}/banner.png`,
  `payment-instructions/${f.institution}/qris.png`,
  `verification/${f.institution}/${f.verificationSubmission}/ktp.pdf`,
];

/** Every prefix the action is expected to have listed, spelled out rather than derived. */
const expectedPrefixes = (f: Fixture): string[] => [
  `avatars/${f.target}/`,
  `banners/${f.target}/`,
  `resumes/${f.target}/`,
  `profile-certifications/${f.target}/`,
  `recruiter-verification/${f.target}/`,
  // No `submissions/` prefix: that scope is the registration's, and under a team registration it is
  // shared. Submission objects are reached by key, from the rows the writing transaction read.
  `registration-documents/${f.competition}/${f.registration}/`,
  `institution-logos/${f.institution}/`,
  `institution-banners/${f.institution}/`,
  `payment-instructions/${f.institution}/`,
  `verification/${f.institution}/`,
];

const countRows = async (tx: Tx, table: string, column: string, value: string): Promise<number> => {
  const rows = await tx.execute(
    sql`select count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(column)} = ${value}`,
  );

  return (rows[0] as { n: number }).n;
};

const readUser = async (tx: Tx, id: string) => {
  const [row] = await tx.select().from(users).where(eq(users.id, id)).limit(1);

  return row;
};

/** The `file_key` of the one submission under a registration. The table allows only one. */
const readSubmissionKey = async (tx: Tx, registrationId: string): Promise<string | null> => {
  const [row] = await tx
    .select({ fileKey: competitionSubmissions.fileKey })
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId))
    .limit(1);

  return row?.fileKey ?? null;
};

/** The `description` of the one submission under a registration. */
const readSubmissionDescription = async (
  tx: Tx,
  registrationId: string,
): Promise<string | null> => {
  const [row] = await tx
    .select({ description: competitionSubmissions.description })
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId))
    .limit(1);

  return row?.description ?? null;
};

/** The columns the description scrub and the uploader scrub decide on, for one registration's submission. */
const readSubmissionRow = async (tx: Tx, registrationId: string) => {
  const [row] = await tx
    .select({
      submittedById: competitionSubmissions.submittedById,
      fileKey: competitionSubmissions.fileKey,
      fileName: competitionSubmissions.fileName,
      description: competitionSubmissions.description,
      descriptionById: competitionSubmissions.descriptionById,
    })
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId))
    .limit(1);

  return row;
};

/**
 * The base fixture plus a competition two people entered as a team.
 *
 * In a competition of its own, because a candidate may hold only one non-cancelled registration per
 * competition (`competition_registrations_student_category_active_unique_idx`) — the captain's
 * individual registration in the base fixture's competition is what stops a team one being added
 * there.
 *
 * EACH PERSON'S ENTRY IS FILED UNDER THE OTHER PERSON'S REGISTRATION, and that is the point rather
 * than a curiosity: one submission per registration is all the table allows, so the pairing is the
 * only shape in which a run keyed on the registration and a run keyed on the uploader disagree.
 * De-identifying either one therefore has to leave the other's row standing under a registration
 * the run listed no prefix for.
 */
const buildSharedRegistrationFixture = async (tx: Tx) => {
  const f = await buildFixture(tx);

  const suffix = uniqueSuffix();
  const teammate = randomUUID();
  const teammateUsername = `deident_mate_${suffix}`;
  const competition = randomUUID();
  const team = randomUUID();
  const captainRegistration = randomUUID();
  const teammateRegistration = randomUUID();
  const captainSubmissionKey = `submissions/${competition}/${teammateRegistration}/captain.pdf`;
  const teammateSubmissionKey = `submissions/${competition}/${captainRegistration}/mate.pdf`;
  // A document request on each registration, so a file under the target's own registration and one
  // under the teammate's are both present in the fixture.
  const captainRequest = randomUUID();
  const memberRequest = randomUUID();
  const captainDocumentKey = `registration-documents/${competition}/${captainRegistration}/${captainRequest}/scan.pdf`;
  const memberDocumentKey = `registration-documents/${competition}/${teammateRegistration}/${memberRequest}/scan.pdf`;

  await tx.insert(users).values({
    id: teammate,
    email: `deident_mate_${suffix}@example.test`,
    username: teammateUsername,
    name: `Bagas ${suffix}`,
    candidateVerifiedAt: new Date(),
  });

  await tx.insert(competitions).values({
    id: competition,
    institutionId: f.institution,
    slug: `team-${suffix}`,
    title: `Tim ${suffix}`,
    status: "draft",
    createdByUserId: f.target,
  });
  const cabangId = await plantCabangFromCompetition(tx, competition);

  // `submitted`, not `forming`: the two registrations below are this team's, so it has gone past
  // the stage where the target's de-identification is refused for captaining it.
  await tx.insert(teams).values({
    id: team,
    competitionId: competition,
    categoryId: cabangId,
    name: `Regu ${suffix}`,
    captainId: f.target,
    status: "submitted",
  });

  await tx.insert(teamMemberships).values([
    { id: randomUUID(), teamId: team, userId: f.target, role: "captain", status: "active" },
    { id: randomUUID(), teamId: team, userId: teammate, role: "member", status: "active" },
  ]);

  await tx.insert(competitionRegistrations).values([
    {
      id: captainRegistration,
      competitionId: competition,
      categoryId: cabangId,
      studentId: f.target,
      teamId: team,
      registrationType: "team",
      status: "confirmed",
    },
    {
      id: teammateRegistration,
      competitionId: competition,
      categoryId: cabangId,
      studentId: teammate,
      teamId: team,
      registrationType: "team",
      status: "confirmed",
    },
  ]);

  await tx.insert(competitionSubmissions).values([
    {
      id: randomUUID(),
      registrationId: captainRegistration,
      submittedById: teammate,
      fileKey: teammateSubmissionKey,
      fileName: "mate.pdf",
      description: "Catatan rekan",
      descriptionById: teammate,
      fileMimeType: "application/pdf",
    },
    {
      id: randomUUID(),
      registrationId: teammateRegistration,
      submittedById: f.target,
      fileKey: captainSubmissionKey,
      fileName: "captain.pdf",
      description: "Catatan kapten",
      descriptionById: f.target,
      fileMimeType: "application/pdf",
    },
  ]);

  await tx.insert(competitionDocumentRequests).values([
    {
      id: captainRequest,
      registrationId: captainRegistration,
      title: "Kartu pelajar",
      dueAt: new Date(Date.now() + 7 * 86_400_000),
      status: "requested",
      requestedByUserId: f.bystander,
    },
    {
      id: memberRequest,
      registrationId: teammateRegistration,
      title: "Kartu pelajar",
      dueAt: new Date(Date.now() + 7 * 86_400_000),
      status: "requested",
      requestedByUserId: f.bystander,
    },
  ]);

  await tx.insert(competitionDocumentRequestFiles).values([
    {
      id: randomUUID(),
      requestId: captainRequest,
      r2Key: captainDocumentKey,
      originalFileName: "scan-kapten.pdf",
      fileSizeBytes: 512,
      contentType: "application/pdf",
    },
    {
      id: randomUUID(),
      requestId: memberRequest,
      r2Key: memberDocumentKey,
      originalFileName: "scan-anggota.pdf",
      fileSizeBytes: 512,
      contentType: "application/pdf",
    },
  ]);

  r2.objects.push(
    captainSubmissionKey,
    teammateSubmissionKey,
    captainDocumentKey,
    memberDocumentKey,
  );

  return {
    f,
    teammate,
    teammateUsername,
    competition,
    team,
    captainRegistration,
    teammateRegistration,
    captainSubmissionKey,
    teammateSubmissionKey,
    captainRequest,
    memberRequest,
    captainDocumentKey,
    memberDocumentKey,
  };
};

// ---------------------------------------------------------------------------------------------
// Workspaces built through the services that own them.
//
// People are planted rows, because no refusal reads how an account was made. Everything a refusal
// does read (the workspace and its memberships, the invitations, the registrations, the payments and
// the proofs) is written by its production service.

type PersonKind = "operator" | "host" | "candidate";
type Person = { id: string; username: string };
type Workspace = { id: string; slug: string };
type WorkspaceKind = "personal" | "company";

const DAY_MS = 86_400_000;

const personColumns = (kind: PersonKind) => {
  if (kind === "operator") {
    return { role: "platform_ops" as const, candidateVerifiedAt: new Date() };
  }

  if (kind === "host") {
    return {
      emailVerified: new Date(),
      candidateVerifiedAt: new Date(),
      role: "recruiter" as const,
      recruiterVerifiedAt: new Date(),
      recruiterVerificationTier: "minimal" as const,
    };
  }

  return { emailVerified: new Date(), candidateVerifiedAt: new Date() };
};

const plantPerson = async (tx: Tx, label: string, kind: PersonKind): Promise<Person> => {
  const username = `deident_${label}_${uniqueSuffix()}`;
  const [row] = await tx
    .insert(users)
    .values({ email: `${username}@example.test`, username, ...personColumns(kind) })
    .returning({ id: users.id });

  return { id: row!.id, username };
};

const createWorkspace = async (
  tx: Tx,
  owner: Person,
  displayName: string,
  institutionType: WorkspaceKind,
): Promise<Workspace> => {
  const shell = await createInstitutionWorkspaceForUser(
    owner.id,
    { displayName, institutionType },
    tx as never,
  );

  return { id: shell.institutionId, slug: shell.slug };
};

const addMember = async (
  tx: Tx,
  inviter: Person,
  workspace: Workspace,
  member: Person,
  invitedRole: "institution_owner" | "institution_staff" | "institution_member",
): Promise<void> => {
  const invitation = await createInstitutionInvitation(
    inviter.id,
    workspace.slug,
    { invitedIdentifier: member.username, invitedRole },
    tx as never,
  );

  await acceptInstitutionInvitationForUser(
    invitation.id,
    member.id,
    ["candidate", "recruiter"],
    tx as never,
  );
};

// Planted directly: no path writes a slug equal to a username any more, and a personal workspace
// made before the one create path still holds one.
const plantUsernameSlug = async (
  tx: Tx,
  workspace: Workspace,
  person: Person,
): Promise<Workspace> => {
  const slug = person.username.replace(/_/g, "-");
  await tx.update(institutions).set({ slug }).where(eq(institutions.id, workspace.id));

  return { id: workspace.id, slug };
};

// Planted directly: stands in for the other owner removing this one.
const endMembership = async (tx: Tx, workspace: Workspace, person: Person): Promise<void> => {
  await tx
    .update(institutionMemberships)
    .set({ status: "revoked" })
    .where(
      and(
        eq(institutionMemberships.institutionId, workspace.id),
        eq(institutionMemberships.userId, person.id),
      ),
    );
};

const profileObjectKeys = (workspace: Workspace) => ({
  logo: `institution-logos/${workspace.id}/logo.png`,
  banner: `institution-banners/${workspace.id}/banner.png`,
});

/**
 * The profile of a workspace, planted on its row as a stand-in for the profile and media services:
 * the text, both image keys (also put in the bucket), one social link and one set of bank details.
 */
const plantWorkspaceProfile = async (tx: Tx, workspace: Workspace): Promise<void> => {
  const keys = profileObjectKeys(workspace);

  await tx
    .update(institutions)
    .set({
      about: "Tentang penyelenggara",
      contactName: "Joko",
      contactEmail: `joko_${uniqueSuffix()}@example.test`,
      contactPhone: "081234567890",
      websiteUrl: "https://penyelenggara.example",
      logoR2Key: keys.logo,
      bannerR2Key: keys.banner,
    })
    .where(eq(institutions.id, workspace.id));

  r2.objects.push(keys.logo, keys.banner);

  await tx.insert(institutionSocialLinks).values({
    institutionId: workspace.id,
    platform: "instagram",
    url: "https://instagram.com/penyelenggara",
  });

  await tx.insert(institutionPaymentInstructions).values({
    institutionId: workspace.id,
    bankName: "Bank Contoh",
    accountNumber: "1234567890",
    accountHolderName: "Panitia Lomba",
  });
};

/** What a workspace needs on top of its profile to charge: it is verified and has a fee rule. */
const plantChargingSetup = async (tx: Tx, workspace: Workspace): Promise<void> => {
  await tx
    .update(institutions)
    .set({ verificationStatus: "verified" })
    .where(eq(institutions.id, workspace.id));

  await tx.insert(financeFeeRules).values({
    institutionId: workspace.id,
    currency: "IDR",
    basisPoints: 250,
    flatAmount: 0,
    effectiveFrom: new Date(Date.now() - 30 * DAY_MS),
  });
};

const plantPublishedCompetition = async (
  tx: Tx,
  workspace: Workspace,
  paid: boolean,
): Promise<{ id: string; slug: string }> => {
  const suffix = uniqueSuffix();
  const slug = `deident-comp-${suffix}`;

  const [row] = await tx
    .insert(competitions)
    .values({
      institutionId: workspace.id,
      slug,
      title: `Lomba ${suffix}`,
      description: "Deskripsi lomba untuk pengujian.",
      mode: "both",
      location: "online",
      audience: ["umum"],
      minTeamSize: 2,
      maxTeamSize: 4,
      status: "published",
      publishedAt: new Date(),
      registrationStartAt: new Date(Date.now() - 7 * DAY_MS),
      registrationEndAt: new Date(Date.now() + 14 * DAY_MS),
      eventStartAt: new Date(Date.now() + 30 * DAY_MS),
      eventEndAt: new Date(Date.now() + 31 * DAY_MS),
      resultAnnouncementAt: new Date(Date.now() + 40 * DAY_MS),
      allowCancellation: true,
      cancellationCutoffDays: 1,
      ...(paid ? { feeAmount: 150_000, feeCurrency: "IDR", paymentWindowDays: 3 } : {}),
    })
    .returning({ id: competitions.id });
  await plantCabangFromCompetition(tx, row!.id);

  return { id: row!.id, slug };
};

const registerThroughService = async (
  tx: Tx,
  candidate: Person,
  competitionId: string,
): Promise<string> => {
  const registration = await createIndividualRegistration(candidate.id, competitionId, tx as never);

  return registration.id;
};

const readPaymentOfRegistration = async (tx: Tx, registrationId: string) => {
  const [payment] = await tx
    .select()
    .from(financePayments)
    .where(eq(financePayments.competitionRegistrationId, registrationId));

  return payment!;
};

const submitProofThroughService = async (
  tx: Tx,
  candidate: Person,
  competitionId: string,
  paymentId: string,
): Promise<string> => {
  const proof = await submitManualPaymentProof(
    {
      paymentId,
      submittedByUserId: candidate.id,
      r2Key: `payment-proofs/${competitionId}/${paymentId}/${randomUUID()}`,
      originalFileName: "bukti.jpg",
    },
    tx as never,
  );

  return proof.id;
};

const plantPaymentDeadlineOneDayAgo = async (tx: Tx, paymentId: string): Promise<void> => {
  await tx
    .update(financePayments)
    .set({ dueAt: new Date(Date.now() - DAY_MS) })
    .where(eq(financePayments.id, paymentId));
};

const readProofStatus = async (tx: Tx, proofId: string): Promise<string> => {
  const [proof] = await tx
    .select({ status: financeManualPaymentProofs.status })
    .from(financeManualPaymentProofs)
    .where(eq(financeManualPaymentProofs.id, proofId));

  return proof!.status;
};

const readWorkspaceRow = async (tx: Tx, workspaceId: string) => {
  const [row] = await tx.select().from(institutions).where(eq(institutions.id, workspaceId));

  return row!;
};

const readMembership = async (tx: Tx, workspaceId: string, person: Person) => {
  const [row] = await tx
    .select({
      id: institutionMemberships.id,
      status: institutionMemberships.status,
      membershipRole: institutionMemberships.membershipRole,
    })
    .from(institutionMemberships)
    .where(
      and(
        eq(institutionMemberships.institutionId, workspaceId),
        eq(institutionMemberships.userId, person.id),
      ),
    );

  return row!;
};

const deleteAccountOf = (tx: Tx, operator: Person, target: Person) =>
  run(tx, operator.id, target.id, {
    confirmUsername: target.username,
    reason: "permintaan pemilik",
  });

/** Read after a refusal: the target is active, the workspace is as it was, and storage was never reached. */
const expectNothingWritten = async (
  tx: Tx,
  target: Person,
  workspace: Workspace,
  before: { slug: string; displayName: string | null },
): Promise<void> => {
  const user = await readUser(tx, target.id);
  expect(user!.status).toBe("active");

  const row = await readWorkspaceRow(tx, workspace.id);
  expect(row.slug).toBe(before.slug);
  expect(row.displayName).toBe(before.displayName);
  expect(row.suspendedAt).toBeNull();

  expect(r2.listed).toEqual([]);
  expect(r2.deleted).toEqual([]);
};

const expectScrubbed = (
  row: Awaited<ReturnType<typeof readWorkspaceRow>>,
  workspace: Workspace,
) => {
  expect(row.displayName).toBe("Institusi dihapus");
  expect(row.slug).toBe(`deleted-${workspace.id}`);
  expect(row.suspendedAt).not.toBeNull();
  expect(row.about).toBeNull();
  expect(row.contactName).toBeNull();
  expect(row.contactEmail).toBeNull();
  expect(row.contactPhone).toBeNull();
  expect(row.websiteUrl).toBeNull();
  expect(row.logoR2Key).toBeNull();
  expect(row.bannerR2Key).toBeNull();
};

beforeEach(() => {
  r2.available = true;
  r2.objects = [];
  r2.listed = [];
  r2.deleted = [];
  r2.modifiedAt = {};
  r2.failFrom = null;
  r2.beforeReadingObjectHead = null;
  institutionLock.afterTaking = null;

  for (const spy of Object.values(enqueueSpies)) {
    spy.mockReset();
    spy.mockResolvedValue({});
  }
});

describe.skipIf(skipWithoutDatabase)("deidentifyAccount", () => {
  describe("the refusals, none of which removes anything", () => {
    it("refuses 503 when storage is not configured, before it reads the target", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        r2.available = false;

        const error = await expectCode(
          run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          }),
          "deidentify_storage_unavailable",
          503,
        );

        expect(error.message).not.toContain(f.target);
        expect(r2.listed).toEqual([]);
        expect(r2.deleted).toEqual([]);
      });
    });

    it("refuses 400 when the reason is empty once trimmed", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        await expectCode(
          run(tx, f.operator, f.target, { confirmUsername: f.targetUsername, reason: "   " }),
          "deidentify_reason_required",
          400,
        );

        expect(r2.deleted).toEqual([]);
      });
    });

    it("refuses when the operator targets their own account", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        const error = await rejection(
          run(tx, f.operator, f.operator, {
            confirmUsername: `deident_ops_${f.suffix}`,
            reason: "permintaan pemilik",
          }),
        );

        expect(error).toBeInstanceOf(OperatorActorError);
        expect((error as OperatorActorError).code).toBe("operator_actor_is_target");
        expect(r2.deleted).toEqual([]);
      });
    });

    it("refuses 404 for an account that does not exist", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        await expectCode(
          run(tx, f.operator, randomUUID(), {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          }),
          "deidentify_account_not_found",
          404,
        );
      });
    });

    // Both internal operator roles, because the refusal names a pair: an account the platform's own
    // tooling operates is not one that tooling deletes, whichever of the two it holds.
    it.each(["platform_ops", "finance_ops"] as const)(
      "refuses 403 when the target is itself an operator account: %s",
      async (operatorRole) => {
        await inRollback(async (tx) => {
          const f = await buildFixture(tx);
          const otherOperator = randomUUID();
          const otherUsername = `deident_ops2_${f.suffix}`;

          await tx.insert(users).values({
            id: otherOperator,
            email: `deident_ops2_${f.suffix}@example.test`,
            username: otherUsername,
            name: "Second Ops Fixture",
            role: operatorRole,
            candidateVerifiedAt: new Date(),
          });

          await expectCode(
            run(tx, f.operator, otherOperator, {
              confirmUsername: otherUsername,
              reason: "permintaan pemilik",
            }),
            "deidentify_target_is_operator",
            403,
          );

          expect(r2.deleted).toEqual([]);
        });
      },
    );

    it("refuses 400 when the typed confirmation differs, casing included", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        await expectCode(
          run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername.toUpperCase(),
            reason: "permintaan pemilik",
          }),
          "deidentify_confirmation_mismatch",
          400,
        );

        expect(r2.deleted).toEqual([]);
      });
    });

    it("does not refuse for a full institution that has another active owner", async () => {
      // The narrowing is the point of the predicate: it is LAST active owner, so an institution with
      // a second one must not stop the action.
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const shared = randomUUID();

        await tx.insert(institutions).values({
          id: shared,
          slug: `shared2-${f.suffix}`,
          institutionType: "company",
          displayName: "Shared Fixture Two",
          status: "active",
        });

        await tx.insert(institutionMemberships).values([
          {
            id: randomUUID(),
            institutionId: shared,
            userId: f.target,
            membershipRole: "institution_owner",
            status: "active",
          },
          {
            id: randomUUID(),
            institutionId: shared,
            userId: f.bystander,
            membershipRole: "institution_owner",
            status: "active",
          },
        ]);

        const result = await run(tx, f.operator, f.target, {
          confirmUsername: f.targetUsername,
          reason: "permintaan pemilik",
        });

        expect(result.soleOwnedInstitutionIds).toEqual([f.institution]);
        expect(await countRows(tx, "institution_memberships", "user_id", f.target)).toBe(2);
      });
    });

    it("refuses 409 when the target captains teams that are still forming", async () => {
      // Two, against a fixture whose own team is cancelled: the refusal counts them and puts the
      // count in the message, so a check that found the cancelled team as well would say three.
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const cabangId = await plantCabangFromCompetition(tx, f.competition);

        await tx.insert(teams).values([
          {
            id: randomUUID(),
            competitionId: f.competition,
            categoryId: cabangId,
            name: `Forming A ${f.suffix}`,
            captainId: f.target,
            status: "forming",
          },
          {
            id: randomUUID(),
            competitionId: f.competition,
            categoryId: cabangId,
            name: `Forming B ${f.suffix}`,
            captainId: f.target,
            status: "forming",
          },
        ]);

        const error = await expectCode(
          run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          }),
          "deidentify_team_captain",
          409,
        );

        expect(error.message).toContain("dari 2 tim");
        expect(error.details).toEqual({ teamCount: 2 });
        expect(r2.deleted).toEqual([]);
      });
    });

    it.each(["submitted", "cancelled"] as const)(
      "does not refuse for a team the target captains whose status is %s",
      async (status) => {
        await inRollback(async (tx) => {
          const f = await buildFixture(tx);

          await tx.update(teams).set({ status }).where(eq(teams.id, f.team));

          const result = await run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          });

          expect(result.soleOwnedInstitutionIds).toEqual([f.institution]);
        });
      },
    );

    it("refuses 409 already-done for an account that is deactivated with no objects left", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        await tx.update(users).set({ status: "deactivated" }).where(eq(users.id, f.target));
        r2.objects = [];

        await expectCode(
          run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          }),
          "deidentify_already_done",
          409,
        );

        expect(r2.deleted).toEqual([]);
      });
    });

    it("refuses 409 already-done even for a deactivated target whose objects are still there", async () => {
      // The status is the whole of the signal, and the R2 listing the pre-read used to make is gone:
      // an account in this state is one an upload raced, and re-opening it would run a delete against
      // a person the action has already finished with. What the assertion below adds to the one
      // before it is the bucket: the refusal lands before anything is removed, so the object that
      // raced in is still there afterwards.
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        await tx.update(users).set({ status: "deactivated" }).where(eq(users.id, f.target));

        await expectCode(
          run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          }),
          "deidentify_already_done",
          409,
        );

        expect(r2.deleted).toEqual([]);
        expect(r2.objects).toContain(`avatars/${f.target}/a.jpg`);
      });
    });
  });

  describe("an institution the account owns alone", () => {
    it("suspends and scrubs a company workspace the account owns alone and keeps its competitions", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        await plantWorkspaceProfile(tx, workspace);

        const draftId = randomUUID();
        await tx.insert(competitions).values({
          id: draftId,
          institutionId: workspace.id,
          slug: `kuis-${uniqueSuffix()}`,
          title: "Kuis draf",
          status: "draft",
          createdByUserId: target.id,
        });
        const published = await plantPublishedCompetition(tx, workspace, false);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([workspace.id]);

        const row = await readWorkspaceRow(tx, workspace.id);
        expectScrubbed(row, workspace);

        expect(
          await countRows(tx, "institution_social_links", "institution_id", workspace.id),
        ).toBe(0);
        expect(
          await countRows(tx, "institution_payment_instructions", "institution_id", workspace.id),
        ).toBe(0);

        const [draft] = await tx.select().from(competitions).where(eq(competitions.id, draftId));
        const [kept] = await tx
          .select()
          .from(competitions)
          .where(eq(competitions.id, published.id));
        expect(draft!.institutionId).toBe(workspace.id);
        expect(draft!.status).toBe("draft");
        expect(kept!.institutionId).toBe(workspace.id);
        expect(kept!.status).toBe("published");

        const keys = profileObjectKeys(workspace);
        expect(r2.deleted).toContain(keys.logo);
        expect(r2.deleted).toContain(keys.banner);

        const audit = await tx
          .select()
          .from(platformOpsAuditLogs)
          .where(eq(platformOpsAuditLogs.targetUserId, target.id));
        const metadata = audit[0]!.metadata as { soleOwnedInstitutionIds: string[] };
        expect(metadata.soleOwnedInstitutionIds).toEqual([workspace.id]);
      });
    });

    it("deletes the contact persons of every hosted competition of a sole-owned workspace and counts them under competition_contacts", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Kontak Pasti ${uniqueSuffix()}`,
          "company",
        );
        const draftId = randomUUID();
        await tx.insert(competitions).values({
          id: draftId,
          institutionId: workspace.id,
          slug: `kuis-kontak-${uniqueSuffix()}`,
          title: "Kuis draf",
          status: "draft",
          createdByUserId: target.id,
        });
        const published = await plantPublishedCompetition(tx, workspace, false);
        const bystander = await plantPerson(tx, "bystander", "host");
        const otherWorkspace = await createWorkspace(
          tx,
          bystander,
          `Kontak Lain ${uniqueSuffix()}`,
          "company",
        );
        const otherPublished = await plantPublishedCompetition(tx, otherWorkspace, false);
        await tx.insert(competitionContacts).values([
          { competitionId: draftId, name: "Satu", phone: "6281700000001", roleLabel: "Panitia" },
          { competitionId: draftId, name: "Dua", phone: "6281700000002", roleLabel: "Panitia" },
          {
            competitionId: published.id,
            name: "Tiga",
            phone: "6281700000003",
            roleLabel: "Panitia",
          },
          {
            competitionId: otherPublished.id,
            name: "Empat",
            phone: "6281700000004",
            roleLabel: "Panitia",
          },
        ]);

        await deleteAccountOf(tx, operator, target);

        const phonesOf = async (competitionId: string) =>
          (
            await tx
              .select({ phone: competitionContacts.phone })
              .from(competitionContacts)
              .where(eq(competitionContacts.competitionId, competitionId))
          ).map((row) => row.phone);
        expect({
          draft: await phonesOf(draftId),
          published: await phonesOf(published.id),
          otherWorkspace: await phonesOf(otherPublished.id),
        }).toEqual({ draft: [], published: [], otherWorkspace: ["6281700000004"] });

        const audit = await tx
          .select()
          .from(platformOpsAuditLogs)
          .where(eq(platformOpsAuditLogs.targetUserId, target.id));
        const metadata = audit[0]!.metadata as { rowsDeleted: Record<string, number> };
        expect(metadata.rowsDeleted.competition_contacts).toBe(3);
      });
    });

    it("account deletion scrubs the tick domain and the Instagram link of a sole-owned workspace", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Centang Domain ${uniqueSuffix()}`,
          "company",
        );
        await tx
          .update(institutions)
          .set({
            verificationStatus: "verified",
            tickPath: "domain",
            tickDomain: "acme.example",
          })
          .where(eq(institutions.id, workspace.id));
        const [request] = await tx
          .insert(institutionVerificationSubmissions)
          .values({
            institutionId: workspace.id,
            submittedByUserId: target.id,
            targetInstitutionType: "company",
            requestedPath: "instagram",
            instagramUrl: "https://instagram.example/centang-domain",
          })
          .returning({ id: institutionVerificationSubmissions.id });

        await deleteAccountOf(tx, operator, target);

        const row = await readWorkspaceRow(tx, workspace.id);
        const [submission] = await tx
          .select({ instagramUrl: institutionVerificationSubmissions.instagramUrl })
          .from(institutionVerificationSubmissions)
          .where(eq(institutionVerificationSubmissions.id, request!.id));
        expect(row.tickDomain).toBeNull();
        expect(row.tickPath).toBe("domain");
        expect(submission!.instagramUrl).toBe("[dihapus]");
      });
    });

    it("scrubs every workspace the account owns alone and leaves a personal workspace it co-owns live and untouched", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const suffix = uniqueSuffix();

        const first = await createWorkspace(tx, target, `Ruang A ${suffix}`, "personal");
        const second = await createWorkspace(tx, target, `Ruang B ${suffix}`, "personal");
        const shared = await createWorkspace(tx, coOwner, `Ruang Bersama ${suffix}`, "personal");
        await addMember(tx, coOwner, shared, target, "institution_owner");

        for (const workspace of [first, second, shared]) {
          await plantWorkspaceProfile(tx, workspace);
        }

        const sharedBefore = await readWorkspaceRow(tx, shared.id);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([first.id, second.id].sort());

        for (const workspace of [first, second]) {
          expectScrubbed(await readWorkspaceRow(tx, workspace.id), workspace);
          expect(
            await countRows(tx, "institution_social_links", "institution_id", workspace.id),
          ).toBe(0);

          const prefixes = deidentificationObjectPrefixes({
            userId: target.id,
            registrations: [],
            soleOwnedInstitutionIds: [workspace.id],
          });
          for (const prefix of prefixes) {
            expect(r2.listed, `${prefix} was never listed`).toContain(prefix);
          }

          const keys = profileObjectKeys(workspace);
          expect(r2.deleted).toContain(keys.logo);
          expect(r2.deleted).toContain(keys.banner);
        }

        const sharedAfter = await readWorkspaceRow(tx, shared.id);
        expect(sharedAfter.displayName).toBe(sharedBefore.displayName);
        expect(sharedAfter.slug).toBe(sharedBefore.slug);
        expect(sharedAfter.about).toBe(sharedBefore.about);
        expect(sharedAfter.contactEmail).toBe(sharedBefore.contactEmail);
        expect(sharedAfter.logoR2Key).toBe(sharedBefore.logoR2Key);
        expect(sharedAfter.bannerR2Key).toBe(sharedBefore.bannerR2Key);
        expect(sharedAfter.suspendedAt).toBeNull();
        expect(await countRows(tx, "institution_social_links", "institution_id", shared.id)).toBe(
          1,
        );
        expect(r2.listed.some((prefix) => prefix.includes(shared.id))).toBe(false);

        const sharedKeys = profileObjectKeys(shared);
        expect(r2.objects).toContain(sharedKeys.logo);
        expect(r2.objects).toContain(sharedKeys.banner);

        const targetMembership = await readMembership(tx, shared.id, target);
        expect(targetMembership.status).toBe("revoked");

        const coOwnerMembership = await readMembership(tx, shared.id, coOwner);
        expect(coOwnerMembership.status).toBe("active");
        expect(coOwnerMembership.membershipRole).toBe("institution_owner");
      });
    });

    it("refuses the last owner of a company workspace with a staff member and writes nothing", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const staff = await plantPerson(tx, "staff", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Penyelenggara ${uniqueSuffix()}`,
          "company",
        );
        await addMember(tx, target, workspace, staff, "institution_staff");
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_last_owner",
          409,
        );

        expect(error.message).toBe(
          `Akun ini pemilik terakhir institusi: ${workspace.slug}. Pindahkan kepemilikan terlebih dahulu.`,
        );
        expect(error.details).toEqual({ institutionSlugs: [workspace.slug] });
        await expectNothingWritten(tx, target, workspace, before);
        expect((await readMembership(tx, workspace.id, target)).status).toBe("active");
      });
    });

    it("refuses the last owner of a personal workspace with a staff member", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const staff = await plantPerson(tx, "staff", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Ruang Pribadi ${uniqueSuffix()}`,
          "personal",
        );
        await addMember(tx, target, workspace, staff, "institution_staff");
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_last_owner",
          409,
        );

        expect(error.message).toBe(
          `Akun ini pemilik terakhir institusi: ${workspace.slug}. Pindahkan kepemilikan terlebih dahulu.`,
        );
        await expectNothingWritten(tx, target, workspace, before);
      });
    });

    it("scrubs a workspace owned alone with a published competition, keeps the competition and its registration, and syncs its search document", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const candidate = await plantPerson(tx, "candidate", "candidate");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        const competition = await plantPublishedCompetition(tx, workspace, false);
        const registrationId = await registerThroughService(tx, candidate, competition.id);

        const listedBefore = await listPublicCompetitions(
          { institutionSlug: workspace.slug },
          tx as never,
        );
        const [registrationBefore] = await tx
          .select({ status: competitionRegistrations.status })
          .from(competitionRegistrations)
          .where(eq(competitionRegistrations.id, registrationId));

        expect(listedBefore.data.map((item) => item.id)).toContain(competition.id);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([workspace.id]);

        const [kept] = await tx
          .select()
          .from(competitions)
          .where(eq(competitions.id, competition.id));
        expect(kept!.status).toBe("published");
        expect(kept!.institutionId).toBe(workspace.id);

        const [registrationAfter] = await tx
          .select({ status: competitionRegistrations.status })
          .from(competitionRegistrations)
          .where(eq(competitionRegistrations.id, registrationId));
        expect(registrationAfter!.status).toBe(registrationBefore!.status);

        const listedAfter = await listPublicCompetitions(
          { institutionSlug: `deleted-${workspace.id}` },
          tx as never,
        );
        expect(listedAfter.data).toEqual([]);

        const detail = await getPublicCompetitionDetail(
          `deleted-${workspace.id}`,
          competition.slug,
          tx as never,
        );
        expect(detail).toBeNull();

        expect(enqueueSpies.enqueueCompetitionSearchSync).toHaveBeenCalledTimes(1);
        expect(enqueueSpies.enqueueCompetitionSearchSync).toHaveBeenCalledWith({
          competitionId: competition.id,
          action: "upsert",
        });
      });
    });

    it("refuses while a transfer proof of a workspace owned alone waits for review, even past its deadline", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const candidate = await plantPerson(tx, "candidate", "candidate");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        await plantWorkspaceProfile(tx, workspace);
        await plantChargingSetup(tx, workspace);
        const competition = await plantPublishedCompetition(tx, workspace, true);
        const registrationId = await registerThroughService(tx, candidate, competition.id);
        const payment = await readPaymentOfRegistration(tx, registrationId);
        const proofId = await submitProofThroughService(tx, candidate, competition.id, payment.id);
        await plantPaymentDeadlineOneDayAgo(tx, payment.id);
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_sole_institution_has_transfer_awaiting_review",
          409,
        );

        expect(error.message).toBe(
          `Institusi yang hanya dikelola akun ini masih punya bukti transfer yang menunggu pemeriksaan: ${workspace.slug}. Periksa buktinya dulu.`,
        );
        expect(error.details).toEqual({ institutionSlugs: [workspace.slug] });
        await expectNothingWritten(tx, target, workspace, before);
        expect(await readProofStatus(tx, proofId)).toBe("pending_review");
      });
    });

    it("proceeds when the only proof of a workspace owned alone is verified and its payment succeeded", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const candidate = await plantPerson(tx, "candidate", "candidate");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        await plantWorkspaceProfile(tx, workspace);
        await plantChargingSetup(tx, workspace);
        const competition = await plantPublishedCompetition(tx, workspace, true);
        const registrationId = await registerThroughService(tx, candidate, competition.id);
        const paymentBefore = await readPaymentOfRegistration(tx, registrationId);
        const proofId = await submitProofThroughService(
          tx,
          candidate,
          competition.id,
          paymentBefore.id,
        );
        await verifyManualPaymentProof(workspace.id, target.id, proofId, tx as never);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([workspace.id]);
        expect((await readWorkspaceRow(tx, workspace.id)).suspendedAt).not.toBeNull();
        expect(await readProofStatus(tx, proofId)).toBe("verified");

        const paymentAfter = await readPaymentOfRegistration(tx, registrationId);
        expect(paymentAfter.grossAmount).toBe(paymentBefore.grossAmount);
        expect(paymentAfter.dueAt).toEqual(paymentBefore.dueAt);
      });
    });

    it("refuses while a workspace owned alone receives a priced payment still open before its deadline", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const candidate = await plantPerson(tx, "candidate", "candidate");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        await plantWorkspaceProfile(tx, workspace);
        await plantChargingSetup(tx, workspace);
        const competition = await plantPublishedCompetition(tx, workspace, true);
        await registerThroughService(tx, candidate, competition.id);
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_sole_institution_has_open_payment",
          409,
        );

        expect(error.message).toBe(
          `Institusi yang hanya dikelola akun ini masih punya pembayaran peserta yang belum selesai: ${workspace.slug}. Tunggu sampai batas waktunya lewat atau pembayarannya selesai.`,
        );
        expect(error.details).toEqual({ institutionSlugs: [workspace.slug] });
        await expectNothingWritten(tx, target, workspace, before);
      });
    });

    it("proceeds when the open payment's deadline has passed and the sweep has not run yet", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const candidate = await plantPerson(tx, "candidate", "candidate");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        await plantWorkspaceProfile(tx, workspace);
        await plantChargingSetup(tx, workspace);
        const competition = await plantPublishedCompetition(tx, workspace, true);
        const registrationId = await registerThroughService(tx, candidate, competition.id);
        const payment = await readPaymentOfRegistration(tx, registrationId);
        await plantPaymentDeadlineOneDayAgo(tx, payment.id);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([workspace.id]);
        expect((await readWorkspaceRow(tx, workspace.id)).suspendedAt).not.toBeNull();
      });
    });

    it("refuses while a workspace owned alone has a pending invitation", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const invitee = await plantPerson(tx, "invitee", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        const invitation = await createInstitutionInvitation(
          target.id,
          workspace.slug,
          { invitedIdentifier: invitee.username, invitedRole: "institution_staff" },
          tx as never,
        );
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_sole_institution_has_open_invitation",
          409,
        );

        const [stored] = await tx
          .select({ status: institutionInvitations.status })
          .from(institutionInvitations)
          .where(eq(institutionInvitations.id, invitation.id));
        expect(stored!.status).toBe("pending");
        expect(error.message).toBe(
          `Institusi yang hanya dikelola akun ini masih punya undangan terbuka: ${workspace.slug}. Batalkan undangannya dulu.`,
        );
        expect(error.details).toEqual({ institutionSlugs: [workspace.slug] });
        await expectNothingWritten(tx, target, workspace, before);
      });
    });

    it("refuses while a workspace owned alone has an invitation waiting for an account", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        const invitation = await createInstitutionInvitation(
          target.id,
          workspace.slug,
          {
            invitedIdentifier: `calon_${uniqueSuffix()}@example.test`,
            invitedRole: "institution_staff",
          },
          tx as never,
        );
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_sole_institution_has_open_invitation",
          409,
        );

        const [stored] = await tx
          .select({ status: institutionInvitations.status })
          .from(institutionInvitations)
          .where(eq(institutionInvitations.id, invitation.id));
        expect(stored!.status).toBe("pending_claim");
        expect(error.message).toBe(
          `Institusi yang hanya dikelola akun ini masih punya undangan terbuka: ${workspace.slug}. Batalkan undangannya dulu.`,
        );
        await expectNothingWritten(tx, target, workspace, before);
      });
    });

    it("proceeds when the only invitation of a workspace owned alone has expired", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const invitee = await plantPerson(tx, "invitee", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        const invitation = await createInstitutionInvitation(
          target.id,
          workspace.slug,
          { invitedIdentifier: invitee.username, invitedRole: "institution_staff" },
          tx as never,
        );
        await tx
          .update(institutionInvitations)
          .set({ expiresAt: new Date(Date.now() - DAY_MS) })
          .where(eq(institutionInvitations.id, invitation.id));

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([workspace.id]);
        expect((await readWorkspaceRow(tx, workspace.id)).suspendedAt).not.toBeNull();
      });
    });

    it("deletes a staff note filed against a workspace the account owns alone", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        await tx.insert(platformOpsNotes).values({
          id: randomUUID(),
          targetInstitutionId: workspace.id,
          note: "Catatan operator tentang institusi ini",
          createdById: operator.id,
        });

        await deleteAccountOf(tx, operator, target);

        expect(
          await countRows(tx, "platform_ops_notes", "target_institution_id", workspace.id),
        ).toBe(0);
      });
    });
  });

  describe("a workspace named or addressed after the account's username", () => {
    it("refuses while a workspace the account co-owns is named after its username, and writes nothing", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `${target.username}'s Institution`,
          "personal",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_institution_named_after_username",
          409,
        );

        expect(error.message).toBe(`Ganti nama dan alamat institusi ${workspace.slug} dulu.`);
        expect(error.details).toEqual({ institutionSlugs: [workspace.slug] });
        await expectNothingWritten(tx, target, workspace, before);
        expect((await readMembership(tx, workspace.id, target)).status).toBe("active");
      });
    });

    it("refuses while a workspace the account co-owns is addressed at its username, and writes nothing", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Ruang Lama ${uniqueSuffix()}`,
          "personal",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");
        const addressed = await plantUsernameSlug(tx, workspace, target);
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_institution_named_after_username",
          409,
        );

        expect(error.message).toBe(`Ganti nama dan alamat institusi ${addressed.slug} dulu.`);
        await expectNothingWritten(tx, target, addressed, before);
        expect((await readMembership(tx, workspace.id, target)).status).toBe("active");
      });
    });

    it("deletes the sole owner of a workspace addressed at its username and readdresses the workspace", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Ruang Pribadi ${uniqueSuffix()}`,
          "personal",
        );
        const addressed = await plantUsernameSlug(tx, workspace, target);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([workspace.id]);
        expectScrubbed(await readWorkspaceRow(tx, workspace.id), addressed);
        expect((await readUser(tx, target.id))!.status).toBe("deactivated");
        expect((await readMembership(tx, workspace.id, target)).status).toBe("revoked");
      });
    });

    it("proceeds once the co-owned workspace is renamed and given a new address", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `${target.username}'s Institution`,
          "personal",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");
        const suffix = uniqueSuffix();
        await updateInstitutionWorkspaceForOwnerBySlug(
          target.id,
          workspace.slug,
          { displayName: `Ruang Baru ${suffix}`, slug: `ruang-baru-${suffix}` },
          tx as never,
        );

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([]);
        expect((await readMembership(tx, workspace.id, target)).status).toBe("revoked");
        expect((await readMembership(tx, workspace.id, coOwner)).status).toBe("active");
        const row = await readWorkspaceRow(tx, workspace.id);
        expect(row.displayName).toBe(`Ruang Baru ${suffix}`);
        expect(row.slug).toBe(`ruang-baru-${suffix}`);
        expect(row.suspendedAt).toBeNull();
      });
    });

    it("refuses while the account is staff of a workspace named after its username, and writes nothing", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          coOwner,
          `${target.username}'s Institution`,
          "personal",
        );
        await addMember(tx, coOwner, workspace, target, "institution_staff");
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_institution_named_after_username",
          409,
        );

        expect(error.message).toBe(`Ganti nama dan alamat institusi ${workspace.slug} dulu.`);
        await expectNothingWritten(tx, target, workspace, before);
        const membership = await readMembership(tx, workspace.id, target);
        expect(membership.status).toBe("active");
        expect(membership.membershipRole).toBe("institution_staff");
      });
    });

    it("proceeds when the account's owner membership of a workspace named after its username has ended", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `${target.username}'s Institution`,
          "personal",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");
        await endMembership(tx, workspace, target);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([]);
        expect((await readMembership(tx, workspace.id, coOwner)).status).toBe("active");
        const row = await readWorkspaceRow(tx, workspace.id);
        expect(row.displayName).toBe(`${target.username}'s Institution`);
        expect(row.suspendedAt).toBeNull();
      });
    });

    it("refuses while the account was demoted to staff of a workspace addressed at its username, and writes nothing", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Ruang Lama ${uniqueSuffix()}`,
          "personal",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");
        const addressed = await plantUsernameSlug(tx, workspace, target);
        await changeMemberRole(
          target.id,
          addressed.slug,
          (await readMembership(tx, workspace.id, target)).id,
          "institution_staff",
          tx as unknown as Database,
        );
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_institution_named_after_username",
          409,
        );

        expect(error.message).toBe(`Ganti nama dan alamat institusi ${addressed.slug} dulu.`);
        await expectNothingWritten(tx, target, addressed, before);
        const membership = await readMembership(tx, workspace.id, target);
        expect(membership.status).toBe("active");
        expect(membership.membershipRole).toBe("institution_staff");
      });
    });

    it("refuses while the account was removed from a workspace addressed at its username, and writes nothing", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Ruang Lama ${uniqueSuffix()}`,
          "personal",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");
        const addressed = await plantUsernameSlug(tx, workspace, target);
        const targetMembershipId = (await readMembership(tx, workspace.id, target)).id;
        await changeMemberRole(
          target.id,
          addressed.slug,
          targetMembershipId,
          "institution_staff",
          tx as unknown as Database,
        );
        await removeMember(
          coOwner.id,
          addressed.slug,
          targetMembershipId,
          tx as unknown as Database,
        );
        const before = await readWorkspaceRow(tx, workspace.id);

        const error = await expectCode(
          deleteAccountOf(tx, operator, target),
          "deidentify_institution_named_after_username",
          409,
        );

        expect(error.message).toBe(`Ganti nama dan alamat institusi ${addressed.slug} dulu.`);
        await expectNothingWritten(tx, target, addressed, before);
        expect((await readMembership(tx, workspace.id, target)).status).toBe("revoked");
      });
    });

    it("refuses when a co-owner names the workspace after the username after the first read, and writes nothing", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Ruang Kerja ${uniqueSuffix()}`,
          "personal",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");

        // The rename lands after the first read and before the rehearsal, so only the rehearsal
        // and the commit can see it.
        const error = await expectCode(
          run(
            tx,
            operator.id,
            target.id,
            { confirmUsername: target.username, reason: "permintaan pemilik" },
            {
              beforeTransaction: {
                nth: 2,
                run: async () => {
                  await updateInstitutionWorkspaceForOwnerBySlug(
                    coOwner.id,
                    workspace.slug,
                    { displayName: `${target.username}'s Institution` },
                    tx as never,
                  );
                },
              },
            },
          ),
          "deidentify_institution_named_after_username",
          409,
        );

        expect(error.message).toBe(`Ganti nama dan alamat institusi ${workspace.slug} dulu.`);
        await expectNothingWritten(tx, target, workspace, {
          slug: workspace.slug,
          displayName: `${target.username}'s Institution`,
        });
        expect((await readMembership(tx, workspace.id, target)).status).toBe("active");
      });
    });

    it("deletes the account when a workspace it never joined sits at its username address, and leaves that workspace as it is", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          coOwner,
          `Ruang Orang Lain ${uniqueSuffix()}`,
          "personal",
        );
        const addressed = await plantUsernameSlug(tx, workspace, target);
        const before = await readWorkspaceRow(tx, workspace.id);

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([]);
        expect((await readUser(tx, target.id))!.status).toBe("deactivated");
        const row = await readWorkspaceRow(tx, workspace.id);
        expect(row.slug).toBe(addressed.slug);
        expect(row.displayName).toBe(before.displayName);
        expect(row.suspendedAt).toBeNull();
      });
    });
  });

  describe("a full run against the seeded account", () => {
    it("removes, scrubs and accounts for everything the fixture planted", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        const result = await run(tx, f.operator, f.target, {
          confirmUsername: f.targetUsername,
          reason: "  permintaan melalui email  ",
        });

        expect(result.soleOwnedInstitutionIds).toEqual([f.institution]);

        // ---- storage -------------------------------------------------------------------------
        expect(result.objectsDeleted).toBe(expectedDeletedKeys(f).length);
        expect([...r2.deleted].sort()).toEqual([...expectedDeletedKeys(f)].sort());

        for (const prefix of expectedPrefixes(f)) {
          expect(r2.listed, `${prefix} was never listed`).toContain(prefix);
        }

        expect(r2.listed.some((prefix) => prefix.startsWith("payment-proofs/"))).toBe(false);
        expect(r2.deleted.some((key) => key.startsWith("payment-proofs/"))).toBe(false);
        expect(r2.objects).toContain(`payment-proofs/${f.competition}/${f.payment}/proof.jpg`);
        expect(r2.objects).toContain(`avatars/${f.bystander}/other.jpg`);

        // ---- the tombstone -------------------------------------------------------------------
        const user = await readUser(tx, f.target);

        expect(user).toBeDefined();
        expect(user!.name).toBe("Akun dihapus");
        expect(user!.email).toBe(`deleted+${f.target}@deleted.invalid`);
        expect(user!.username).toBe(`deleted-${f.target}`);
        expect(user!.image).toBeNull();
        expect(user!.status).toBe("deactivated");
        expect(user!.suspendedAt).not.toBeNull();
        expect(user!.suspensionReason).toBe("Akun dihapus atas permintaan pemilik");
        // Not what this action is about, and a reader of the trail still needs them.
        expect(user!.candidateVerifiedAt).not.toBeNull();
        expect(user!.recruiterVerificationTier).toBe("unverified");

        // ---- every DELETE set is empty for U --------------------------------------------------
        const perTarget: [string, string][] = [
          ["accounts", "user_id"],
          ["sessions", "user_id"],
          ["user_password_credentials", "user_id"],
          ["user_email_verification_tokens", "user_id"],
          ["user_password_reset_tokens", "user_id"],
          ["mfa_factors", "user_id"],
          ["mfa_recovery_codes", "user_id"],
          ["connected_app_grants", "user_id"],
          ["user_platform_roles", "user_id"],
          ["profile_certifications", "user_id"],
          ["profile_educations", "user_id"],
          ["profile_experiences", "user_id"],
          ["profile_skills", "user_id"],
          ["profile_skill_links", "user_id"],
          ["profile_social_links", "user_id"],
          ["notifications", "user_id"],
          ["competition_saves", "user_id"],
          ["competition_review_upvotes", "user_id"],
          ["registration_seen_marks", "user_id"],
          ["candidate_profiles", "user_id"],
          ["platform_ops_notes", "target_user_id"],
          ["recruiter_verification_submissions", "user_id"],
          ["host_organization_emails", "user_id"],
          ["organization_email_challenges", "user_id"],
          ["institution_invitations", "target_user_id"],
          ["team_invitations", "target_user_id"],
        ];

        for (const [table, column] of perTarget) {
          expect(await countRows(tx, table, column, f.target), `${table} still holds a row`).toBe(
            0,
          );
        }

        // The codes, tokens and calls of an app name no user, so they are reached through the grant.
        for (const table of [
          "connected_app_codes",
          "connected_app_tokens",
          "connected_app_calls",
        ]) {
          expect(
            await countRows(tx, table, "grant_id", f.targetGrant),
            `${table} still holds a row`,
          ).toBe(0);
        }

        expect(await countRows(tx, "connected_app_grants", "id", f.bystanderGrant)).toBe(1);
        expect(await countRows(tx, "connected_app_codes", "grant_id", f.bystanderGrant)).toBe(1);
        expect(await countRows(tx, "connected_app_tokens", "grant_id", f.bystanderGrant)).toBe(2);
        expect(await countRows(tx, "connected_app_calls", "grant_id", f.bystanderGrant)).toBe(1);

        // The second platform_ops_notes clause, which the loop above cannot reach: a note that names
        // the personal institution and carries no target_user_id at all.
        expect(
          await countRows(tx, "platform_ops_notes", "target_institution_id", f.institution),
        ).toBe(0);

        // Both invitation rows went, and the second carried no targetUserId at all — it was
        // addressed by an address that resolves to the person.
        expect(await countRows(tx, "institution_invitations", "invited_email", f.targetEmail)).toBe(
          0,
        );
        expect(await countRows(tx, "team_invitations", "invited_email", f.targetEmail)).toBe(0);
        expect(await countRows(tx, "verification_tokens", "identifier", f.targetEmail)).toBe(0);
        expect(
          await countRows(
            tx,
            "recruiter_verification_documents",
            "submission_id",
            f.recruiterSubmission,
          ),
        ).toBe(0);
        expect(
          await countRows(tx, "competition_document_request_files", "request_id", f.request),
        ).toBe(0);

        // The bystander's own row is where it was.
        expect(await countRows(tx, "competition_registrations", "student_id", f.bystander)).toBe(1);
        expect(await countRows(tx, "registration_seen_marks", "user_id", f.bystander)).toBe(1);
        expect(await countRows(tx, "host_organization_emails", "user_id", f.bystander)).toBe(1);
        expect(await countRows(tx, "organization_email_challenges", "user_id", f.bystander)).toBe(
          1,
        );

        // ---- the scrubs -----------------------------------------------------------------------
        const [profile] = await tx
          .select()
          .from(userProfiles)
          .where(eq(userProfiles.userId, f.target))
          .limit(1);

        expect(profile).toBeDefined();
        expect(profile!.displayName).toBe("Akun dihapus");
        expect(profile!.phoneNumber).toBeNull();
        expect(profile!.avatarUrl).toBeNull();
        expect(profile!.avatarR2Key).toBeNull();
        expect(profile!.bannerR2Key).toBeNull();
        expect(profile!.summary).toBeNull();
        expect(profile!.location).toBeNull();
        expect(profile!.resumeR2Key).toBeNull();
        expect(profile!.resumeFileName).toBeNull();
        expect(profile!.resumeSizeBytes).toBeNull();
        expect(profile!.resumeMimeType).toBeNull();
        expect(profile!.resumeUploadedAt).toBeNull();
        expect(profile!.resumePublic).toBe(false);

        const [registration] = await tx
          .select()
          .from(competitionRegistrations)
          .where(eq(competitionRegistrations.id, f.registration))
          .limit(1);

        expect(registration!.internalNotes).toBeNull();
        expect(registration!.status).toBe("confirmed");

        const [resultRow] = await tx
          .select()
          .from(competitionResults)
          .where(eq(competitionResults.registrationId, f.registration))
          .limit(1);

        expect(resultRow!.resultNotes).toBeNull();
        expect(resultRow!.resultLabel).toBe("Juara 1");

        const [submission] = await tx
          .select()
          .from(competitionSubmissions)
          .where(eq(competitionSubmissions.registrationId, f.registration))
          .limit(1);

        expect(submission!.fileKey).toBe("[dihapus]");
        expect(submission!.fileName).toBe("[dihapus]");
        expect(submission!.description).toBeNull();

        const [request] = await tx
          .select()
          .from(competitionDocumentRequests)
          .where(eq(competitionDocumentRequests.id, f.request))
          .limit(1);

        expect(request!.reviewNote).toBeNull();
        expect(request!.title).toBe("Kartu pelajar");
        expect(request!.instructions).toBe("Unggah kartu pelajar");

        const [review] = await tx
          .select()
          .from(competitionReviews)
          .where(eq(competitionReviews.authorUserId, f.target))
          .limit(1);

        expect(review!.body).toBeNull();
        expect(review!.ratingHalves).toBe(10);

        const bystanderReviews = await tx
          .select({ id: competitionReviews.id })
          .from(competitionReviews)
          .where(eq(competitionReviews.authorUserId, f.bystander));
        expect(bystanderReviews).toHaveLength(1);

        const [membership] = await tx
          .select()
          .from(institutionMemberships)
          .where(eq(institutionMemberships.institutionId, f.institution))
          .limit(1);

        expect(membership!.status).toBe("revoked");

        // ---- the personal institution ---------------------------------------------------------
        const [institution] = await tx
          .select()
          .from(institutions)
          .where(eq(institutions.id, f.institution))
          .limit(1);

        expect(institution!.displayName).toBe("Institusi dihapus");
        expect(institution!.slug).toBe(`deleted-${f.institution}`);
        expect(institution!.suspendedAt).not.toBeNull();
        expect(institution!.suspensionReason).toBe("Pemilik akun meminta penghapusan data");
        expect(institution!.description).toBeNull();
        expect(institution!.rejectionReason).toBeNull();
        expect(institution!.logoR2Key).toBeNull();
        expect(institution!.bannerR2Key).toBeNull();
        expect(institution!.about).toBeNull();
        expect(institution!.contactName).toBeNull();
        expect(institution!.contactEmail).toBeNull();
        expect(institution!.contactPhone).toBeNull();
        expect(institution!.websiteUrl).toBeNull();
        // Not text a person wrote, and a reader of the taxonomy still needs them.
        expect(institution!.status).toBe("active");
        expect(institution!.verificationStatus).toBe("verified");
        expect(institution!.institutionType).toBe("personal");

        expect(
          await countRows(tx, "institution_social_links", "institution_id", f.institution),
        ).toBe(0);
        expect(
          await countRows(tx, "institution_payment_instructions", "institution_id", f.institution),
        ).toBe(0);

        const [verificationDocument] = await tx
          .select()
          .from(institutionVerificationDocuments)
          .where(eq(institutionVerificationDocuments.submissionId, f.verificationSubmission))
          .limit(1);

        expect(verificationDocument!.documentType).toBe("[dihapus]");
        expect(verificationDocument!.r2Key).toBe("[dihapus]");
        expect(verificationDocument!.originalFileName).toBe("[dihapus]");
        expect(verificationDocument!.contentType).toBe("[dihapus]");

        // The submission the documents hang off survives, with what it held of the person removed:
        // the name they would have traded under, and the reviewer's prose about them.
        const [verificationSubmission] = await tx
          .select()
          .from(institutionVerificationSubmissions)
          .where(eq(institutionVerificationSubmissions.id, f.verificationSubmission))
          .limit(1);

        expect(verificationSubmission).toBeDefined();
        expect(verificationSubmission!.proposedDisplayName).toBeNull();
        expect(verificationSubmission!.reviewerNotes).toBeNull();
        expect(verificationSubmission!.status).toBe("pending_review");

        // ---- what other people depend on ------------------------------------------------------
        expect(await countRows(tx, "team_memberships", "user_id", f.target)).toBe(1);

        const [teamMembership] = await tx
          .select()
          .from(teamMemberships)
          .where(eq(teamMemberships.userId, f.target))
          .limit(1);

        expect(teamMembership!.status).toBe("active");

        const [team] = await tx.select().from(teams).where(eq(teams.id, f.team)).limit(1);

        expect(team!.captainId).toBe(f.target);
        expect(team!.name).toBe(`Tim ${f.suffix}`);

        const [otherRegistration] = await tx
          .select()
          .from(competitionRegistrations)
          .where(eq(competitionRegistrations.id, f.otherRegistration))
          .limit(1);

        expect(otherRegistration!.internalNotes).toBe("Catatan internal tentang bystander");

        // ---- exactly one audit row, carrying nothing personal ---------------------------------
        const audit = await tx
          .select()
          .from(platformOpsAuditLogs)
          .where(eq(platformOpsAuditLogs.targetUserId, f.target));

        expect(audit.length).toBe(1);
        expect(audit[0]!.eventType).toBe("account_deidentified");
        expect(audit[0]!.actorUserId).toBe(f.operator);
        expect(audit[0]!.reason).toBe("permintaan melalui email");

        const metadata = audit[0]!.metadata as {
          rowsDeleted: Record<string, number>;
          rowsScrubbed: Record<string, number>;
          soleOwnedInstitutionIds: string[];
        };

        expect(metadata.soleOwnedInstitutionIds).toEqual([f.institution]);
        expect(metadata.rowsDeleted.candidate_profiles).toBe(1);
        expect(metadata.rowsDeleted.user_password_reset_tokens).toBe(1);
        expect(metadata.rowsDeleted.notifications).toBe(1);
        expect(metadata.rowsDeleted.competition_review_upvotes).toBe(1);
        expect(metadata.rowsDeleted.registration_seen_marks).toBe(1);
        expect(metadata.rowsDeleted.competition_document_request_files).toBe(1);
        expect(metadata.rowsDeleted.host_organization_emails).toBe(1);
        expect(metadata.rowsDeleted.organization_email_challenges).toBe(1);
        expect(metadata.rowsScrubbed.user_profiles).toBe(1);
        expect(metadata.rowsScrubbed.competition_submissions).toBe(1);
        expect(metadata.rowsScrubbed.competition_submission_descriptions).toBe(1);
        expect(metadata.rowsScrubbed.institutions).toBe(1);
        expect(metadata.rowsScrubbed.institution_verification_submissions).toBe(1);

        const serialised = JSON.stringify(audit[0]);

        for (const personal of [
          f.targetEmail,
          f.targetUsername,
          f.targetName,
          "+628123456789",
          "Bandung",
          "Catatan operator tentang akun ini",
        ]) {
          expect(serialised, `${personal} reached the audit row`).not.toContain(personal);
        }
      });
    });

    it("leaves an account no sign-in path can resolve", async () => {
      // Read-only assertions against the tables the auth paths read. Nothing under
      // `src/server/auth/` is touched by this step; what is shown is that the rows those paths
      // consult no longer answer for the person.
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        await run(tx, f.operator, f.target, {
          confirmUsername: f.targetUsername,
          reason: "permintaan pemilik",
        });

        const byOldAddress = await tx.execute(
          sql`select id from users where lower(email) = lower(${f.targetEmail})`,
        );
        const byOldUsername = await tx.execute(
          sql`select id from users where username = ${f.targetUsername}`,
        );
        const credential = await tx.execute(
          sql`select user_id from user_password_credentials where user_id = ${f.target}`,
        );
        const session = await tx.execute(
          sql`select user_id from sessions where user_id = ${f.target}`,
        );

        expect(byOldAddress.length).toBe(0);
        expect(byOldUsername.length).toBe(0);
        expect(credential.length).toBe(0);
        expect(session.length).toBe(0);

        const live = await readUser(tx, f.target);

        expect(live!.suspendedAt).not.toBeNull();
        expect(live!.status).toBe("deactivated");
      });
    });
  });

  describe("a shared registration", () => {
    it("keeps a teammate's entry when the captain is de-identified, and removes the captain's", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);

        await run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

        // The captain's entry sits under the TEAMMATE's registration, and goes.
        expect(r2.deleted).toContain(t.captainSubmissionKey);
        expect(r2.objects).not.toContain(t.captainSubmissionKey);
        expect(await readSubmissionKey(tx, t.teammateRegistration)).toBe("[dihapus]");
        expect(await readSubmissionDescription(tx, t.teammateRegistration)).toBeNull();

        // The teammate's entry sits under the CAPTAIN's registration, and stays.
        expect(r2.deleted).not.toContain(t.teammateSubmissionKey);
        expect(r2.objects).toContain(t.teammateSubmissionKey);
        expect(await readSubmissionKey(tx, t.captainRegistration)).toBe(t.teammateSubmissionKey);
        expect(await readSubmissionDescription(tx, t.captainRegistration)).toBe("Catatan rekan");

        // Neither registration's own prefix was listed: a team registration's document-request
        // objects are reached by key, off the rows the transaction removes. The only listing under
        // the captain's registration is the sweep of the request the run writes, one level deeper.
        expect(r2.listed.some((prefix) => prefix.endsWith(`/${t.captainRegistration}/`))).toBe(
          false,
        );
        expect(r2.listed.some((prefix) => prefix.endsWith(`/${t.teammateRegistration}/`))).toBe(
          false,
        );
        expect(r2.listed.some((prefix) => prefix.includes(t.teammateRegistration))).toBe(false);
      });
    });

    it("clears the description the target wrote on a teammate's upload and keeps the teammate's file", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);
        await tx
          .update(competitionSubmissions)
          .set({ description: "Ditulis kapten", descriptionById: t.f.target })
          .where(eq(competitionSubmissions.registrationId, t.captainRegistration));

        await run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

        expect(await readSubmissionRow(tx, t.captainRegistration)).toEqual({
          submittedById: t.teammate,
          fileKey: t.teammateSubmissionKey,
          fileName: "mate.pdf",
          description: null,
          descriptionById: null,
        });
        expect(r2.deleted).not.toContain(t.teammateSubmissionKey);
      });
    });

    it("keeps a teammate's description on the target's own upload", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);
        await tx
          .update(competitionSubmissions)
          .set({ description: "Ditulis rekan", descriptionById: t.teammate })
          .where(eq(competitionSubmissions.registrationId, t.teammateRegistration));

        await run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

        expect(await readSubmissionRow(tx, t.teammateRegistration)).toEqual({
          submittedById: t.f.target,
          fileKey: "[dihapus]",
          fileName: "[dihapus]",
          description: "Ditulis rekan",
          descriptionById: t.teammate,
        });
      });
    });

    it("clears a description with no recorded writer on the target's own upload", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);
        await tx
          .update(competitionSubmissions)
          .set({ description: "Tanpa penulis", descriptionById: null })
          .where(eq(competitionSubmissions.registrationId, t.teammateRegistration));

        await run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

        expect(await readSubmissionRow(tx, t.teammateRegistration)).toEqual({
          submittedById: t.f.target,
          fileKey: "[dihapus]",
          fileName: "[dihapus]",
          description: null,
          descriptionById: null,
        });
        expect(await readSubmissionRow(tx, t.captainRegistration)).toEqual({
          submittedById: t.teammate,
          fileKey: t.teammateSubmissionKey,
          fileName: "mate.pdf",
          description: "Catatan rekan",
          descriptionById: t.teammate,
        });
      });
    });

    it("keeps a description with no recorded writer on a teammate's upload", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);
        await tx
          .update(competitionSubmissions)
          .set({ descriptionById: null })
          .where(eq(competitionSubmissions.registrationId, t.captainRegistration));

        await run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

        expect(await readSubmissionRow(tx, t.captainRegistration)).toEqual({
          submittedById: t.teammate,
          fileKey: t.teammateSubmissionKey,
          fileName: "mate.pdf",
          description: "Catatan rekan",
          descriptionById: null,
        });
      });
    });

    it("removes the captain's document-request file under a team registration", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);

        await run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

        // The file records no uploader and its key lies under the prefix of the target's own
        // registration, so it is the target's, team or no team.
        expect(r2.deleted).toContain(t.captainDocumentKey);
        expect(r2.objects).not.toContain(t.captainDocumentKey);
        expect(
          await countRows(tx, "competition_document_request_files", "request_id", t.captainRequest),
        ).toBe(0);
      });
    });

    it("keeps a teammate's document-request file under the registration they captain", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);

        await run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

        // The file records no uploader and its key lies under the prefix of the teammate's
        // registration, not the target's, so it is not the target's to remove.
        expect(r2.deleted).not.toContain(t.memberDocumentKey);
        expect(r2.objects).toContain(t.memberDocumentKey);
        expect(
          await countRows(tx, "competition_document_request_files", "request_id", t.memberRequest),
        ).toBe(1);
      });
    });

    describe("document requests of a team", () => {
      type SharedFixture = Awaited<ReturnType<typeof buildSharedRegistrationFixture>>;

      const asDatabase = (tx: Tx): Database => tx as unknown as Database;

      const PDF_DECLARATION = {
        originalFileName: "scan.pdf",
        contentType: "application/pdf",
        fileSizeBytes: 512,
      };

      const plantTeamRequest = async (
        tx: Tx,
        registrationId: string,
        overrides: Partial<typeof competitionDocumentRequests.$inferInsert> = {},
      ): Promise<string> => {
        const id = randomUUID();
        await tx.insert(competitionDocumentRequests).values({
          id,
          registrationId,
          title: `Surat ${id.slice(0, 6)}`,
          dueAt: new Date(Date.now() + 7 * DAY_MS),
          status: "requested",
          scope: "once_per_team",
          ...overrides,
        });

        return id;
      };

      const uploadThroughService = async (
        tx: Tx,
        userId: string,
        requestId: string,
      ): Promise<string> => {
        const { r2Key } = await prepareRequestDocumentUpload(
          userId,
          requestId,
          PDF_DECLARATION,
          asDatabase(tx),
        );
        r2.objects.push(r2Key);
        await finalizeRequestDocumentUpload(
          userId,
          requestId,
          { r2Key, originalFileName: PDF_DECLARATION.originalFileName },
          asDatabase(tx),
        );

        return r2Key;
      };

      const readRequest = async (tx: Tx, requestId: string) => {
        const [row] = await tx
          .select()
          .from(competitionDocumentRequests)
          .where(eq(competitionDocumentRequests.id, requestId));

        return row!;
      };

      const runOnCaptain = (tx: Tx, t: SharedFixture) =>
        run(tx, t.f.operator, t.f.target, {
          confirmUsername: t.f.targetUsername,
          reason: "permintaan pemilik",
        });

      const plantLegacyFile = async (
        tx: Tx,
        requestId: string,
        r2Key: string,
        uploadedByUserId: string | null,
      ): Promise<void> => {
        await tx.insert(competitionDocumentRequestFiles).values({
          id: randomUUID(),
          requestId,
          r2Key,
          originalFileName: "lama.pdf",
          fileSizeBytes: 512,
          contentType: "application/pdf",
          uploadedByUserId,
        });
        r2.objects.push(r2Key);
      };

      it("a member's upload on the captain's team request stays when the captain is de-identified", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await plantTeamRequest(tx, t.captainRegistration);
          const memberKey = await uploadThroughService(tx, t.teammate, teamRequest);

          await runOnCaptain(tx, t);

          expect(r2.deleted).not.toContain(memberKey);
          expect(r2.objects).toContain(memberKey);
          expect(
            await countRows(tx, "competition_document_request_files", "request_id", teamRequest),
          ).toBe(1);
          const request = await readRequest(tx, teamRequest);
          expect(request.status).toBe("submitted");
          expect(request.scope).toBe("once_per_team");
          expect(request.registrationId).toBe(t.captainRegistration);
        });
      });

      it("the captain's own upload on a team request goes and the request waits again", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await plantTeamRequest(tx, t.captainRegistration);
          const captainKey = await uploadThroughService(tx, t.f.target, teamRequest);

          await runOnCaptain(tx, t);

          expect(r2.deleted).toContain(captainKey);
          expect(
            await countRows(tx, "competition_document_request_files", "request_id", teamRequest),
          ).toBe(0);
          const request = await readRequest(tx, teamRequest);
          expect(request.status).toBe("requested");
          expect(request.submittedAt).toBeNull();
        });
      });

      const buildMovedLegacyRequest = async (tx: Tx, t: SharedFixture) => {
        const request = await plantTeamRequest(tx, t.captainRegistration, { status: "submitted" });
        const legacyKey = `registration-documents/${t.competition}/${t.captainRegistration}/${request}/legacy.pdf`;
        await plantLegacyFile(tx, request, legacyKey, null);

        const outcome = await changeTeamCaptain(tx as never, {
          teamId: t.team,
          fromUserId: t.f.target,
          toUserId: t.teammate,
          newCaptainRegistrationId: t.teammateRegistration,
        });
        expect(outcome).toBe("changed");
        expect((await readRequest(tx, request)).registrationId).toBe(t.teammateRegistration);

        return { request, legacyKey };
      };

      it("a former captain's legacy file on a request moved to the target's row stays", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const { request, legacyKey } = await buildMovedLegacyRequest(tx, t);

          await run(tx, t.f.operator, t.teammate, {
            confirmUsername: t.teammateUsername,
            reason: "permintaan pemilik",
          });

          expect(
            await countRows(tx, "competition_document_request_files", "request_id", request),
          ).toBe(1);
          expect(r2.deleted).not.toContain(legacyKey);
        });
      });

      it("a former captain's legacy file on a moved request goes with the former captain", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const { request, legacyKey } = await buildMovedLegacyRequest(tx, t);

          await runOnCaptain(tx, t);

          expect(
            await countRows(tx, "competition_document_request_files", "request_id", request),
          ).toBe(0);
          expect(r2.deleted).toContain(legacyKey);
          const moved = await readRequest(tx, request);
          expect(moved.registrationId).toBe(t.teammateRegistration);
          expect(moved.status).toBe("requested");
          expect(moved.submittedAt).toBeNull();
        });
      });

      it("a team request keeps the host's note when the captain is de-identified", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await plantTeamRequest(tx, t.captainRegistration, {
            status: "rejected",
            reviewNote: "Tidak terbaca",
          });
          const eachMemberRequest = await plantTeamRequest(tx, t.captainRegistration, {
            status: "rejected",
            reviewNote: "Buram",
            scope: "each_member",
          });

          await runOnCaptain(tx, t);

          expect((await readRequest(tx, teamRequest)).reviewNote).toBe("Tidak terbaca");
          expect((await readRequest(tx, eachMemberRequest)).reviewNote).toBeNull();
        });
      });

      it("the de-identification writes only the requests it locked", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const requestHoldingOnlyMemberFile = await plantTeamRequest(tx, t.captainRegistration, {
            status: "submitted",
          });
          await plantLegacyFile(
            tx,
            requestHoldingOnlyMemberFile,
            `registration-documents/${t.competition}/${t.teammateRegistration}/${requestHoldingOnlyMemberFile}/mate.pdf`,
            t.teammate,
          );
          const teamRequestWithCaptainFile = await plantTeamRequest(tx, t.captainRegistration, {
            status: "submitted",
          });
          await plantLegacyFile(
            tx,
            teamRequestWithCaptainFile,
            `registration-documents/${t.competition}/${t.captainRegistration}/${teamRequestWithCaptainFile}/captain.pdf`,
            t.f.target,
          );
          const before = await readRequest(tx, requestHoldingOnlyMemberFile);

          const selected = await selectDocumentRequestIdsDeidentificationWrites(
            tx as never,
            t.f.target,
            [
              {
                registrationId: t.captainRegistration,
                competitionId: t.competition,
                teamId: t.team,
              },
            ],
          );

          expect(selected).toEqual([t.captainRequest, teamRequestWithCaptainFile].sort());
          expect(selected).not.toContain(requestHoldingOnlyMemberFile);

          await runOnCaptain(tx, t);

          const after = await readRequest(tx, requestHoldingOnlyMemberFile);
          expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
          expect(after.status).toBe("submitted");
        });
      });

      const runOnMember = (tx: Tx, t: SharedFixture) =>
        run(tx, t.f.operator, t.teammate, {
          confirmUsername: t.teammateUsername,
          reason: "permintaan pemilik",
        });

      const askTheTeamOnTheCaptainRow = async (tx: Tx, t: SharedFixture): Promise<string> => {
        const asked = await createDocumentRequest(
          t.f.institution,
          t.competition,
          t.f.bystander,
          t.captainRegistration,
          {
            title: "Surat tim",
            instructions: null,
            dueAt: new Date(Date.now() + 7 * DAY_MS),
            teamScope: "once_per_team",
          },
          asDatabase(tx),
        );

        return asked.requestId;
      };

      const readReopenedCount = async (tx: Tx, targetUserId: string): Promise<unknown> => {
        const audit = await tx
          .select()
          .from(platformOpsAuditLogs)
          .where(eq(platformOpsAuditLogs.targetUserId, targetUserId));
        expect(audit.length).toBe(1);

        return (audit[0]!.metadata as { documentRequestsReopened?: number })
          .documentRequestsReopened;
      };

      it("a member's upload on the captain's team request goes when the member is de-identified", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await askTheTeamOnTheCaptainRow(tx, t);
          const memberKey = await uploadThroughService(tx, t.teammate, teamRequest);

          await runOnMember(tx, t);

          expect(
            await countRows(tx, "competition_document_request_files", "request_id", teamRequest),
          ).toBe(0);
          expect(r2.deleted).toContain(memberKey);
          expect(r2.objects).not.toContain(memberKey);
          const request = await readRequest(tx, teamRequest);
          expect(request.registrationId).toBe(t.captainRegistration);
          expect(request.status).toBe("requested");
          expect(request.submittedAt).toBeNull();
          expect(await readReopenedCount(tx, t.teammate)).toBe(1);
        });
      });

      it("the captain's file on the same request stays when the member is de-identified", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await askTheTeamOnTheCaptainRow(tx, t);
          const captainKey = await uploadThroughService(tx, t.f.target, teamRequest);
          const memberKey = await uploadThroughService(tx, t.teammate, teamRequest);

          await runOnMember(tx, t);

          const remaining = await tx
            .select()
            .from(competitionDocumentRequestFiles)
            .where(eq(competitionDocumentRequestFiles.requestId, teamRequest));
          expect(remaining.map((file) => file.r2Key)).toEqual([captainKey]);
          expect(r2.deleted).not.toContain(captainKey);
          expect(r2.deleted).toContain(memberKey);
          expect((await readRequest(tx, teamRequest)).status).toBe("submitted");
        });
      });

      it("an accepted team request keeps its verdict when the uploader is de-identified", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await askTheTeamOnTheCaptainRow(tx, t);
          const memberKey = await uploadThroughService(tx, t.teammate, teamRequest);
          await reviewDocumentRequest(
            t.f.institution,
            t.f.bystander,
            teamRequest,
            { verdict: "accept", note: null },
            asDatabase(tx),
          );

          await runOnMember(tx, t);

          expect(
            await countRows(tx, "competition_document_request_files", "request_id", teamRequest),
          ).toBe(0);
          expect(r2.deleted).toContain(memberKey);
          expect((await readRequest(tx, teamRequest)).status).toBe("accepted");
        });
      });

      it("a former captain's legacy file moved by a captain offer goes with the former captain", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const request = await plantTeamRequest(tx, t.captainRegistration, {
            status: "submitted",
          });
          const legacyKey = `registration-documents/${t.competition}/${t.captainRegistration}/${request}/legacy.pdf`;
          await plantLegacyFile(tx, request, legacyKey, null);
          const offer = await offerCaptainRole(
            t.f.target,
            t.team,
            { membershipId: await membershipIdOf(asDatabase(tx), t.team, t.teammate) },
            asDatabase(tx),
          );
          if (!offer.ok) throw new Error("the captain offer was refused");
          const accepted = await acceptCaptainOffer(offer.offerId, t.teammate, asDatabase(tx));
          expect(accepted.ok).toBe(true);

          await runOnCaptain(tx, t);

          expect(
            await countRows(tx, "competition_document_request_files", "request_id", request),
          ).toBe(0);
          expect(r2.deleted).toContain(legacyKey);
          const moved = await readRequest(tx, request);
          expect(moved.registrationId).toBe(t.teammateRegistration);
          expect(moved.status).toBe("requested");
          expect(moved.submittedAt).toBeNull();
        });
      });

      it("the request holding a member's upload on the captain's row is in the lock set", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await askTheTeamOnTheCaptainRow(tx, t);
          await uploadThroughService(tx, t.teammate, teamRequest);

          const selected = await selectDocumentRequestIdsDeidentificationWrites(
            tx as never,
            t.teammate,
            [
              {
                registrationId: t.teammateRegistration,
                competitionId: t.competition,
                teamId: t.team,
              },
            ],
          );

          expect(selected).toContain(teamRequest);
          expect(selected).not.toContain(t.captainRequest);
        });
      });

      it("the audit row counts every request the run reopened", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const teamRequest = await askTheTeamOnTheCaptainRow(tx, t);
          await uploadThroughService(tx, t.teammate, teamRequest);
          const ownRequest = await plantTeamRequest(tx, t.teammateRegistration, {
            scope: "each_member",
          });
          await uploadThroughService(tx, t.teammate, ownRequest);

          await runOnMember(tx, t);

          expect(await readReopenedCount(tx, t.teammate)).toBe(2);
        });
      });

      it("a finalize refuses an account de-identified during the upload", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const { r2Key } = await prepareRequestDocumentUpload(
            t.f.target,
            t.captainRequest,
            PDF_DECLARATION,
            asDatabase(tx),
          );
          r2.beforeReadingObjectHead = async () => {
            await runOnCaptain(tx, t);
          };

          const refusal = await rejection(
            finalizeRequestDocumentUpload(
              t.f.target,
              t.captainRequest,
              { r2Key, originalFileName: PDF_DECLARATION.originalFileName },
              asDatabase(tx),
            ),
          );

          expect(refusal).toBeInstanceOf(AccessError);
          expect((refusal as AccessError).code).toBe("unauthenticated");
          expect((refusal as AccessError).status).toBe(401);
          expect(
            await countRows(
              tx,
              "competition_document_request_files",
              "request_id",
              t.captainRequest,
            ),
          ).toBe(0);
          expect(r2.deleted).toContain(r2Key);
        });
      });

      it("a de-identified account that holds no registration loses the document file it uploaded", async () => {
        await inRollback(async (tx) => {
          const f = await buildFixture(tx);
          await tx
            .delete(competitionRegistrations)
            .where(eq(competitionRegistrations.id, f.registration));
          const request = await plantTeamRequest(tx, f.otherRegistration, {
            status: "submitted",
            submittedAt: new Date(),
            scope: "each_member",
          });
          const uploadedKey = `registration-documents/${f.competition}/${f.otherRegistration}/${request}/target.pdf`;
          await plantLegacyFile(tx, request, uploadedKey, f.target);

          await run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          });

          expect(
            await countRows(tx, "competition_document_request_files", "request_id", request),
          ).toBe(0);
          expect(r2.deleted).toContain(uploadedKey);
          const reopened = await readRequest(tx, request);
          expect(reopened.status).toBe("requested");
          expect(reopened.submittedAt).toBeNull();
        });
      });

      it("the storage stage deletes an upload no file row names on a request the run writes", async () => {
        await inRollback(async (tx) => {
          const t = await buildSharedRegistrationFixture(tx);
          const OLDER_THAN_THE_UPLOAD_LINK_MS = 10 * 60 * 1000;
          const captainPrefix = `registration-documents/${t.competition}/${t.captainRegistration}/${t.captainRequest}/`;
          const matePrefix = `registration-documents/${t.competition}/${t.teammateRegistration}/${t.memberRequest}/`;
          const oldUnconfirmed = `${captainPrefix}old-unconfirmed.pdf`;
          const youngUnconfirmed = `${captainPrefix}young-unconfirmed.pdf`;
          const teammatesOldUnconfirmed = `${matePrefix}old-unconfirmed.pdf`;
          const longAgo = new Date(Date.now() - OLDER_THAN_THE_UPLOAD_LINK_MS);
          r2.objects.push(oldUnconfirmed, youngUnconfirmed, teammatesOldUnconfirmed);
          r2.modifiedAt[oldUnconfirmed] = longAgo;
          r2.modifiedAt[youngUnconfirmed] = new Date();
          r2.modifiedAt[teammatesOldUnconfirmed] = longAgo;

          await runOnCaptain(tx, t);

          expect(r2.deleted).toContain(oldUnconfirmed);
          expect(r2.objects).not.toContain(oldUnconfirmed);
          expect(r2.deleted).not.toContain(youngUnconfirmed);
          expect(r2.objects).toContain(youngUnconfirmed);
          expect(r2.deleted).not.toContain(teammatesOldUnconfirmed);
          expect(r2.objects).toContain(teammatesOldUnconfirmed);
        });
      });
    });

    it("removes only the teammate's entry when the teammate is de-identified", async () => {
      await inRollback(async (tx) => {
        const t = await buildSharedRegistrationFixture(tx);

        await run(tx, t.f.operator, t.teammate, {
          confirmUsername: t.teammateUsername,
          reason: "permintaan pemilik",
        });

        // Under the CAPTAIN's registration, and still the teammate's row — so it goes.
        expect(r2.deleted).toContain(t.teammateSubmissionKey);
        expect(r2.objects).not.toContain(t.teammateSubmissionKey);
        expect(await readSubmissionKey(tx, t.captainRegistration)).toBe("[dihapus]");

        expect(r2.deleted).not.toContain(t.captainSubmissionKey);
        expect(r2.objects).toContain(t.captainSubmissionKey);
        expect(await readSubmissionKey(tx, t.teammateRegistration)).toBe(t.captainSubmissionKey);
      });
    });
  });

  describe("a payment instruction a finance snapshot still quotes", () => {
    type SnapshotInstructions = Omit<
      typeof financePaymentInstructionSnapshots.$inferInsert,
      "id" | "paymentId" | "capturedAt"
    >;

    const COMPLETE_BANK_ACCOUNT = {
      bankName: "Bank Contoh",
      accountNumber: "1234567890",
      accountHolderName: "Rina Fixture",
    };

    const fixtureQrisKey = (f: Fixture): string => `payment-instructions/${f.institution}/qris.png`;

    // One payment to the fixture's institution for each entry, each with its own snapshot.
    const plantSnapshottedPayments = async (
      tx: Tx,
      f: Fixture,
      snapshots: SnapshotInstructions[],
    ): Promise<void> => {
      const [rule] = await tx
        .insert(financeFeeRules)
        .values({
          institutionId: f.institution,
          currency: "IDR",
          basisPoints: 0,
          flatAmount: 0,
          effectiveFrom: new Date("2020-01-01T00:00:00Z"),
        })
        .returning({ id: financeFeeRules.id });

      for (const snapshot of snapshots) {
        const [payment] = await tx
          .insert(financePayments)
          .values({
            payerUserId: f.bystander,
            receivingInstitutionId: f.institution,
            origin: "gateway",
            subjectType: "competition_registration",
            competitionRegistrationId: f.registration,
            currency: "IDR",
            grossAmount: 100_000,
            feeRuleId: rule!.id,
            feeBasisPoints: 0,
            feeFlatAmount: 0,
            platformFeeAmount: 0,
            institutionNetAmount: 100_000,
          })
          .returning({ id: financePayments.id });

        await tx
          .insert(financePaymentInstructionSnapshots)
          .values({ paymentId: payment!.id, ...snapshot });
      }
    };

    const deleteFixtureTarget = (tx: Tx, f: Fixture) =>
      run(tx, f.operator, f.target, {
        confirmUsername: f.targetUsername,
        reason: "permintaan pemilik",
      });

    const readSnapshotsNaming = (tx: Tx, qrisKey: string) =>
      tx
        .select()
        .from(financePaymentInstructionSnapshots)
        .where(eq(financePaymentInstructionSnapshots.qrisR2Key, qrisKey));

    const expectQrisObjectKept = (f: Fixture, objectsBefore: string[]): void => {
      const qrisKey = fixtureQrisKey(f);
      const deleted = expectedDeletedKeys(f).filter((key) => key !== qrisKey);
      const left = objectsBefore.filter((key) => !deleted.includes(key));

      expect([...r2.deleted].sort()).toEqual([...deleted].sort());
      expect([...r2.objects].sort()).toEqual([...left].sort());
      expect(r2.objects).toContain(qrisKey);
    };

    it("keeps the QRIS object the snapshot names, and removes the one it does not", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const referencedKey = fixtureQrisKey(f);
        const orphanKey = `payment-instructions/${f.institution}/old-qris.png`;

        r2.objects.push(orphanKey);

        // The snapshot names the SAME key the fixture already put in the bucket, so the object is
        // both inside the prefix this run lists and quoted by a row that outlives the account. The
        // row holds no bank account.
        await plantSnapshottedPayments(tx, f, [{ qrisR2Key: referencedKey }]);

        const result = await deleteFixtureTarget(tx, f);

        expect(r2.deleted).not.toContain(referencedKey);
        expect(r2.objects).toContain(referencedKey);
        expect(r2.deleted).toContain(orphanKey);
        expect(r2.objects).not.toContain(orphanKey);

        const expected = [
          ...expectedDeletedKeys(f).filter((key) => key !== referencedKey),
          orphanKey,
        ];

        expect([...r2.deleted].sort()).toEqual([...expected].sort());
        expect(result.objectsDeleted).toBe(expected.length);
      });
    });

    it("removes the QRIS object when the snapshot also holds a complete bank account", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const qrisKey = fixtureQrisKey(f);
        await plantSnapshottedPayments(tx, f, [{ qrisR2Key: qrisKey, ...COMPLETE_BANK_ACCOUNT }]);
        const snapshotsBefore = await readSnapshotsNaming(tx, qrisKey);
        const objectsBefore = [...r2.objects];

        await deleteFixtureTarget(tx, f);

        const deleted = expectedDeletedKeys(f);
        const left = objectsBefore.filter((key) => !deleted.includes(key));
        expect([...r2.deleted].sort()).toEqual([...deleted].sort());
        expect([...r2.objects].sort()).toEqual([...left].sort());
        expect(r2.objects).not.toContain(qrisKey);
        expect(snapshotsBefore).toEqual([
          expect.objectContaining({ qrisR2Key: qrisKey, ...COMPLETE_BANK_ACCOUNT }),
        ]);
        expect(await readSnapshotsNaming(tx, qrisKey)).toEqual(snapshotsBefore);
      });
    });

    it.each([
      ["bank name", { bankName: null }],
      ["account number", { accountNumber: null }],
      ["account holder", { accountHolderName: null }],
    ])("keeps the QRIS object when the snapshot lacks the %s", async (_, missingValue) => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        await plantSnapshottedPayments(tx, f, [
          { qrisR2Key: fixtureQrisKey(f), ...COMPLETE_BANK_ACCOUNT, ...missingValue },
        ]);
        const objectsBefore = [...r2.objects];

        await deleteFixtureTarget(tx, f);

        expectQrisObjectKept(f, objectsBefore);
      });
    });

    it("keeps the QRIS object when the account number holds no digit", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        await plantSnapshottedPayments(tx, f, [
          { qrisR2Key: fixtureQrisKey(f), ...COMPLETE_BANK_ACCOUNT, accountNumber: "lihat QRIS" },
        ]);
        const objectsBefore = [...r2.objects];

        await deleteFixtureTarget(tx, f);

        expectQrisObjectKept(f, objectsBefore);
      });
    });

    it("keeps the QRIS object when one of two snapshots holds no bank account", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const qrisKey = fixtureQrisKey(f);
        await plantSnapshottedPayments(tx, f, [
          { qrisR2Key: qrisKey, ...COMPLETE_BANK_ACCOUNT },
          { qrisR2Key: qrisKey },
        ]);
        const objectsBefore = [...r2.objects];

        await deleteFixtureTarget(tx, f);

        expectQrisObjectKept(f, objectsBefore);
      });
    });
  });

  describe("the rehearsal", () => {
    it("deletes no object and changes no row when a write would fail", async () => {
      // THE CONSTRAINT IS ADDED ON A SECOND CONNECTION, and it has to be. `DATABASE_URL` is
      // `lombakita_app`, which does not own these tables, so the same `alter table` on the test's own
      // connection is refused with `42501 must be owner of table user_profiles` — measured, not
      // assumed. `TEST_DDL_DATABASE_URL` is the owner, and exists for exactly this.
      //
      // Two consequences that shape the test rather than being incidental to it:
      //   - the DDL COMMITS, so it cannot live inside `inRollback`. The add happens before the
      //     transaction opens, and the drop is in a `finally` whose own failure cannot suppress it.
      //   - the predicate must be one the FIXTURE satisfies, because the fixture is built while the
      //     constraint is already in force. `summary is null` would refuse the fixture's own row;
      //     `display_name is distinct from 'Akun dihapus'` holds for every row that exists and is
      //     broken by the scrub, which is the violation this test is here to provoke.
      const constraint = `deident_probe_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const ddl = postgres(TEST_DDL_DATABASE_URL!, { max: 1 });
      const loggedError = vi.spyOn(logger, "error");

      try {
        await ddl.unsafe(
          `alter table user_profiles add constraint "${constraint}"
             check (display_name is distinct from 'Akun dihapus')`,
        );

        await inRollback(async (tx) => {
          const f = await buildFixture(tx);

          await expectCode(
            run(tx, f.operator, f.target, {
              confirmUsername: f.targetUsername,
              reason: "permintaan pemilik",
            }),
            "deidentify_rehearsal_failed",
            500,
          );

          expect(loggedError).toHaveBeenCalledWith("deidentify_rehearsal_failed", {
            code: "23514",
            constraint,
          });

          // Storage runs after the rehearsal, so a failing rehearsal must not have reached it.
          expect(r2.deleted).toEqual([]);
          expect(r2.objects).toContain(`avatars/${f.target}/a.jpg`);

          const user = await readUser(tx, f.target);

          expect(user!.status).toBe("active");
          expect(user!.email).toBe(f.targetEmail);
          expect(user!.name).toBe(f.targetName);

          const [profile] = await tx
            .select()
            .from(userProfiles)
            .where(eq(userProfiles.userId, f.target))
            .limit(1);

          expect(profile!.displayName).toBe(f.targetName);
          expect(await countRows(tx, "sessions", "user_id", f.target)).toBe(1);
          expect(await countRows(tx, "candidate_profiles", "user_id", f.target)).toBe(1);
          expect(await countRows(tx, "platform_ops_audit_logs", "target_user_id", f.target)).toBe(
            0,
          );
        });
      } finally {
        loggedError.mockRestore();
        await ddl.unsafe(`alter table user_profiles drop constraint if exists "${constraint}"`);
        await ddl.end();
      }

      const check = postgres(TEST_DDL_DATABASE_URL!, { max: 1 });

      try {
        const lingering =
          await check`select count(*)::int as n from pg_constraint where conname = ${constraint}`;

        expect(lingering[0]!.n, "the temporary constraint outlived its test").toBe(0);
      } finally {
        await check.end();
      }
    });
  });

  describe("a transient abort of the committing writes", () => {
    it("answers deidentify_retry and says that the files are deleted", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const loggedError = vi.spyOn(logger, "error");
        const aborted = new DrizzleQueryError(
          "select 1",
          [],
          Object.assign(new Error("aborted"), { code: "40P01" }),
        );

        const error = await expectCode(
          run(
            tx,
            f.operator,
            f.target,
            { confirmUsername: f.targetUsername, reason: "permintaan pemilik" },
            {
              beforeTransaction: {
                nth: 3,
                run: async () => {
                  throw aborted;
                },
              },
            },
          ),
          "deidentify_retry",
          503,
        );

        expect(error.message).toBe(
          "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
        );
        expect(error.details).toEqual({ filesDeleted: true });
        expect(loggedError).toHaveBeenCalledWith("deidentify_commit_failed", {
          accountId: f.target,
          code: "40P01",
        });
        expect(r2.deleted).toContain(`avatars/${f.target}/a.jpg`);
        expect((await readUser(tx, f.target))!.status).toBe("active");
        loggedError.mockRestore();
      });
    });
  });

  describe("a membership that appears while the writing transaction waits", () => {
    // The institution lock is taken once by the rehearsal and once by the committing run, so the
    // count says which of the two the membership appears in.
    const refusalWhenMembershipAppears = async (tx: Tx, writingRun: 1 | 2) => {
      const operator = await plantPerson(tx, "ops", "operator");
      const target = await plantPerson(tx, "target", "host");
      const host = await plantPerson(tx, "host", "host");
      const workspace = await createWorkspace(tx, host, `Tim Acara ${uniqueSuffix()}`, "company");
      let locksTaken = 0;

      institutionLock.afterTaking = async (lockedTx) => {
        locksTaken += 1;
        if (locksTaken !== writingRun) return;

        await (lockedTx as Tx).insert(institutionMemberships).values({
          id: randomUUID(),
          institutionId: workspace.id,
          userId: target.id,
          membershipRole: "institution_staff",
          status: "active",
        });
      };

      const refusal = await expectCode(
        deleteAccountOf(tx, operator, target),
        "deidentify_retry",
        503,
      );

      expect((await readUser(tx, target.id))!.status).toBe("active");

      return refusal;
    };

    it("says in the committing run that the files are deleted", async () => {
      await inRollback(async (tx) => {
        const refusal = await refusalWhenMembershipAppears(tx, 2);

        expect(refusal.message).toBe(COMMIT_RETRY_SENTENCE);
        expect(refusal.details).toEqual({ filesDeleted: true });
      });
    });

    it("says nothing about deleted files in the rehearsal", async () => {
      await inRollback(async (tx) => {
        const refusal = await refusalWhenMembershipAppears(tx, 1);

        expect(refusal.message).toBe(DEIDENTIFY_RETRY_MESSAGE);
        expect(refusal.details).toBeUndefined();
        expect(r2.deleted).toEqual([]);
      });
    });
  });

  describe("ordering", () => {
    it("answers 502 with the count so far and changes no row when a list fails", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        r2.failFrom = `resumes/${f.target}/`;

        const error = await expectCode(
          run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          }),
          "deidentify_storage_failed",
          502,
        );

        // Avatars then banners went before resumes refused, and that count is what the operator is
        // told, so they know a rerun will finish the job.
        expect(r2.deleted.length).toBe(2);
        expect(error.message).toContain("2 berkas sudah terhapus");

        const user = await readUser(tx, f.target);

        expect(user!.status).toBe("active");
        expect(user!.email).toBe(f.targetEmail);
        expect(await countRows(tx, "sessions", "user_id", f.target)).toBe(1);
        expect(await countRows(tx, "candidate_profiles", "user_id", f.target)).toBe(1);
        expect(await countRows(tx, "platform_ops_audit_logs", "target_user_id", f.target)).toBe(0);
      });
    });

    it("finishes on a rerun, deleting only what the failed attempt left", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        r2.failFrom = `resumes/${f.target}/`;

        await rejection(
          run(tx, f.operator, f.target, {
            confirmUsername: f.targetUsername,
            reason: "permintaan pemilik",
          }),
        );

        // Storage is the second of the three stages, so this failure lands before the commit and
        // leaves the account exactly as it found it. That is the whole reason the rerun below is an
        // ordinary run rather than a resume: there is no deactivated row for it to be refused on.
        const afterFailure = await readUser(tx, f.target);

        expect(afterFailure!.status).toBe("active");
        expect(r2.objects.length).toBeGreaterThan(0);

        r2.failFrom = null;
        r2.deleted = [];

        const result = await run(tx, f.operator, f.target, {
          confirmUsername: f.targetUsername,
          reason: "permintaan pemilik",
        });

        // The failed attempt got through avatars and banners before resumes refused, and those
        // objects are already gone from the bucket — so the rerun removes the other nine and the
        // count it reports is nine, not the eleven the account started with.
        const remaining = expectedDeletedKeys(f).filter(
          (key) => !key.startsWith("avatars/") && !key.startsWith("banners/"),
        );

        expect(result.objectsDeleted).toBe(remaining.length);
        expect([...r2.deleted].sort()).toEqual([...remaining].sort());

        // The rerun completed what the failure left behind: nothing the account owned is still in
        // the bucket, and the two objects the action must never touch are.
        for (const key of expectedDeletedKeys(f)) {
          expect(r2.objects).not.toContain(key);
        }

        expect(r2.objects).toContain(`payment-proofs/${f.competition}/${f.payment}/proof.jpg`);
        expect(r2.objects).toContain(`avatars/${f.bystander}/other.jpg`);

        const user = await readUser(tx, f.target);

        expect(user!.status).toBe("deactivated");
      });
    });
  });

  describe("the files stage's prefix list", () => {
    it("comes from the rehearsal's read, so a registration added after the pre-read is still swept", async () => {
      // The registration is inserted between the pre-read and the rehearsal, through the same
      // `beforeTransaction` seam the actor test uses: the action makes exactly three transactions —
      // pre-read, rehearsal, commit — so `nth: 2` fires once the pre-read has returned and before the
      // rehearsal opens. Everything downstream runs for real.
      //
      // It is a competition of its own because the fixture's target already holds an active
      // registration in `f.competition` and `competition_registrations_student_category_active_unique_idx`
      // allows one.
      //
      // A list built from the pre-read's facts would not contain this registration, and its two
      // objects would be left in the bucket while the commit scrubbed the rows that pointed at them.
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        const lateCompetition = randomUUID();
        const lateRegistration = randomUUID();
        const lateSubmission = `submissions/${lateCompetition}/${lateRegistration}/entry.pdf`;
        const lateDocument = `registration-documents/${lateCompetition}/${lateRegistration}/${randomUUID()}/scan.pdf`;

        r2.objects.push(lateSubmission, lateDocument);

        const result = await run(
          tx,
          f.operator,
          f.target,
          { confirmUsername: f.targetUsername, reason: "permintaan pemilik" },
          {
            beforeTransaction: {
              nth: 2,
              run: async () => {
                await tx.insert(competitions).values({
                  id: lateCompetition,
                  institutionId: f.institution,
                  slug: `susulan-${f.suffix}`,
                  title: `Kuis susulan ${f.suffix}`,
                  status: "draft",
                  createdByUserId: f.target,
                });
                const lateCabangId = await plantCabangFromCompetition(tx, lateCompetition);

                await tx.insert(competitionRegistrations).values({
                  id: lateRegistration,
                  competitionId: lateCompetition,
                  categoryId: lateCabangId,
                  studentId: f.target,
                  registrationType: "individual",
                  status: "confirmed",
                });

                // The row that names the late registration's entry. Its key reaches the storage
                // stage by the same route the prefixes do — out of the rehearsal's read — which is
                // what this test is for now that submissions are not listed by prefix.
                await tx.insert(competitionSubmissions).values({
                  id: randomUUID(),
                  registrationId: lateRegistration,
                  submittedById: f.target,
                  fileKey: lateSubmission,
                  fileName: "entry.pdf",
                  fileMimeType: "application/pdf",
                });
              },
            },
          },
        );

        expect(r2.listed, "the late registration was never listed").toContain(
          `registration-documents/${lateCompetition}/${lateRegistration}/`,
        );
        expect(r2.listed).not.toContain(`submissions/${lateCompetition}/${lateRegistration}/`);
        expect(r2.deleted).toContain(lateSubmission);
        expect(r2.deleted).toContain(lateDocument);
        expect(r2.objects).not.toContain(lateSubmission);
        expect(r2.objects).not.toContain(lateDocument);

        // Spelled out rather than implied: the two objects the late registration owns are on top of
        // the eleven the fixture planted.
        expect(result.objectsDeleted).toBe(expectedDeletedKeys(f).length + 2);
      });
    });

    it("refuses with a retry when a workspace becomes owned alone after the files were listed, and lists its files on the rerun", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "ops", "operator");
        const target = await plantPerson(tx, "target", "host");
        const coOwner = await plantPerson(tx, "coowner", "host");
        const workspace = await createWorkspace(
          tx,
          target,
          `Hadiah Pasti ${uniqueSuffix()}`,
          "company",
        );
        await addMember(tx, target, workspace, coOwner, "institution_owner");
        await plantWorkspaceProfile(tx, workspace);
        const coOwnerMembershipId = (await readMembership(tx, workspace.id, coOwner)).id;
        const before = await readWorkspaceRow(tx, workspace.id);
        const keys = profileObjectKeys(workspace);

        // The other owner steps down and is removed after the files stage and before the commit,
        // through the member service, so the commit finds a workspace owned alone that no stage
        // listed.
        const refusal = await expectCode(
          run(
            tx,
            operator.id,
            target.id,
            { confirmUsername: target.username, reason: "permintaan pemilik" },
            {
              beforeTransaction: {
                nth: 3,
                run: async () => {
                  await changeMemberRole(
                    coOwner.id,
                    workspace.slug,
                    coOwnerMembershipId,
                    "institution_staff",
                    tx as unknown as Database,
                  );
                  await removeMember(
                    target.id,
                    workspace.slug,
                    coOwnerMembershipId,
                    tx as unknown as Database,
                  );
                },
              },
            },
          ),
          "deidentify_retry",
          503,
        );

        expect(refusal.message).toBe(COMMIT_RETRY_SENTENCE);
        expect(refusal.details).toEqual({ filesDeleted: true });
        expect((await readUser(tx, target.id))!.status).toBe("active");
        const row = await readWorkspaceRow(tx, workspace.id);
        expect(row.displayName).toBe(before.displayName);
        expect(row.slug).toBe(workspace.slug);
        expect(row.suspendedAt).toBeNull();
        expect(row.logoR2Key).toBe(keys.logo);
        expect((await readMembership(tx, workspace.id, coOwner)).status).toBe("revoked");
        expect(r2.listed.some((prefix) => prefix.includes(workspace.id))).toBe(false);
        expect(r2.objects).toContain(keys.logo);
        expect(r2.objects).toContain(keys.banner);

        r2.listed = [];
        r2.deleted = [];

        const result = await deleteAccountOf(tx, operator, target);

        expect(result.soleOwnedInstitutionIds).toEqual([workspace.id]);
        const workspacePrefixes = deidentificationObjectPrefixes({
          userId: target.id,
          registrations: [],
          soleOwnedInstitutionIds: [workspace.id],
        }).filter((prefix) => prefix.includes(workspace.id));
        expect(workspacePrefixes).toHaveLength(4);

        for (const prefix of workspacePrefixes) {
          expect(r2.listed).toContain(prefix);
        }

        expect(r2.deleted).toContain(keys.logo);
        expect(r2.deleted).toContain(keys.banner);
        expectScrubbed(await readWorkspaceRow(tx, workspace.id), workspace);
      });
    });
  });

  describe("the actor", () => {
    it("is resolved by the writing transaction, not carried in from the pre-read", async () => {
      // Suspending the actor between the pre-read and the rehearsal is the move a stale actor cannot
      // survive. Were the writing transaction reusing the pre-read's actor, nothing would notice the
      // suspension: the rehearsal would pass, storage would be emptied, and the run would be recorded
      // against an operator the database had already stopped vouching for.
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);

        const error = await rejection(
          run(
            tx,
            f.operator,
            f.target,
            { confirmUsername: f.targetUsername, reason: "permintaan pemilik" },
            {
              beforeTransaction: {
                nth: 2,
                run: async () => {
                  await tx
                    .update(users)
                    .set({ suspendedAt: new Date() })
                    .where(eq(users.id, f.operator));
                },
              },
            },
          ),
        );

        // The refusal keeps the identity it was raised with. The re-resolution happens inside the
        // rehearsal transaction, and a suspended operator is a fact this service already knows how to
        // name; the rehearsal's 500 is reserved for faults it cannot classify.
        expect(error).toBeInstanceOf(OperatorActorError);
        expect((error as OperatorActorError).code).toBe("operator_actor_suspended");
        expect((error as OperatorActorError).status).toBe(403);

        // The proof that matters: the suspension was seen before anything irreversible happened.
        expect(r2.deleted).toEqual([]);

        const user = await readUser(tx, f.target);

        expect(user!.status).toBe("active");
        expect(await countRows(tx, "platform_ops_audit_logs", "target_user_id", f.target)).toBe(0);
      });
    });
  });

  describe("a competition's contact", () => {
    const setContact = async (tx: Tx, competitionId: string, phone: string): Promise<void> => {
      await tx.insert(competitionContacts).values({
        competitionId,
        name: "Panitia Uji",
        phone,
        roleLabel: "Panitia",
      });
    };

    const readContactPhones = async (tx: Tx, competitionId: string): Promise<string[]> => {
      const rows = await tx
        .select({ phone: competitionContacts.phone })
        .from(competitionContacts)
        .where(eq(competitionContacts.competitionId, competitionId));
      return rows.map((row) => row.phone ?? "");
    };

    const runDeletion = (tx: Tx, f: Fixture) =>
      run(tx, f.operator, f.target, {
        confirmUsername: f.targetUsername,
        reason: "permintaan pemilik",
      });

    // A company institution and its published competition showing the given contact. The target
    // holds no membership in it unless a test adds one.
    const insertInstitutionWithCompetition = async (
      tx: Tx,
      f: Fixture,
      slugPart: string,
      phone: string,
    ): Promise<{ institutionId: string; competitionId: string }> => {
      const institutionId = randomUUID();
      await tx.insert(institutions).values({
        id: institutionId,
        slug: `deident-${slugPart}-${f.suffix}`,
        institutionType: "company",
        displayName: `Penyelenggara ${f.suffix}`,
        status: "active",
        verificationStatus: "verified",
      });
      const competitionId = randomUUID();
      await tx.insert(competitions).values({
        id: competitionId,
        institutionId,
        slug: `deident-${slugPart}-comp-${f.suffix}`,
        title: `Lomba lain ${f.suffix}`,
        status: "published",
        publishedAt: new Date(),
      });
      await setContact(tx, competitionId, phone);
      return { institutionId, competitionId };
    };

    const readAuditMetadata = async (tx: Tx, f: Fixture) => {
      const audit = await tx
        .select()
        .from(platformOpsAuditLogs)
        .where(eq(platformOpsAuditLogs.targetUserId, f.target));
      return audit[0]!.metadata as {
        rowsDeleted: Record<string, number>;
        rowsScrubbed: Record<string, number>;
        clearedOrganizerContacts: { competitionId: string; institutionId: string }[];
      };
    };

    // The clear reaches every competition in the database, so a test that counts what it cleared
    // signs the account up with a number no other row holds.
    const signUpWithUniqueNumber = async (
      tx: Tx,
      f: Fixture,
      writeNumber: (nationalNumber: string) => string,
    ): Promise<string> => {
      const nationalNumber = `812${randomInt(10_000_000, 100_000_000)}`;
      await tx
        .update(recruiterVerificationSubmissions)
        .set({ mobileNumber: writeNumber(nationalNumber) })
        .where(eq(recruiterVerificationSubmissions.id, f.recruiterSubmission));
      return `62${nationalNumber}`;
    };

    const SIGNUP_NUMBER_FORMS: [string, (nationalNumber: string) => string][] = [
      ["0812...", (nationalNumber) => `0${nationalNumber}`],
      ["62812...", (nationalNumber) => `62${nationalNumber}`],
      ["+62 812...", (nationalNumber) => `+62 ${nationalNumber}`],
      ["+62 0812...", (nationalNumber) => `+62 0${nationalNumber}`],
      ["+0812...", (nationalNumber) => `+0${nationalNumber}`],
      ["0062 812...", (nationalNumber) => `0062 ${nationalNumber}`],
      ["000812...", (nationalNumber) => `000${nationalNumber}`],
      ["812...", (nationalNumber) => nationalNumber],
    ];

    it("clears the account's own sign-up number on its own institution and on an institution it never belonged to", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const digits = await signUpWithUniqueNumber(tx, f, (national) => `0${national}`);
        await setContact(tx, f.competition, digits);
        const other = await insertInstitutionWithCompetition(tx, f, "other", digits);

        await runDeletion(tx, f);

        const metadata = await readAuditMetadata(tx, f);
        expect({
          own: await readContactPhones(tx, f.competition),
          other: await readContactPhones(tx, other.competitionId),
          contactsDeleted: metadata.rowsDeleted.competition_contacts,
        }).toEqual({ own: [], other: [], contactsDeleted: 2 });
      });
    });

    it("clears a contact written in another form of the account's approved sign-up number", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        await tx.insert(recruiterVerificationSubmissions).values({
          userId: f.target,
          fullName: f.targetName,
          mobileNumber: "81234567890",
          status: "approved",
        });
        await setContact(tx, f.competition, "6281234567890");

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, f.competition)).toEqual([]);
      });
    });

    it("clears the account's own sign-up number on an institution where the account was only a member", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const memberOnly = await insertInstitutionWithCompetition(
          tx,
          f,
          "member-only",
          "628123456789",
        );
        await tx.insert(institutionMemberships).values({
          id: randomUUID(),
          institutionId: memberOnly.institutionId,
          userId: f.target,
          membershipRole: "institution_member",
          status: "active",
        });

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, memberOnly.competitionId)).toEqual([]);
      });
    });

    it("clears the account's own sign-up number on an institution it ran before a demotion", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const ran = await insertInstitutionWithCompetition(tx, f, "demoted", "628123456789");
        const targetMembershipId = randomUUID();
        await tx.insert(institutionMemberships).values([
          {
            id: randomUUID(),
            institutionId: ran.institutionId,
            userId: f.bystander,
            membershipRole: "institution_owner",
            status: "active",
          },
          {
            id: targetMembershipId,
            institutionId: ran.institutionId,
            userId: f.target,
            membershipRole: "institution_staff",
            status: "active",
          },
        ]);
        await changeMemberRole(
          f.bystander,
          `deident-demoted-${f.suffix}`,
          targetMembershipId,
          "institution_member",
          tx as unknown as Database,
        );

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, ran.competitionId)).toEqual([]);
      });
    });

    it("clears the account's own sign-up number on an institution it left as owner", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const left = await insertInstitutionWithCompetition(tx, f, "left", "628123456789");
        const membershipId = randomUUID();
        await tx.insert(institutionMemberships).values({
          id: membershipId,
          institutionId: left.institutionId,
          userId: f.target,
          membershipRole: "institution_member",
          status: "revoked",
        });
        await tx.insert(institutionAuditLogs).values({
          institutionId: left.institutionId,
          action: "member.removed",
          targetMembershipId: membershipId,
          metadata: { removedRole: "institution_owner" },
        });

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, left.competitionId)).toEqual([]);
      });
    });

    it("clears the account's own sign-up number on an institution where its owner membership was revoked", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const revoked = await insertInstitutionWithCompetition(
          tx,
          f,
          "revoked-owner",
          "628123456789",
        );
        await tx.insert(institutionMemberships).values({
          id: randomUUID(),
          institutionId: revoked.institutionId,
          userId: f.target,
          membershipRole: "institution_owner",
          status: "revoked",
        });

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, revoked.competitionId)).toEqual([]);
      });
    });

    it("clears the account's own sign-up number on an institution where only another person's history shows owner or staff", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const history = await insertInstitutionWithCompetition(tx, f, "history", "628123456789");
        const bystanderMembershipId = randomUUID();
        const targetMembershipId = randomUUID();
        await tx.insert(institutionMemberships).values([
          {
            id: bystanderMembershipId,
            institutionId: history.institutionId,
            userId: f.bystander,
            membershipRole: "institution_owner",
            status: "active",
          },
          {
            id: targetMembershipId,
            institutionId: history.institutionId,
            userId: f.target,
            membershipRole: "institution_member",
            status: "active",
          },
        ]);
        await tx.insert(institutionAuditLogs).values({
          institutionId: history.institutionId,
          actorUserId: f.bystander,
          action: "member.role_changed",
          targetMembershipId: bystanderMembershipId,
          metadata: { from: "institution_staff", to: "institution_owner" },
        });
        await removeMember(
          f.bystander,
          `deident-history-${f.suffix}`,
          targetMembershipId,
          tx as unknown as Database,
        );
        // Stands in for a re-invitation accepted as a member.
        await tx
          .update(institutionMemberships)
          .set({ status: "active" })
          .where(eq(institutionMemberships.id, targetMembershipId));

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, history.competitionId)).toEqual([]);
      });
    });

    it("clears the account's own sign-up number on an institution it was removed from and rejoined as a member", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const rejoined = await insertInstitutionWithCompetition(tx, f, "rejoined", "628123456789");
        const targetMembershipId = randomUUID();
        await tx.insert(institutionMemberships).values([
          {
            id: randomUUID(),
            institutionId: rejoined.institutionId,
            userId: f.bystander,
            membershipRole: "institution_owner",
            status: "active",
          },
          {
            id: targetMembershipId,
            institutionId: rejoined.institutionId,
            userId: f.target,
            membershipRole: "institution_staff",
            status: "active",
          },
        ]);
        await removeMember(
          f.bystander,
          `deident-rejoined-${f.suffix}`,
          targetMembershipId,
          tx as unknown as Database,
        );
        // Stands in for a re-invitation accepted as a member.
        await tx
          .update(institutionMemberships)
          .set({ membershipRole: "institution_member", status: "active" })
          .where(eq(institutionMemberships.id, targetMembershipId));

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, rejoined.competitionId)).toEqual([]);
      });
    });

    it.each(["pending_review", "rejected", "draft"] as const)(
      "keeps a contact saved through the editor when the account's matching sign-up is %s",
      async (status) => {
        await inRollback(async (tx) => {
          const f = await buildFixture(tx);
          await tx
            .update(recruiterVerificationSubmissions)
            .set({ mobileNumber: "+0812 3456 7890", status })
            .where(eq(recruiterVerificationSubmissions.id, f.recruiterSubmission));
          // The workspace is another account's, so only the sign-up number can reach its contact.
          const other = await insertInstitutionWithCompetition(tx, f, "kept", "6281111111111");
          await tx.insert(institutionMemberships).values({
            id: randomUUID(),
            institutionId: other.institutionId,
            userId: f.bystander,
            membershipRole: "institution_owner",
            status: "active",
          });
          const saved = await replaceCompetitionContactsForEditor(
            f.bystander,
            other.competitionId,
            {
              contacts: [{ name: "Panitia Uji", phone: "0812 3456 7890", roleLabel: "Panitia" }],
            },
            tx as unknown as Database,
          );

          await runDeletion(tx, f);

          expect({
            saved: saved.map((contact) => contact.phone),
            afterDeletion: await readContactPhones(tx, other.competitionId),
          }).toEqual({
            saved: ["6281234567890"],
            afterDeletion: ["6281234567890"],
          });
        });
      },
    );

    it("names every cleared competition and its institution in the audit row", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const digits = await signUpWithUniqueNumber(tx, f, (national) => `0${national}`);
        await setContact(tx, f.competition, digits);
        const stranger = await insertInstitutionWithCompetition(tx, f, "stranger", digits);

        await runDeletion(tx, f);

        const metadata = await readAuditMetadata(tx, f);
        expect(metadata.clearedOrganizerContacts).toHaveLength(2);
        expect(metadata.clearedOrganizerContacts).toEqual(
          expect.arrayContaining([
            { competitionId: f.competition, institutionId: f.institution },
            { competitionId: stranger.competitionId, institutionId: stranger.institutionId },
          ]),
        );
      });
    });

    it("keeps a competition contact that is someone else's", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const other = await insertInstitutionWithCompetition(tx, f, "kept", "6281111111111");
        const secondDraft = randomUUID();
        await tx.insert(competitions).values({
          id: secondDraft,
          institutionId: other.institutionId,
          slug: `deident-second-${f.suffix}`,
          title: `Draf kedua ${f.suffix}`,
        });
        await setContact(tx, secondDraft, "6282222222222");

        await runDeletion(tx, f);

        expect(await readContactPhones(tx, other.competitionId)).toEqual(["6281111111111"]);
        expect(await readContactPhones(tx, secondDraft)).toEqual(["6282222222222"]);
      });
    });

    it("keeps every contact when the run stops before its commit", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        await setContact(tx, f.competition, "628123456789");
        r2.failFrom = `resumes/${f.target}/`;

        await expectCode(runDeletion(tx, f), "deidentify_storage_failed", 502);

        expect(await readContactPhones(tx, f.competition)).toEqual(["628123456789"]);
      });
    });

    it.each(SIGNUP_NUMBER_FORMS)(
      "clears a contact another institution saved through its editor when the account's sign-up number was written %s",
      async (_form, writeNumber) => {
        await inRollback(async (tx) => {
          const f = await buildFixture(tx);
          const digits = await signUpWithUniqueNumber(tx, f, writeNumber);
          const other = await insertInstitutionWithCompetition(tx, f, "elsewhere", "6281111111111");
          await tx.insert(institutionMemberships).values({
            id: randomUUID(),
            institutionId: other.institutionId,
            userId: f.bystander,
            membershipRole: "institution_owner",
            status: "active",
          });
          const saved = await replaceCompetitionContactsForEditor(
            f.bystander,
            other.competitionId,
            {
              contacts: [
                { name: "Panitia Uji", phone: `0${digits.slice(2)}`, roleLabel: "Panitia" },
              ],
            },
            tx as unknown as Database,
          );

          await runDeletion(tx, f);

          const metadata = await readAuditMetadata(tx, f);
          expect({
            saved: saved.map((contact) => contact.phone),
            afterDeletion: await readContactPhones(tx, other.competitionId),
            clearedOrganizerContacts: metadata.clearedOrganizerContacts,
          }).toEqual({
            saved: [digits],
            afterDeletion: [],
            clearedOrganizerContacts: [
              { competitionId: other.competitionId, institutionId: other.institutionId },
            ],
          });
        });
      },
    );

    it("keeps a contact on another institution that is not the account's sign-up number", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const longer = await insertInstitutionWithCompetition(tx, f, "longer", "6281234567890");
        const shorter = await insertInstitutionWithCompetition(tx, f, "shorter", "62812345678");

        await runDeletion(tx, f);

        expect({
          longer: await readContactPhones(tx, longer.competitionId),
          shorter: await readContactPhones(tx, shorter.competitionId),
        }).toEqual({
          longer: ["6281234567890"],
          shorter: ["62812345678"],
        });
      });
    });

    it("keeps a contact on an institution the account never belonged to when the run stops before its commit", async () => {
      await inRollback(async (tx) => {
        const f = await buildFixture(tx);
        const other = await insertInstitutionWithCompetition(tx, f, "uncommitted", "628123456789");
        r2.failFrom = `resumes/${f.target}/`;

        const refusal = (await rejection(runDeletion(tx, f))) as DeidentificationError;

        const target = await readUser(tx, f.target);
        expect({
          code: refusal.code,
          status: refusal.status,
          contact: await readContactPhones(tx, other.competitionId),
          accountStatus: target?.status,
        }).toEqual({
          code: "deidentify_storage_failed",
          status: 502,
          contact: ["628123456789"],
          accountStatus: "active",
        });
      });
    });
  });

  describe("a participant removal log row", () => {
    it("account deletion replaces the removed person's name and keeps the host's words", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "operator", "operator");
        const host = await plantPerson(tx, "host", "host");
        const workspace = await createWorkspace(tx, host, "Ruang Penghapusan", "company");
        const target = await plantPerson(tx, "target", "candidate");
        const competition = await plantPublishedCompetition(tx, workspace, false);
        const registrationId = await registerThroughService(tx, target, competition.id);
        await removeParticipant(
          {
            actorUserId: host.id,
            institutionId: workspace.id,
            competitionId: competition.id,
            registrationId,
            reason: "Karya bukan buatan sendiri",
            confirmWholeTeam: false,
            newCaptainUserId: null,
            now: new Date(),
          },
          tx as never,
        );
        const [before] = await tx
          .select()
          .from(competitionParticipantRemovals)
          .where(eq(competitionParticipantRemovals.competitionId, competition.id));

        await deleteAccountOf(tx, operator, target);

        const [after] = await tx
          .select()
          .from(competitionParticipantRemovals)
          .where(eq(competitionParticipantRemovals.competitionId, competition.id));
        const [audit] = await tx
          .select()
          .from(platformOpsAuditLogs)
          .where(
            and(
              eq(platformOpsAuditLogs.targetUserId, target.id),
              eq(platformOpsAuditLogs.eventType, "account_deidentified"),
            ),
          );
        const metadata = audit!.metadata as { rowsScrubbed: Record<string, number> };
        expect({
          nameBefore: before!.removedUserName,
          nameAfter: after!.removedUserName,
          reason: after!.reason,
          removedByUserId: after!.removedByUserId,
          removedAt: after!.removedAt,
          scrubbed: metadata.rowsScrubbed.competition_participant_removals,
        }).toEqual({
          nameBefore: target.username,
          nameAfter: "Akun dihapus",
          reason: "Karya bukan buatan sendiri",
          removedByUserId: host.id,
          removedAt: before!.removedAt,
          scrubbed: 1,
        });
      });
    });
  });

  describe("a competition report", () => {
    const readReport = async (tx: Tx, reportId: string) => {
      const [row] = await tx
        .select()
        .from(competitionReports)
        .where(eq(competitionReports.id, reportId));

      return row!;
    };

    it("account deletion scrubs the reporter's note", async () => {
      await inRollback(async (tx) => {
        const operator = await plantPerson(tx, "operator", "operator");
        const host = await plantPerson(tx, "host", "host");
        const workspace = await createWorkspace(tx, host, "Ruang Laporan", "company");
        const target = await plantPerson(tx, "target", "candidate");
        const bystander = await plantPerson(tx, "bystander", "candidate");

        // This file plants its competitions. The report rows are built through the services.
        const first = await plantPublishedCompetition(tx, workspace, false);
        const second = await plantPublishedCompetition(tx, workspace, false);
        const third = await plantPublishedCompetition(tx, workspace, false);

        const targetOnFirst = await createCompetitionReport(
          target.id,
          first.id,
          { reason: "penipuan", note: "Saya sudah transfer ke 0812xxxx atas nama Andi" },
          tx as never,
        );
        const targetOnSecond = await createCompetitionReport(
          target.id,
          second.id,
          { reason: "lainnya", note: "Poster menyesatkan" },
          tx as never,
        );
        const targetOnThird = await createCompetitionReport(
          target.id,
          third.id,
          { reason: "informasi_palsu", note: null },
          tx as never,
        );
        const bystanderOnFirst = await createCompetitionReport(
          bystander.id,
          first.id,
          { reason: "penipuan", note: "Catatan orang lain" },
          tx as never,
        );
        await closeCompetitionReports(
          operator.id,
          first.id,
          { reportIds: [targetOnFirst.id], note: "Tidak ada pelanggaran." },
          tx as never,
        );

        await deleteAccountOf(tx, operator, target);

        const keptWithoutNote = await readReport(tx, targetOnThird.id);
        expect(keptWithoutNote.note).toBeNull();
        expect(keptWithoutNote.reason).toBe("informasi_palsu");

        const scrubbedClosed = await readReport(tx, targetOnFirst.id);
        expect(scrubbedClosed).toMatchObject({
          note: "[dihapus]",
          reason: "penipuan",
          status: "closed",
          handlingNote: "Tidak ada pelanggaran.",
        });
        const scrubbedOpen = await readReport(tx, targetOnSecond.id);
        expect(scrubbedOpen).toMatchObject({
          note: "[dihapus]",
          reason: "lainnya",
          status: "open",
        });

        const bystanderReport = await readReport(tx, bystanderOnFirst.id);
        expect(bystanderReport.note).toBe("Catatan orang lain");

        const [audit] = await tx
          .select()
          .from(platformOpsAuditLogs)
          .where(
            and(
              eq(platformOpsAuditLogs.targetUserId, target.id),
              eq(platformOpsAuditLogs.eventType, "account_deidentified"),
            ),
          );
        const metadata = audit!.metadata as { rowsScrubbed: Record<string, number> };
        expect(metadata.rowsScrubbed.competition_reports).toBe(2);
      });
    });
  });
});
