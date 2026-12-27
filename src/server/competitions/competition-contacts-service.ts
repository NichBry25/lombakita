import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-contacts-service");

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  candidateProfiles,
  competitionContacts,
  competitions,
  platformOpsAuditLogs,
  recruiterVerificationSubmissions,
} from "@/server/db/schema";
import {
  assertCompetitionAccess,
  assertHostMayEditHostedCompetition,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  readSeenEditedAt,
  saveUnlessColleagueChangedPart,
} from "@/server/competitions/competition-part-edits";
import { COMPETITION_HOSTED_CONTACT_REMOVED_EVENT } from "@/server/competitions/competition-report-core";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import { hashHostIdentifier } from "@/server/host-trust/removed-host-identity";
import {
  assertOperatorHasNoInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";
import {
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import { isValidMobileNumber } from "@/server/recruiter-verification/recruiter-verification-core";
import {
  MAX_COMPETITION_CONTACTS,
  MAX_CONTACT_NAME_LENGTH,
  MAX_CONTACT_ROLE_LENGTH,
  type CompetitionContactInput,
  type CompetitionContactView,
} from "@/lib/competitions/competition-contacts";
import { toDialDigits } from "@/lib/competitions/organizer-contact";

export type OrganizerContactSuggestion = { mobileNumber: string | null };

export type CompetitionContactsForEditor = {
  contacts: CompetitionContactView[];
  isDraft: boolean;
  // Only a draft with no saved contact carries one, so the editor can prefill the first row.
  suggestion: OrganizerContactSuggestion | null;
};

const invalidContactField = (field: string, message: string): CompetitionError =>
  new CompetitionError("competition_contacts_invalid", 422, message, { fields: [field] });

const parsePhoneContact = (value: unknown, index: number): string => {
  const field = `contacts.${index}.phone`;
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!isValidMobileNumber(trimmed)) {
    throw invalidContactField(field, "phone must be a valid phone number");
  }
  const digits = toDialDigits(trimmed);
  if (digits === null) {
    throw invalidContactField(
      field,
      "phone must be an Indonesian number or a number with a + country code",
    );
  }
  if (digits.length < 8 || digits.length > 15) {
    throw invalidContactField(field, "phone must have 8 to 15 digits");
  }
  return digits;
};

const parseRequiredContactText = (
  value: unknown,
  field: string,
  maxLength: number,
  label: string,
): string => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (trimmed === "") throw invalidContactField(field, `${label} is required`);
  if (trimmed.length > maxLength) {
    throw invalidContactField(field, `${label} must be at most ${maxLength} characters`);
  }
  return trimmed;
};

export const parseContactRow = (row: unknown, index: number): CompetitionContactInput => {
  const fields = typeof row === "object" && row !== null ? (row as Record<string, unknown>) : {};
  return {
    name: parseRequiredContactText(
      fields.name,
      `contacts.${index}.name`,
      MAX_CONTACT_NAME_LENGTH,
      "name",
    ),
    phone: parsePhoneContact(fields.phone, index),
    roleLabel: parseRequiredContactText(
      fields.roleLabel,
      `contacts.${index}.roleLabel`,
      MAX_CONTACT_ROLE_LENGTH,
      "role",
    ),
  };
};

const parseContactsPayload = (payload: unknown): CompetitionContactInput[] => {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new CompetitionError(
      "competition_invalid_payload",
      400,
      "Request body must be a JSON object",
    );
  }
  const { contacts } = payload as { contacts?: unknown };
  if (!Array.isArray(contacts)) {
    throw new CompetitionError("competition_invalid_payload", 400, "contacts must be an array");
  }
  if (contacts.length === 0) {
    throw new CompetitionError(
      "competition_contacts_required",
      422,
      "A hosted competition needs at least one contact person",
    );
  }
  if (contacts.length > MAX_COMPETITION_CONTACTS) {
    throw invalidContactField(
      `contacts.${MAX_COMPETITION_CONTACTS}`,
      `at most ${MAX_COMPETITION_CONTACTS} contact persons`,
    );
  }
  return contacts.map(parseContactRow);
};

// The account's sign-up phone, else the number of its newest approved host request, which a host
// account that holds no sign-up profile may still carry.
const readSuggestedMobileNumber = async (userId: string, db: Database): Promise<string | null> => {
  const [profile] = await db
    .select({ phoneNumber: candidateProfiles.phoneNumber })
    .from(candidateProfiles)
    .where(eq(candidateProfiles.userId, userId))
    .limit(1);
  if (profile) return profile.phoneNumber;

  const [approvedRequest] = await db
    .select({ mobileNumber: recruiterVerificationSubmissions.mobileNumber })
    .from(recruiterVerificationSubmissions)
    .where(
      and(
        eq(recruiterVerificationSubmissions.userId, userId),
        eq(recruiterVerificationSubmissions.status, "approved"),
      ),
    )
    .orderBy(desc(recruiterVerificationSubmissions.submittedAt))
    .limit(1);
  return approvedRequest?.mobileNumber ?? null;
};

export const loadOrganizerContactSuggestion = async (
  userId: string,
  db: Database,
): Promise<OrganizerContactSuggestion> => {
  const mobileNumber = await readSuggestedMobileNumber(userId, db);
  return { mobileNumber };
};

/** The contact persons of a hosted competition in the order the host set them. */
export const listCompetitionContacts = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionContactView[]> => {
  const rows = await db
    .select({
      id: competitionContacts.id,
      name: competitionContacts.name,
      phone: competitionContacts.phone,
      roleLabel: competitionContacts.roleLabel,
    })
    .from(competitionContacts)
    .where(eq(competitionContacts.competitionId, competitionId))
    .orderBy(asc(competitionContacts.sortOrder), asc(competitionContacts.id));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    phone: row.phone ?? "",
    roleLabel: row.roleLabel ?? "",
  }));
};

