// @vitest-environment node

// The read behind the organizer dashboard, against real rows in a rolled-back transaction. Every
// row is planted directly: the read only selects, and the services that write these rows need
// sessions, payments and storage this file does not drive.

import { TransactionRollbackError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import type { Database } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import { readHostDashboard } from "./host-dashboard-service";

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

const inRollback = async (body: (tx: Database) => Promise<void>): Promise<void> => {
  if (!db) throw new Error("no database");
  try {
    await db.transaction(async (tx) => {
      await body(tx as unknown as Database);
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  }
};

const HOUR_MS = 60 * 60 * 1000;
const CONFIRMED_AT = new Date("2026-01-01T00:00:00Z");
let plantedCount = 0;
const freshPart = (): string => `${Date.now().toString(36)}${(plantedCount += 1)}`;

const plantUser = async (tx: Database, label: string): Promise<string> => {
  const part = freshPart();
  const [row] = await tx
    .insert(schema.users)
    .values({
      email: `${label}.${part}@example.test`,
      username: `${label}_${part}`,
      role: "recruiter",
      emailVerified: CONFIRMED_AT,
      candidateVerifiedAt: CONFIRMED_AT,
      recruiterVerifiedAt: CONFIRMED_AT,
      recruiterVerificationTier: "minimal",
    })
    .returning({ id: schema.users.id });
  if (!row) throw new Error("No user row");
  return row.id;
};

type MembershipRole = "institution_owner" | "institution_staff" | "institution_member";

// One transaction gives every row the same default createdAt, which would leave the order of the
// institution list to their random ids.
let plantedInstitutionCount = 0;
const nextInstitutionCreatedAt = (): Date => {
  plantedInstitutionCount += 1;
  return new Date(CONFIRMED_AT.getTime() + plantedInstitutionCount * 1000);
};

const plantInstitution = async (
  tx: Database,
  displayName: string,
  members: { userId: string; role: MembershipRole; status?: "active" | "revoked" }[],
): Promise<string> => {
  const [institution] = await tx
    .insert(schema.institutions)
    .values({
      slug: `dash-inst-${freshPart()}`,
      displayName,
      institutionType: "company",
      createdAt: nextInstitutionCreatedAt(),
    })
    .returning({ id: schema.institutions.id });
  if (!institution) throw new Error("No institution row");
  for (const member of members) {
    await tx.insert(schema.institutionMemberships).values({
      institutionId: institution.id,
      userId: member.userId,
      membershipRole: member.role,
      status: member.status ?? "active",
    });
  }
  return institution.id;
};

const plantLomba = async (
  tx: Database,
  institutionId: string,
  title: string,
  patch: Partial<typeof schema.competitions.$inferInsert> = {},
): Promise<string> => {
  const [lomba] = await tx
    .insert(schema.competitions)
    .values({
      institutionId,
      slug: `dash-lomba-${freshPart()}`,
      title,
      status: "published",
      publishedAt: new Date(),
      ...patch,
    })
    .returning({ id: schema.competitions.id });
  if (!lomba) throw new Error("No lomba row");
  return lomba.id;
};

const plantRegistration = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
  status: "confirmed" | "cancelled",
): Promise<string> => {
  const studentId = await plantUser(tx, "peserta");
  const [registration] = await tx
    .insert(schema.competitionRegistrations)
    .values({ competitionId, categoryId, studentId, registrationType: "individual", status })
    .returning({ id: schema.competitionRegistrations.id });
  if (!registration) throw new Error("No registration row");
  return registration.id;
};

const plantFeeRule = async (tx: Database, institutionId: string): Promise<string> => {
  const [rule] = await tx
    .insert(schema.financeFeeRules)
    .values({
      institutionId,
      currency: "IDR",
      basisPoints: 250,
      flatAmount: 0,
      effectiveFrom: CONFIRMED_AT,
    })
    .returning({ id: schema.financeFeeRules.id });
  if (!rule) throw new Error("No fee rule row");
  return rule.id;
};

// A team of three, one registration row for each member.
const plantTeam = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
): Promise<void> => {
  const studentIds = [
    await plantUser(tx, "kapten"),
    await plantUser(tx, "anggota"),
    await plantUser(tx, "anggota"),
  ];
  const [team] = await tx
    .insert(schema.teams)
    .values({ competitionId, categoryId, captainId: studentIds[0]!, name: "Tim Uji" })
    .returning({ id: schema.teams.id });
  if (!team) throw new Error("No team row");
  await tx.insert(schema.competitionRegistrations).values(
    studentIds.map((studentId) => ({
      competitionId,
      categoryId,
      studentId,
      teamId: team.id,
      registrationType: "team" as const,
      status: "confirmed" as const,
    })),
  );
};

type ProofStatus = "pending_review" | "rejected";

// A registration of the cabang, its transfer payment and one proof of that payment.
const plantProof = async (
  tx: Database,
  lomba: { id: string; institutionId: string; feeRuleId: string },
  categoryId: string,
  status: ProofStatus,
): Promise<void> => {
  const registrationId = await plantRegistration(tx, lomba.id, categoryId, "confirmed");
  const [registration] = await tx
    .select({ studentId: schema.competitionRegistrations.studentId })
    .from(schema.competitionRegistrations)
    .where(eq(schema.competitionRegistrations.id, registrationId));
  if (!registration) throw new Error("No registration row");
  const [payment] = await tx
    .insert(schema.financePayments)
    .values({
      payerUserId: registration.studentId,
      receivingInstitutionId: lomba.institutionId,
      origin: "manual_transfer",
      subjectType: "competition_registration",
      competitionRegistrationId: registrationId,
      currency: "IDR",
      grossAmount: 50_000,
      feeRuleId: lomba.feeRuleId,
      feeBasisPoints: 250,
      feeFlatAmount: 0,
      platformFeeAmount: 0,
      institutionNetAmount: 50_000,
      dueAt: new Date(Date.now() + 72 * HOUR_MS),
    })
    .returning({ id: schema.financePayments.id });
  if (!payment) throw new Error("No payment row");
  const reviewed =
    status === "rejected"
      ? { reviewedAt: new Date(), rejectionReason: "Nominal tidak sesuai." }
      : {};
  await tx.insert(schema.financeManualPaymentProofs).values({
    paymentId: payment.id,
    competitionId: lomba.id,
    submittedByUserId: registration.studentId,
    status,
    r2Key: `payment-proofs/${lomba.id}/${payment.id}/bukti.jpg`,
    originalFileName: "bukti.jpg",
    fileSizeBytes: 2048,
    contentType: "image/jpeg",
    submittedAt: new Date(),
    ...reviewed,
  });
};

const plantSubmittedDocument = async (
  tx: Database,
  registrationId: string,
  submittedAt: Date,
): Promise<void> => {
  await tx.insert(schema.competitionDocumentRequests).values({
    registrationId,
    title: "Kartu pelajar",
    dueAt: new Date(submittedAt.getTime() + 24 * HOUR_MS),
    status: "submitted",
    submittedAt,
  });
};

const plantStaffCheck = async (
  tx: Database,
  hostId: string,
  competitionId: string,
  patch: Partial<typeof schema.recruiterVerificationSubmissions.$inferInsert>,
): Promise<void> => {
  await tx.insert(schema.recruiterVerificationSubmissions).values({
    userId: hostId,
    competitionId,
    fullName: "Sari Wulandari",
    mobileNumber: "0812345678",
    submittedAt: new Date(Date.now() - 48 * HOUR_MS),
    ...patch,
  });
};

const TURNED_DOWN = {
  status: "rejected",
  guidelineItem: "kontak-nyata",
  rejectionReason: "Kontak penyelenggara tidak dapat dihubungi.",
} as const;

describe.skipIf(skipWithoutDatabase)(
  "the organizer dashboard read, against a real database",
  () => {
    it("returns the lomba of the institutions the account runs and of no other", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const stranger = await plantUser(tx, "stranger");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
        ]);
        const staffed = await plantInstitution(tx, "Sebagai Staf", [
          { userId: stranger, role: "institution_owner" },
          { userId: host, role: "institution_staff" },
        ]);
        const memberOnly = await plantInstitution(tx, "Hanya Anggota", [
          { userId: stranger, role: "institution_owner" },
          { userId: host, role: "institution_member" },
        ]);
        const leftBehind = await plantInstitution(tx, "Sudah Keluar", [
          { userId: stranger, role: "institution_owner" },
          { userId: host, role: "institution_staff", status: "revoked" },
        ]);
        const foreign = await plantInstitution(tx, "Milik Orang Lain", [
          { userId: stranger, role: "institution_owner" },
        ]);
        const ownedLomba = await plantLomba(tx, owned, "Lomba Milik Sendiri");
        const staffedLomba = await plantLomba(tx, staffed, "Lomba Sebagai Staf");
        await plantLomba(tx, memberOnly, "Lomba Hanya Anggota");
        await plantLomba(tx, leftBehind, "Lomba Sudah Keluar");
        await plantLomba(tx, foreign, "Lomba Orang Lain");

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.institutions.map((institution) => institution.institutionId)).toEqual([
          owned,
          staffed,
        ]);
        expect(dashboard.lomba.map((lomba) => lomba.id).sort()).toEqual(
          [ownedLomba, staffedLomba].sort(),
        );
      });
    });

    it("leaves out an archived lomba and a deleted one, and keeps a draft", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
        ]);
        const draft = await plantLomba(tx, owned, "Draf", { status: "draft", publishedAt: null });
        await plantLomba(tx, owned, "Arsip", { status: "archived" });
        await plantLomba(tx, owned, "Terhapus", { deletedAt: new Date() });

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.lomba).toHaveLength(1);
        expect(dashboard.lomba[0]).toMatchObject({ id: draft, status: "draft", staffCheck: null });
      });
    });

    it("counts a team of three as one entry", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
        ]);
        const lombaId = await plantLomba(tx, owned, "Lomba Sains");
        const physicsId = await plantCabangFromCompetition(tx, lombaId);
        const [chemistry] = await tx
          .insert(schema.competitionCategories)
          .values({ competitionId: lombaId, position: 1, title: "Kimia" })
          .returning({ id: schema.competitionCategories.id });
        if (!chemistry) throw new Error("No second cabang");
        await plantRegistration(tx, lombaId, physicsId, "confirmed");
        await plantTeam(tx, lombaId, chemistry.id);

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.lomba[0]?.participantCount).toBe(2);
        expect(dashboard.lomba[0]?.cabang).toMatchObject([
          { id: physicsId, participantCount: 1 },
          { id: chemistry.id, participantCount: 1 },
        ]);
      });
    });

    it("counts the entries and answered documents that are not cancelled", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
        ]);
        const lombaId = await plantLomba(tx, owned, "Lomba Esai");
        const categoryId = await plantCabangFromCompetition(tx, lombaId);
        const first = await plantRegistration(tx, lombaId, categoryId, "confirmed");
        const second = await plantRegistration(tx, lombaId, categoryId, "confirmed");
        const cancelled = await plantRegistration(tx, lombaId, categoryId, "cancelled");
        const olderAnswer = new Date(Date.now() - 5 * HOUR_MS);
        const newerAnswer = new Date(Date.now() - 2 * HOUR_MS);
        await plantSubmittedDocument(tx, first, olderAnswer);
        await plantSubmittedDocument(tx, second, newerAnswer);
        await plantSubmittedDocument(tx, cancelled, new Date());

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.lomba).toHaveLength(1);
        expect(dashboard.lomba[0]).toMatchObject({
          id: lombaId,
          participantCount: 2,
          submittedDocumentCount: 2,
          newestSubmittedDocumentAt: newerAnswer,
          awaitingProofCount: 0,
          newestAwaitingProofAt: null,
          hasPublishedResult: false,
        });
        expect(dashboard.lomba[0]?.newestRegistrationAt).toBeInstanceOf(Date);
      });
    });

    it("reads each cabang of a lomba of several with its own counts and its own published result", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
        ]);
        const lombaId = await plantLomba(tx, owned, "Lomba Sains");
        const physicsId = await plantCabangFromCompetition(tx, lombaId);
        const announcedOn = new Date("2026-11-01T00:00:00Z");
        const [chemistry] = await tx
          .insert(schema.competitionCategories)
          .values({
            competitionId: lombaId,
            position: 1,
            title: "Kimia",
            resultAnnouncementAt: announcedOn,
          })
          .returning({ id: schema.competitionCategories.id });
        if (!chemistry) throw new Error("No second cabang");
        const physicsEntry = await plantRegistration(tx, lombaId, physicsId, "confirmed");
        const chemistryEntry = await plantRegistration(tx, lombaId, chemistry.id, "confirmed");
        await plantRegistration(tx, lombaId, chemistry.id, "confirmed");
        await plantSubmittedDocument(tx, chemistryEntry, new Date());
        await tx.insert(schema.competitionResults).values({
          registrationId: physicsEntry,
          competitionId: lombaId,
          resultStatus: "published",
          publishedAt: new Date(),
        });

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.lomba[0]?.hasPublishedResult).toBe(true);
        expect(dashboard.lomba[0]?.cabang).toMatchObject([
          {
            id: physicsId,
            hasPublishedResult: true,
            participantCount: 1,
            submittedDocumentCount: 0,
          },
          {
            id: chemistry.id,
            title: "Kimia",
            resultAnnouncementAt: announcedOn,
            hasPublishedResult: false,
            participantCount: 2,
            submittedDocumentCount: 1,
            awaitingProofCount: 0,
          },
        ]);
      });
    });

    it("counts each cabang's transfer proofs that wait for a decision, through the registration paid for", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
        ]);
        const lombaId = await plantLomba(tx, owned, "Lomba Sains");
        const physicsId = await plantCabangFromCompetition(tx, lombaId);
        const [chemistry] = await tx
          .insert(schema.competitionCategories)
          .values({ competitionId: lombaId, position: 1, title: "Kimia" })
          .returning({ id: schema.competitionCategories.id });
        if (!chemistry) throw new Error("No second cabang");
        const lomba = {
          id: lombaId,
          institutionId: owned,
          feeRuleId: await plantFeeRule(tx, owned),
        };
        await plantProof(tx, lomba, physicsId, "pending_review");
        await plantProof(tx, lomba, physicsId, "rejected");
        await plantProof(tx, lomba, chemistry.id, "pending_review");
        await plantProof(tx, lomba, chemistry.id, "pending_review");

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.lomba[0]?.awaitingProofCount).toBe(3);
        expect(dashboard.lomba[0]?.cabang).toMatchObject([
          { id: physicsId, awaitingProofCount: 1 },
          { id: chemistry.id, awaitingProofCount: 2 },
        ]);
      });
    });

    it("gives a lomba of one cabang no cabang list", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
        ]);
        const lombaId = await plantLomba(tx, owned, "Lomba Esai");
        await plantCabangFromCompetition(tx, lombaId);

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.lomba[0]?.cabang).toEqual([]);
      });
    });

    it("reads where each draft stands with staff from its open check or its newest decision", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        // An account holds one open check at a time, so the second open check is a colleague's.
        const colleague = await plantUser(tx, "colleague");
        const owned = await plantInstitution(tx, "Milik Sendiri", [
          { userId: host, role: "institution_owner" },
          { userId: colleague, role: "institution_staff" },
        ]);
        const draftPatch = { status: "draft", publishedAt: null } as const;
        const inCheck = await plantLomba(tx, owned, "Sedang Diperiksa", draftPatch);
        const turnedDown = await plantLomba(tx, owned, "Dikembalikan", draftPatch);
        const sentAgain = await plantLomba(tx, owned, "Dikirim Lagi", draftPatch);
        const untouched = await plantLomba(tx, owned, "Belum Dikirim", draftPatch);
        const yesterday = new Date(Date.now() - 24 * HOUR_MS);
        await plantStaffCheck(tx, host, inCheck, { status: "pending_review" });
        await plantStaffCheck(tx, host, turnedDown, { ...TURNED_DOWN, reviewedAt: yesterday });
        await plantStaffCheck(tx, host, sentAgain, { ...TURNED_DOWN, reviewedAt: yesterday });
        await plantStaffCheck(tx, colleague, sentAgain, { status: "pending_review" });

        const dashboard = await readHostDashboard(host, tx);

        const staffCheckOf = (id: string) =>
          dashboard.lomba.find((lomba) => lomba.id === id)?.staffCheck;
        expect(staffCheckOf(inCheck)).toBe("pending");
        expect(staffCheckOf(turnedDown)).toBe("turned_down");
        expect(staffCheckOf(sentAgain)).toBe("pending");
        expect(staffCheckOf(untouched)).toBeNull();
      });
    });

    it("returns no institution and no lomba for an account that runs none", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");

        expect(await readHostDashboard(host, tx)).toEqual({
          institutions: [],
          institutionIdsWithDocumentsInReview: [],
          lomba: [],
        });
      });
    });

    it("names the institutions whose documents wait for staff, and not one staff already decided", async () => {
      await inRollback(async (tx) => {
        const host = await plantUser(tx, "host");
        const members = [{ userId: host, role: "institution_owner" as const }];
        const waiting = await plantInstitution(tx, "Dokumen menunggu", members);
        const decided = await plantInstitution(tx, "Dokumen diputuskan", members);
        const viaLink = await plantInstitution(tx, "Tautan menunggu", members);
        const requestOf = (institutionId: string) => ({
          institutionId,
          submittedByUserId: host,
          targetInstitutionType: "company" as const,
        });
        await tx.insert(schema.institutionVerificationSubmissions).values([
          { ...requestOf(waiting), requestedPath: "documents", status: "pending_review" },
          { ...requestOf(decided), requestedPath: "documents", status: "rejected" },
          {
            ...requestOf(viaLink),
            requestedPath: "instagram",
            instagramUrl: "https://www.instagram.com/tautan.menunggu/",
            status: "pending_review",
          },
        ]);

        const dashboard = await readHostDashboard(host, tx);

        expect(dashboard.institutionIdsWithDocumentsInReview).toEqual([waiting]);
      });
    });
  },
);
