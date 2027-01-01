// @vitest-environment node
//
// ONE FILE FOR ONE ENTRY, AGAINST A REAL POSTGRES.
//
// Files are sent through the service the upload route calls, a team and a person are registered,
// removed and cancelled through their services, and an account is deleted through the production
// deletion. Only storage and the queue are replaced. now() is one instant inside a transaction, so
// a test about the newest file dates the older row by hand. Every test runs inside a transaction
// that is always rolled back, so nothing it seeds survives it.

import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionRollbackError, and, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";
import {
  competitionContacts,
  competitionRegistrations,
  competitionSubmissions,
  competitions,
  institutionAuditLogs,
  institutionMemberships,
  institutions,
} from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { DEIDENTIFIED_TEXT } from "@/server/accounts/deidentified-identity";
import { plantCabangFromCompetition } from "@/server/testing/hosted-cabang-seed";
import {
  deleteAccount,
  seedPerson,
  seedTeam,
  type SeededPerson,
  type SeededTeamCompetition,
} from "@/server/testing/team-seed";
import { TEST_DATABASE_URL, skipWithoutDatabase } from "@/server/testing/database-url";

const spies = vi.hoisted(() => ({
  enqueueSubmissionReceived: vi.fn(),
  enqueueRegistrationConfirmed: vi.fn(),
  enqueueRegistrationCancelled: vi.fn(),
  enqueueRegistrationDocumentsRequested: vi.fn(),
  enqueueParticipantRemoved: vi.fn(),
  enqueueParticipantRemovalUndone: vi.fn(),
}));

vi.mock("@/server/async/enqueue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/async/enqueue")>()),
  ...spies,
}));

// The work that follows an answer is collected, so a test waits for it before the rollback.
const afterAnswer = vi.hoisted(() => [] as Promise<unknown>[]);

vi.mock("@/server/async/finish-after-response", () => ({
  finishAfterResponse: (work: Promise<unknown>) => {
    afterAnswer.push(work);
  },
}));

const storage = vi.hoisted(() => ({
  isR2Available: vi.fn(),
  headObject: vi.fn(),
  readObjectHead: vi.fn(),
  deleteObject: vi.fn(),
  listObjects: vi.fn(),
  generatePresignedGetUrl: vi.fn(),
}));

vi.mock("@/server/storage/r2.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/storage/r2.client")>()),
  ...storage,
}));

import {
  getSubmissionForInstitution,
  resolveSubmissionFileUrlForInstitution,
} from "@/server/participants/submission-file-service";
import {
  removeParticipant,
  undoParticipantRemoval,
} from "@/server/participants/participant-removal-service";
import {
  cancelRegistration,
  createIndividualRegistration,
} from "@/server/registrations/registration-service";
import { buildSubmissionRegistrationPrefix } from "@/server/submissions/submission-constants";
import {
  parseSubmissionDescriptionEdit,
  parseSubmissionFileMetadata,
  SubmissionError,
  toCandidateSubmission,
} from "@/server/submissions/submission-core";
import {
  createOrReplaceSubmission,
  getSubmission,
  getSubmissionViewForRegistration,
  resolveSubmissionFileUrlForCandidate,
  updateSubmissionDescription,
} from "@/server/submissions/submission-service";
import {
  cancelTeamRegistration,
  submitTeamRegistration,
} from "@/server/teams/team-registration-service";

const PDF_HEAD = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a]);
const DAY_MS = 24 * 60 * 60 * 1000;
const MARKER = "cursub";

beforeEach(() => {
  afterAnswer.length = 0;
  for (const spy of Object.values(spies)) {
    spy.mockReset().mockResolvedValue({});
  }
  storage.isR2Available.mockReset().mockReturnValue(true);
  storage.headObject.mockReset().mockResolvedValue({ sizeBytes: 100 });
  storage.readObjectHead.mockReset().mockResolvedValue(PDF_HEAD);
  storage.deleteObject.mockReset().mockResolvedValue(undefined);
  storage.listObjects.mockReset().mockResolvedValue([]);
  storage.generatePresignedGetUrl
    .mockReset()
    .mockImplementation(async (key: string) => `https://r2.test/get/${key}`);
});