export const getCompetitionContactsForEditor = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
): Promise<CompetitionContactsForEditor> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  const contacts = await listCompetitionContacts(competition.id, db);
  const isDraft = competition.status === "draft";
  const needsSuggestion = isDraft && contacts.length === 0;
  const suggestion = needsSuggestion ? await loadOrganizerContactSuggestion(actorUserId, db) : null;
  return { contacts, isDraft, suggestion };
};

// The audit row of a staff removal keeps a keyed hash and never the number, so the number can still be
// recognised when it is submitted again. The hash is pseudonymous: whoever holds the key can test a
// guess against it, and the audit row never holds the number.
const hashDialDigits = (digits: string): string => hashHostIdentifier("phone", digits);

const readRemovedPhoneHashes = async (
  tx: Database,
  competitionId: string,
): Promise<Set<string>> => {
  const rows = await tx
    .select({ phoneHash: sql<string | null>`${platformOpsAuditLogs.metadata}->>'phoneHash'` })
    .from(platformOpsAuditLogs)
    .where(
      and(
        eq(platformOpsAuditLogs.eventType, COMPETITION_HOSTED_CONTACT_REMOVED_EVENT),
        sql`${platformOpsAuditLogs.metadata}->>'competitionId' = ${competitionId}`,
      ),
    );
  const hashes = new Set<string>();
  for (const row of rows) {
    if (row.phoneHash !== null) hashes.add(row.phoneHash);
  }
  return hashes;
};

const assertNoRemovedNumberSubmitted = async (
  tx: Database,
  competitionId: string,
  contacts: readonly CompetitionContactInput[],
): Promise<void> => {
  const removedHashes = await readRemovedPhoneHashes(tx, competitionId);
  if (removedHashes.size === 0) return;
  const removedAt = contacts.findIndex((contact) =>
    removedHashes.has(hashDialDigits(contact.phone)),
  );
  if (removedAt === -1) return;
  throw new CompetitionError(
    "competition_contacts_invalid",
    422,
    "This number was removed at its owner's request and cannot be shown again",
    { fields: [`contacts.${removedAt}.phone`], reason: "contact_number_removed" },
  );
};

const toComparableContact = (contact: CompetitionContactInput) => [
  contact.name,
  contact.phone,
  contact.roleLabel,
];

const contactListsMatch = (
  stored: CompetitionContactInput[],
  submitted: CompetitionContactInput[],
): boolean => {
  const storedKey = JSON.stringify(stored.map(toComparableContact));
  const submittedKey = JSON.stringify(submitted.map(toComparableContact));
  return storedKey === submittedKey;
};

// The only editor write of the contact persons, so a live competition's contacts never pass the
// post-publish classifier and never send competition.edited. The access check runs before the lock so
// an account that is no member never takes it. The competitions row is then locked whatever its
// status, so two saves on one competition queue instead of both inserting a full list, and the checks
// run again on the locked row.
export const replaceCompetitionContactsForEditor = async (
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<CompetitionContactView[]> =>
  db.transaction(async (tx) => {
    await assertHostMayEditHostedCompetition(tx, actorUserId, competitionId);
    const partSave = {
      competitionId,
      part: "contacts" as const,
      scopeId: competitionId,
      actorUserId,
      seenEditedAt: readSeenEditedAt(payload),
    };

    const writeContacts = async () => {
      await assertNoPendingHostCheck(tx, competitionId);
      const contacts = parseContactsPayload(payload);
      await assertNoRemovedNumberSubmitted(tx, competitionId, contacts);
      const stored = await listCompetitionContacts(competitionId, tx);
      await tx
        .delete(competitionContacts)
        .where(eq(competitionContacts.competitionId, competitionId));
      await tx.insert(competitionContacts).values(
        contacts.map((contact, sortOrder) => ({
          competitionId,
          name: contact.name,
          phone: contact.phone,
          roleLabel: contact.roleLabel,
          sortOrder,
        })),
      );
      const saved = await listCompetitionContacts(competitionId, tx);
      return { result: saved, changedThePart: !contactListsMatch(stored, contacts) };
    };

    return saveUnlessColleagueChangedPart(tx, partSave, writeContacts, {
      assertAccessUnderLock: () =>
        assertHostMayEditHostedCompetition(tx, actorUserId, competitionId),
    });
  });

const contactNotFoundError = (): CompetitionError =>
  new CompetitionError("competition_not_found", 404, "Contact not found");

// Runs on a frozen competition and may leave a competition with no contact, because the host cannot
// edit while frozen and a person shown here must be removable.
export const removeHostedContactAsStaff = async (
  actorUserId: string,
  competitionId: string,
  contactId: string,
  db: Database = getDb(),
): Promise<void> => {
  await db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, actorUserId);
    const [competition] = await tx
      .select({ institutionId: competitions.institutionId, channel: competitions.channel })
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .for("no key update");
    if (!competition)
      throw new CompetitionError("competition_not_found", 404, "Competition not found");
    if (competition.channel !== "hosted") throw contactNotFoundError();

    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      competition.institutionId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );

    const [removed] = await tx
      .delete(competitionContacts)
      .where(
        and(
          eq(competitionContacts.id, contactId),
          eq(competitionContacts.competitionId, competitionId),
        ),
      )
      .returning({ id: competitionContacts.id, phone: competitionContacts.phone });
    if (!removed) throw contactNotFoundError();

    const phoneHash = removed.phone === null ? null : hashDialDigits(removed.phone);
    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: competition.institutionId,
      eventType: COMPETITION_HOSTED_CONTACT_REMOVED_EVENT,
      metadata: { competitionId, contactId, phoneHash },
    });
  });
};
