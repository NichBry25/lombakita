import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-contacts-service");

import { and, asc, desc, eq } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  candidateProfiles,
  competitionContacts,
  competitions,
  recruiterVerificationSubmissions,
  users,
} from "@/server/db/schema";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozenForOrganizer,
  competitionNotHostedError,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { COMPETITION_HOSTED_CONTACT_REMOVED_EVENT } from "@/server/competitions/competition-report-core";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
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

export type OrganizerContactSuggestion = { mobileNumber: string | null; email: string };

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
  const [account] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return { mobileNumber, email: account!.email };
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

// The only editor write of the contact persons, so a live competition's contacts never pass the
// post-publish classifier and never send competition.edited. The competitions row is locked whatever
// its status, so two saves on one competition queue instead of both inserting a full list.
export const replaceCompetitionContactsForEditor = async (
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<CompetitionContactView[]> =>
  db.transaction(async (tx) => {
    await tx
      .select({ id: competitions.id })
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .for("no key update");
    const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", tx);
    assertCompetitionIsHosted(competition, competitionNotHostedError);
    assertCompetitionNotFrozenForOrganizer(competition);
    await assertNoPendingHostCheck(tx, competition.id);
    const contacts = parseContactsPayload(payload);
    await tx
      .delete(competitionContacts)
      .where(eq(competitionContacts.competitionId, competition.id));
    await tx.insert(competitionContacts).values(
      contacts.map((contact, sortOrder) => ({
        competitionId: competition.id,
        name: contact.name,
        phone: contact.phone,
        roleLabel: contact.roleLabel,
        sortOrder,
      })),
    );
    return listCompetitionContacts(competition.id, tx);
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

    const removed = await tx
      .delete(competitionContacts)
      .where(
        and(
          eq(competitionContacts.id, contactId),
          eq(competitionContacts.competitionId, competitionId),
        ),
      )
      .returning({ id: competitionContacts.id });
    if (removed.length === 0) throw contactNotFoundError();

    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: competition.institutionId,
      eventType: COMPETITION_HOSTED_CONTACT_REMOVED_EVENT,
      metadata: { competitionId, contactId },
    });
  });
};