const client = TEST_DATABASE_URL ? postgres(TEST_DATABASE_URL, { max: 1 }) : null;
const db = client ? drizzle(client, { schema }) : null;

afterAll(async () => {
  await client?.end();
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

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

const asDb = (tx: Tx): Database => tx as unknown as Database;

// ── Seeding ──────────────────────────────────────────────────────────────────────────────────

type World = SeededTeamCompetition & { uploadAt: Date };

const seedWorld = async (tx: Tx): Promise<World> => {
  const suffix = randomUUID().slice(0, 8);
  const organiser = await seedPerson(tx, MARKER);
  const institutionSlug = `${MARKER}-inst-${suffix}`;
  const competitionSlug = `${MARKER}-comp-${suffix}`;
  const eventStartAt = new Date(Date.now() + 60 * DAY_MS);
  const [institution] = await tx
    .insert(institutions)
    .values({
      slug: institutionSlug,
      institutionType: "company",
      displayName: `Panitia ${suffix}`,
      verificationStatus: "verified",
    })
    .returning({ id: institutions.id });
  await tx.insert(institutionMemberships).values({
    institutionId: institution!.id,
    userId: organiser.id,
    membershipRole: "institution_owner",
    status: "active",
  });
  const [competition] = await tx
    .insert(competitions)
    .values({
      institutionId: institution!.id,
      slug: competitionSlug,
      title: `Lomba ${suffix}`,
      description: "Deskripsi lomba",
      status: "published",
      mode: "both",
      location: "online",
      minTeamSize: 2,
      maxTeamSize: 4,
      registrationStartAt: new Date(Date.now() - 10 * DAY_MS),
      registrationEndAt: new Date(Date.now() + 30 * DAY_MS),
      eventStartAt,
      eventEndAt: new Date(Date.now() + 65 * DAY_MS),
      resultAnnouncementAt: new Date(Date.now() + 70 * DAY_MS),
      allowCancellation: true,
      cancellationCutoffDays: 1,
    })
    .returning({ id: competitions.id });
  await tx.insert(competitionContacts).values({
    competitionId: competition!.id,
    name: "Panitia Uji",
    phone: "6281234567890",
    roleLabel: "Panitia",
  });
  const categoryId = await plantCabangFromCompetition(tx, competition!.id);
  return {
    institutionId: institution!.id,
    institutionSlug,
    organiserId: organiser.id,
    competitionId: competition!.id,
    competitionSlug,
    categoryId,
    // Inside the submission window, which opens with the event.
    uploadAt: new Date(eventStartAt.getTime() + DAY_MS),
  };
};

type Entrant = { person: SeededPerson; registrationId: string };

type Team = { teamId: string; captain: Entrant; first: Entrant; second: Entrant };

const registerTeamOfThree = async (tx: Tx, world: World): Promise<Team> => {
  const captain = await seedPerson(tx, MARKER);
  const first = await seedPerson(tx, MARKER);
  const second = await seedPerson(tx, MARKER);
  const teamId = await seedTeam(tx, world, captain, [first, second]);
  const registered = await submitTeamRegistration(
    captain.id,
    world.competitionId,
    teamId,
    asDb(tx),
  );
  const entrantOf = (person: SeededPerson): Entrant => {
    const row = registered.registrations.find((entry) => entry.studentId === person.id);
    if (!row) throw new Error("no registration row for the person");
    return { person, registrationId: row.id };
  };
  return {
    teamId,
    captain: entrantOf(captain),
    first: entrantOf(first),
    second: entrantOf(second),
  };
};

const registerPerson = async (tx: Tx, world: World, person: SeededPerson): Promise<Entrant> => {
  const registration = await createIndividualRegistration(person.id, world.competitionId, asDb(tx));
  return { person, registrationId: registration.id };
};

// ── The services ─────────────────────────────────────────────────────────────────────────────

// The body a page sends for a new file. Without a text it names none.
const uploadBodyOf = (
  world: World,
  entrant: Entrant,
  fileName: string,
  text?: { description: string | null; shownDescription: string | null },
) => {
  const prefix = buildSubmissionRegistrationPrefix(world.competitionId, entrant.registrationId);
  return { fileKey: `${prefix}${randomUUID()}`, fileName, fileSizeBytes: 100, ...text };
};

// The body of an upload, read as the route reads it.
const sendUpload = async (
  tx: Tx,
  world: World,
  entrant: Entrant,
  body: ReturnType<typeof uploadBodyOf>,
) => {
  const metadata = parseSubmissionFileMetadata(body);
  if (metadata instanceof SubmissionError) throw metadata;
  const record = await createOrReplaceSubmission(
    world.competitionId,
    entrant.registrationId,
    entrant.person.id,
    metadata,
    asDb(tx),
    world.uploadAt,
  );
  await Promise.all(afterAnswer.splice(0));
  return record;
};

const upload = (
  tx: Tx,
  world: World,
  entrant: Entrant,
  fileName: string,
  text?: { description: string | null; shownDescription: string | null },
) => sendUpload(tx, world, entrant, uploadBodyOf(world, entrant, fileName, text));

// The code a refused call answers, or that it was taken.
const refusalOf = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "accepted",
    (error: unknown) => (error as SubmissionError).code,
  );

const dateByHand = async (
  tx: Tx,
  submissionId: string,
  dates: { submittedAt: Date; updatedAt?: Date },
): Promise<void> => {
  await tx
    .update(competitionSubmissions)
    .set(dates)
    .where(eq(competitionSubmissions.id, submissionId));
};

const yesterday = (): Date => new Date(Date.now() - DAY_MS);
const tomorrow = (): Date => new Date(Date.now() + DAY_MS);

const remove = (tx: Tx, world: World, entrant: Entrant) =>
  removeParticipant(
    {
      actorUserId: world.organiserId,
      institutionId: world.institutionId,
      competitionId: world.competitionId,
      registrationId: entrant.registrationId,
      reason: "Tidak memenuhi syarat peserta",
      confirmWholeTeam: false,
      newCaptainUserId: null,
      now: new Date(),
    },
    asDb(tx),
  );

const undoRemoval = (tx: Tx, world: World, entrant: Entrant) =>
  undoParticipantRemoval(
    {
      actorUserId: world.organiserId,
      institutionId: world.institutionId,
      competitionId: world.competitionId,
      registrationId: entrant.registrationId,
      now: new Date(),
    },
    asDb(tx),
  );

const cancelTeam = (tx: Tx, world: World, team: Team) =>
  cancelTeamRegistration(
    team.captain.person.id,
    world.competitionId,
    team.teamId,
    "Berhalangan hadir",
    asDb(tx),
  );

// The file name each of the two organizer readers answers for a registration.
const fileNameForOrganizer = async (
  tx: Tx,
  world: World,
  entrant: Entrant,
): Promise<string | null> => {
  const view = await getSubmissionForInstitution(
    world.institutionId,
    world.organiserId,
    world.competitionId,
    entrant.registrationId,
    asDb(tx),
  );
  return view?.fileName ?? null;
};

const fileUrlForOrganizer = async (tx: Tx, world: World, entrant: Entrant): Promise<string> => {
  const { url } = await resolveSubmissionFileUrlForInstitution(
    world.institutionId,
    world.organiserId,
    world.competitionId,
    entrant.registrationId,
    "inline",
    asDb(tx),
  );
  return url;
};

const storedRowOf = async (tx: Tx, entrant: Entrant) => {
  const [row] = await tx
    .select()
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, entrant.registrationId));
  if (!row) throw new Error("no submission on the registration row");
  return row;
};

// The edit a page sends: its new text with the version, the date and the text of the submission
// it shows.
const editFrom = (shown: Parameters<typeof toCandidateSubmission>[0], description: string) => {
  const { version, submittedAt, description: shownDescription } = toCandidateSubmission(shown);
  const edit = parseSubmissionDescriptionEdit({
    description,
    version,
    submittedAt,
    shownDescription,
  });
  if (edit instanceof SubmissionError) throw edit;
  return edit;
};

const editDescription = (
  tx: Tx,
  world: World,
  entrant: Entrant,
  edit: ReturnType<typeof editFrom>,
) =>
  updateSubmissionDescription(
    world.competitionId,
    entrant.registrationId,
    entrant.person.id,
    edit,
    asDb(tx),
    world.uploadAt,
  );

// What each of the three candidate readers answers to a member about their own registration.
const filesForCandidate = async (tx: Tx, world: World, entrant: Entrant) => {
  const read = await getSubmission(
    world.competitionId,
    entrant.registrationId,
    entrant.person.id,
    asDb(tx),
  );
  const link = await resolveSubmissionFileUrlForCandidate(
    world.competitionId,
    entrant.registrationId,
    entrant.person.id,
    "inline",
    asDb(tx),
  );
  const view = await getSubmissionViewForRegistration(
    entrant.registrationId,
    entrant.person.id,
    asDb(tx),
  );
  return {
    read: read?.fileName,
    linkedUrl: link.url,
    page: view?.submission?.fileName,
  };
};

// Every column of the stored rows of a team.
const storedRowsOfTeam = async (tx: Tx, team: Team) => {
  const registrationIds = [team.captain, team.first, team.second].map(
    (entrant) => entrant.registrationId,
  );
  return tx
    .select()
    .from(competitionSubmissions)
    .where(inArray(competitionSubmissions.registrationId, registrationIds))
    .orderBy(competitionSubmissions.id);
};

const descriptionAndWriterOf = async (tx: Tx, entrant: Entrant) => {
  const { description, descriptionById } = await storedRowOf(tx, entrant);
  return { description, descriptionById };
};

const fileNameForCandidate = async (
  tx: Tx,
  world: World,
  entrant: Entrant,
): Promise<string | null> => {
  const read = await getSubmission(
    world.competitionId,
    entrant.registrationId,
    entrant.person.id,
    asDb(tx),
  );
  return read?.fileName ?? null;
};

// ── Tests ────────────────────────────────────────────────────────────────────────────────────

describe.skipIf(skipWithoutDatabase)("the current submission of an entry", () => {
  it("a file of a member is the file of the captain, of the other members and of the organizer", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const sent = await upload(tx, world, team.first, "anggota.pdf");
      const url = `https://r2.test/get/${sent.fileKey}`;

      for (const reader of [team.captain, team.first, team.second]) {
        expect(await filesForCandidate(tx, world, reader)).toEqual({
          read: "anggota.pdf",
          linkedUrl: url,
          page: "anggota.pdf",
        });
        expect(await fileNameForOrganizer(tx, world, reader)).toBe("anggota.pdf");
        expect(await fileUrlForOrganizer(tx, world, reader)).toBe(url);
      }
    });
  });

  it("the newest sent file stands for the team", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const older = await upload(tx, world, team.captain, "lama.pdf");
      await upload(tx, world, team.first, "baru.pdf");
      await dateByHand(tx, older.id, { submittedAt: yesterday(), updatedAt: tomorrow() });

      expect(await fileNameForCandidate(tx, world, team.captain)).toBe("baru.pdf");
      expect(await fileNameForOrganizer(tx, world, team.captain)).toBe("baru.pdf");
    });
  });

  it("a row emptied by an account deletion comes after a file that is still there", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.first, "anggota.pdf");
      await deleteAccount(asDb(tx), MARKER, team.first.person);

      expect(await fileNameForOrganizer(tx, world, team.captain)).toBe(DEIDENTIFIED_TEXT);

      const kept = await upload(tx, world, team.captain, "kapten.pdf");
      await dateByHand(tx, kept.id, { submittedAt: yesterday() });

      expect(await fileNameForCandidate(tx, world, team.captain)).toBe("kapten.pdf");
      expect(await fileNameForOrganizer(tx, world, team.captain)).toBe("kapten.pdf");
    });
  });

  it("the file of a deleted account cannot be opened", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.first, "anggota.pdf");
      await deleteAccount(asDb(tx), MARKER, team.first.person);

      const forCandidate = await refusalOf(
        resolveSubmissionFileUrlForCandidate(
          world.competitionId,
          team.captain.registrationId,
          team.captain.person.id,
          "inline",
          asDb(tx),
        ),
      );
      const forOrganizer = await refusalOf(fileUrlForOrganizer(tx, world, team.captain));
      const audited = await tx
        .select({ action: institutionAuditLogs.action })
        .from(institutionAuditLogs)
        .where(
          and(
            eq(institutionAuditLogs.institutionId, world.institutionId),
            eq(institutionAuditLogs.action, "submission.file_accessed"),
          ),
        );

      expect({ forCandidate, forOrganizer, audited }).toEqual({
        forCandidate: "submission_not_found",
        forOrganizer: "submission_not_found",
        audited: [],
      });
    });
  });

  it("a removed member's file is not the team's, and comes back when the removal is undone", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const older = await upload(tx, world, team.captain, "kapten.pdf");
      await upload(tx, world, team.first, "anggota.pdf");
      await dateByHand(tx, older.id, { submittedAt: yesterday() });

      await remove(tx, world, team.first);

      expect(await fileNameForCandidate(tx, world, team.captain)).toBe("kapten.pdf");
      expect(await fileNameForOrganizer(tx, world, team.captain)).toBe("kapten.pdf");

      await undoRemoval(tx, world, team.first);

      expect(await fileNameForCandidate(tx, world, team.captain)).toBe("anggota.pdf");
      expect(await fileNameForOrganizer(tx, world, team.captain)).toBe("anggota.pdf");
    });
  });

  it("a cancelled team reads the files of the rows cancelled with it", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.first, "anggota.pdf");

      await cancelTeam(tx, world, team);

      expect(await fileNameForOrganizer(tx, world, team.captain)).toBe("anggota.pdf");
      expect(await fileNameForOrganizer(tx, world, team.second)).toBe("anggota.pdf");
    });
  });

  it("a cancelled team does not read the file of a member removed before", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const older = await upload(tx, world, team.captain, "kapten.pdf");
      await upload(tx, world, team.first, "anggota.pdf");
      await dateByHand(tx, older.id, { submittedAt: yesterday() });
      await remove(tx, world, team.first);

      await cancelTeam(tx, world, team);

      expect(await fileNameForOrganizer(tx, world, team.captain)).toBe("kapten.pdf");
      expect(await fileNameForOrganizer(tx, world, team.second)).toBe("kapten.pdf");
    });
  });

  it("a person who registered again does not read the file of the older registration", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const person = await seedPerson(tx, MARKER);
      const older = await registerPerson(tx, world, person);
      await upload(tx, world, older, "lama.pdf");
      await cancelRegistration(
        person.id,
        world.competitionId,
        older.registrationId,
        "Berhalangan hadir",
        asDb(tx),
      );

      const again = await registerPerson(tx, world, person);

      const [oldRow] = await tx
        .select({ status: competitionRegistrations.status })
        .from(competitionRegistrations)
        .where(eq(competitionRegistrations.id, older.registrationId));
      expect(oldRow!.status).toBe("cancelled");
      expect(again.registrationId).not.toBe(older.registrationId);
      expect(await fileNameForCandidate(tx, world, again)).toBeNull();
      expect(await fileNameForOrganizer(tx, world, again)).toBeNull();
    });
  });
});

describe.skipIf(skipWithoutDatabase)("a file that is sent for an entry", () => {
  it("the first file of a second member gets the next version of the team", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);

      const first = await upload(tx, world, team.first, "satu.pdf");
      const second = await upload(tx, world, team.second, "dua.pdf");
      const third = await upload(tx, world, team.first, "tiga.pdf");

      expect([first.version, second.version, third.version]).toEqual([1, 2, 3]);
    });
  });

  it("a replacement gets a new date", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const older = await upload(tx, world, team.first, "lama.pdf");
      await dateByHand(tx, older.id, { submittedAt: yesterday() });

      const replaced = await upload(tx, world, team.first, "baru.pdf");

      const [stored] = await tx
        .select({ sentNow: sql<boolean>`${competitionSubmissions.submittedAt} = now()` })
        .from(competitionSubmissions)
        .where(eq(competitionSubmissions.id, replaced.id));
      expect(stored!.sentNow).toBe(true);
    });
  });

  it("a text that a teammate sends along unchanged keeps its writer and goes with the writer's account", async () => {
    // The teammate sends the new file from their own row, then from the writer's row.
    for (const sendsFromOwnRow of [true, false]) {
      await inRollback(async (tx) => {
        const world = await seedWorld(tx);
        const team = await registerTeamOfThree(tx, world);
        const writer = team.first;
        const teammate = team.second;
        const addressed = sendsFromOwnRow
          ? teammate
          : { person: teammate.person, registrationId: writer.registrationId };
        await upload(tx, world, writer, "satu.pdf", {
          description: "Tautan karya",
          shownDescription: null,
        });
        await upload(tx, world, addressed, "dua.pdf", {
          description: "Tautan karya",
          shownDescription: "Tautan karya",
        });

        await deleteAccount(asDb(tx), MARKER, writer.person);

        const stored = await storedRowOf(tx, addressed);
        expect(stored.description).toBeNull();
        expect(stored.fileName).toBe("dua.pdf");
        expect(stored.fileKey).not.toBe(DEIDENTIFIED_TEXT);
      });
    }
  });

  it("a changed text belongs to the uploader", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan lama",
        shownDescription: null,
      });
      await upload(tx, world, team.second, "dua.pdf", {
        description: "Tautan baru",
        shownDescription: "Tautan lama",
      });

      await deleteAccount(asDb(tx), MARKER, team.first.person);

      const stored = await storedRowOf(tx, team.second);
      expect(stored.description).toBe("Tautan baru");
    });
  });

  it("an upload that leaves the text alone keeps the newest text and its writer", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const shown = await upload(tx, world, team.second, "satu.pdf", {
        description: "Tautan lama",
        shownDescription: null,
      });
      await editDescription(tx, world, team.first, editFrom(shown, "Tautan baru"));
      await dateByHand(tx, shown.id, { submittedAt: yesterday() });

      await upload(tx, world, team.captain, "dua.pdf");

      const read = await getSubmission(
        world.competitionId,
        team.captain.registrationId,
        team.captain.person.id,
        asDb(tx),
      );
      expect({ fileName: read?.fileName, description: read?.description }).toEqual({
        fileName: "dua.pdf",
        description: "Tautan baru",
      });
      expect(await descriptionAndWriterOf(tx, team.captain)).toEqual({
        description: "Tautan baru",
        descriptionById: team.first.person.id,
      });

      await deleteAccount(asDb(tx), MARKER, team.first.person);

      expect(await descriptionAndWriterOf(tx, team.captain)).toEqual({
        description: null,
        descriptionById: null,
      });
    });
  });

  it("an upload with a changed text is refused when a teammate changed it in between", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const shown = await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan lama",
        shownDescription: null,
      });
      await editDescription(tx, world, team.second, editFrom(shown, "Tautan rekan"));
      const before = await storedRowsOfTeam(tx, team);

      const outcome = await refusalOf(
        upload(tx, world, team.captain, "dua.pdf", {
          description: "Tautan kapten",
          shownDescription: "Tautan lama",
        }),
      );

      expect({ outcome, rows: await storedRowsOfTeam(tx, team) }).toEqual({
        outcome: "submission_changed_since_seen",
        rows: before,
      });
    });
  });

  it("a refused upload leaves no file", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan lama",
        shownDescription: null,
      });

      const outcome = await refusalOf(
        upload(tx, world, team.captain, "dua.pdf", {
          description: "Tautan kapten",
          shownDescription: null,
        }),
      );

      const [refusedKey] = storage.headObject.mock.lastCall!;
      expect({ outcome, deleted: storage.deleteObject.mock.calls }).toEqual({
        outcome: "submission_changed_since_seen",
        deleted: [[refusedKey, 5000]],
      });
    });
  });

  it("a second request with the key of the current file never deletes it", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const body = uploadBodyOf(world, team.first, "karya.pdf", {
        description: "Tautan karya",
        shownDescription: null,
      });
      await sendUpload(tx, world, team.first, body);

      const sentAgain = await refusalOf(sendUpload(tx, world, team.first, body));
      const underAnotherType = await refusalOf(
        sendUpload(tx, world, team.first, { ...body, fileName: "karya.png" }),
      );

      expect({ sentAgain, underAnotherType, deleted: storage.deleteObject.mock.calls }).toEqual({
        sentAgain: "submission_changed_since_seen",
        underAnotherType: "submission_invalid_file_type",
        deleted: [],
      });
    });
  });

  it("an upload can change the text and clear it", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const older = await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan lama",
        shownDescription: null,
      });
      await dateByHand(tx, older.id, { submittedAt: yesterday() });

      await upload(tx, world, team.captain, "dua.pdf", {
        description: "Tautan baru",
        shownDescription: "Tautan lama",
      });
      const changed = await descriptionAndWriterOf(tx, team.captain);
      await upload(tx, world, team.captain, "tiga.pdf", {
        description: null,
        shownDescription: "Tautan baru",
      });
      const cleared = await descriptionAndWriterOf(tx, team.captain);

      expect({ changed, cleared }).toEqual({
        changed: { description: "Tautan baru", descriptionById: team.captain.person.id },
        cleared: { description: null, descriptionById: null },
      });
    });
  });

  it("a member who is removed while the file is checked does not become the sender", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.captain, "kapten.pdf");
      const before = await storedRowsOfTeam(tx, team);
      storage.headObject.mockImplementationOnce(async () => {
        await remove(tx, world, team.first);
        return { sizeBytes: 100 };
      });
      const sender = { person: team.first.person, registrationId: team.captain.registrationId };

      const outcome = await refusalOf(upload(tx, world, sender, "anggota.pdf"));

      expect({ outcome, rows: await storedRowsOfTeam(tx, team) }).toEqual({
        outcome: "submission_registration_not_found",
        rows: before,
      });
    });
  });

  it("a registration that is cancelled while the file is checked takes no file", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const person = await seedPerson(tx, MARKER);
      const entrant = await registerPerson(tx, world, person);
      await upload(tx, world, entrant, "lama.pdf");
      const before = await storedRowOf(tx, entrant);
      storage.headObject.mockImplementationOnce(async () => {
        await cancelRegistration(
          person.id,
          world.competitionId,
          entrant.registrationId,
          "Berhalangan hadir",
          asDb(tx),
        );
        return { sizeBytes: 100 };
      });

      const outcome = await refusalOf(upload(tx, world, entrant, "baru.pdf"));

      expect({ outcome, row: await storedRowOf(tx, entrant) }).toEqual({
        outcome: "submission_registration_cancelled",
        row: before,
      });
    });
  });

  it("an erased text does not come back with a teammate's upload", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan terhapus",
        shownDescription: null,
      });
      await deleteAccount(asDb(tx), MARKER, team.first.person);

      await upload(tx, world, team.second, "dua.pdf");

      const rows = await storedRowsOfTeam(tx, team);
      expect(rows.map((row) => row.description)).toEqual([null, null]);
    });
  });

  it("a page that still shows an erased text cannot store it again", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan terhapus",
        shownDescription: null,
      });
      await deleteAccount(asDb(tx), MARKER, team.first.person);

      const outcome = await refusalOf(
        upload(tx, world, team.second, "dua.pdf", {
          description: "Tautan terhapus",
          shownDescription: "Tautan terhapus",
        }),
      );

      const rows = await storedRowsOfTeam(tx, team);
      expect({ outcome, texts: rows.map((row) => row.description) }).toEqual({
        outcome: "submission_changed_since_seen",
        texts: [null],
      });
    });
  });
});

describe.skipIf(skipWithoutDatabase)("an edit of the description of an entry", () => {
  it("an edit writes the current file of a teammate and names the editor as writer", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const sent = await upload(tx, world, team.first, "anggota.pdf", {
        description: "Tautan lama",
        shownDescription: null,
      });

      await editDescription(tx, world, team.captain, editFrom(sent, "Tautan baru"));

      const stored = await storedRowOf(tx, team.first);
      expect({
        description: stored.description,
        descriptionById: stored.descriptionById,
        submittedById: stored.submittedById,
      }).toEqual({
        description: "Tautan baru",
        descriptionById: team.captain.person.id,
        submittedById: team.first.person.id,
      });
    });
  });

  it("an edit of a file that was replaced in between is refused and changes nothing", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const shown = await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan satu",
        shownDescription: null,
      });
      await upload(tx, world, team.first, "dua.pdf");

      await expect(
        editDescription(tx, world, team.captain, editFrom(shown, "Tautan kapten")),
      ).rejects.toMatchObject({ code: "submission_changed_since_seen" });

      expect((await storedRowOf(tx, team.first)).description).toBe("Tautan satu");
    });
  });

  it("an edit of a file with the same version and another date is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      // Planted directly: an upload gives the second row of a team the next version.
      const plant = async (entrant: Entrant, description: string, submittedAt: Date) => {
        const [row] = await tx
          .insert(competitionSubmissions)
          .values({
            registrationId: entrant.registrationId,
            submittedById: entrant.person.id,
            fileKey: `planted/${randomUUID()}`,
            fileName: "karya.pdf",
            description,
            version: 1,
            submittedAt,
          })
          .returning();
        return row!;
      };
      const shown = await plant(team.captain, "Tautan bersama", yesterday());
      await plant(team.first, "Tautan bersama", new Date());

      await expect(
        editDescription(tx, world, team.captain, editFrom(shown, "Tautan baru")),
      ).rejects.toMatchObject({ code: "submission_changed_since_seen" });

      expect((await storedRowOf(tx, team.captain)).description).toBe("Tautan bersama");
      expect((await storedRowOf(tx, team.first)).description).toBe("Tautan bersama");
    });
  });

  it("the second of two edits from one shown state is refused", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const shown = await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan lama",
        shownDescription: null,
      });
      await editDescription(tx, world, team.captain, editFrom(shown, "Tautan pertama"));

      await expect(
        editDescription(tx, world, team.second, editFrom(shown, "Tautan kedua")),
      ).rejects.toMatchObject({ code: "submission_changed_since_seen" });

      expect(await descriptionAndWriterOf(tx, team.first)).toEqual({
        description: "Tautan pertama",
        descriptionById: team.captain.person.id,
      });
    });
  });

  it("an edit that changes nothing writes nothing", async () => {
    await inRollback(async (tx) => {
      const world = await seedWorld(tx);
      const team = await registerTeamOfThree(tx, world);
      const sent = await upload(tx, world, team.first, "satu.pdf", {
        description: "Tautan karya",
        shownDescription: null,
      });
      await dateByHand(tx, sent.id, { submittedAt: sent.submittedAt, updatedAt: yesterday() });
      const before = await storedRowOf(tx, team.first);

      const answered = await editDescription(
        tx,
        world,
        team.captain,
        editFrom(sent, "Tautan karya"),
      );

      const after = await storedRowOf(tx, team.first);
      expect(answered.id).toBe(before.id);
      expect({ updatedAt: after.updatedAt, descriptionById: after.descriptionById }).toEqual({
        updatedAt: before.updatedAt,
        descriptionById: team.first.person.id,
      });
    });
  });
});
