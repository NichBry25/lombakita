import type { ReactNode } from "react";
import { LocalDate } from "@/components/ui/local-date";
import { getInstitutionRoleLabel } from "@/lib/access/role-labels";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AUDIT_LOG_WORDS } from "@/lib/language/words/audit-log-words";
import { formatDisplayToken } from "@/lib/text/capitalize";
import type { ParticipantRemovalNames } from "@/server/institution-workspace/audit-log-query";

type AuditMetadata = Record<string, unknown>;

// An action with no name yet keeps its English reading, so a new event is never hidden.
export const auditEventName = (action: string, language: AppLanguage): string => {
  const names: Partial<Record<string, string>> = wordsIn(AUDIT_LOG_WORDS, language).eventNames;
  return names[action] ?? formatDisplayToken(action);
};

const asMetadata = (value: unknown): AuditMetadata => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return value as AuditMetadata;
};

const textField = (metadata: AuditMetadata, key: string): string | null => {
  const value = metadata[key];
  if (typeof value !== "string" || value.trim() === "") return null;
  return value;
};

const numberField = (metadata: AuditMetadata, key: string): number | null => {
  const value = metadata[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const roleChangeSummary = (metadata: AuditMetadata, language: AppLanguage): string | null => {
  const from = textField(metadata, "from");
  const to = textField(metadata, "to");
  if (!from || !to) return null;
  const fromRoleName = getInstitutionRoleLabel(from, language);
  const toRoleName = getInstitutionRoleLabel(to, language);
  return wordsIn(AUDIT_LOG_WORDS, language).roleChange(fromRoleName, toRoleName);
};

const removedMemberSummary = (metadata: AuditMetadata, language: AppLanguage): string | null => {
  const removedRole = textField(metadata, "removedRole");
  if (!removedRole) return null;
  const roleName = getInstitutionRoleLabel(removedRole, language);
  return wordsIn(AUDIT_LOG_WORDS, language).removedRole(roleName);
};

const publishedResultSummary = (metadata: AuditMetadata, language: AppLanguage): string | null => {
  const resultLabel = textField(metadata, "resultLabel");
  if (!resultLabel) return null;
  return wordsIn(AUDIT_LOG_WORDS, language).publishedResult(resultLabel);
};

// A review that saved only its notes stores no new status, and the notes themselves are not stored.
const reviewStatusSummary = (metadata: AuditMetadata, language: AppLanguage): string => {
  const words = wordsIn(AUDIT_LOG_WORDS, language);
  const newStatus = textField(metadata, "newStatus");
  if (!newStatus) return words.notesUpdated;
  const statusNames: Partial<Record<string, string>> = words.reviewStatuses;
  return words.newReviewStatus(statusNames[newStatus] ?? formatDisplayToken(newStatus));
};

const submissionFileSummary = (metadata: AuditMetadata, language: AppLanguage): string | null => {
  const fileName = textField(metadata, "fileName");
  const version = numberField(metadata, "version");
  if (!fileName || version === null) return null;
  const shownFileName = shownStoredText(fileName, language);
  return wordsIn(AUDIT_LOG_WORDS, language).fileVersion(shownFileName, version);
};

// `attempt` counts from zero, so the first submission reads as attempt 1.
const paymentProofSummary = (metadata: AuditMetadata, language: AppLanguage): string | null => {
  const attempt = numberField(metadata, "attempt");
  if (attempt === null) return null;
  return wordsIn(AUDIT_LOG_WORDS, language).proofAttempt(attempt + 1);
};

const documentReviewSummary = (metadata: AuditMetadata, language: AppLanguage): string | null => {
  const verdict = textField(metadata, "verdict");
  if (!verdict) return null;
  const verdictNames: Partial<Record<string, string>> = wordsIn(
    AUDIT_LOG_WORDS,
    language,
  ).documentVerdicts;
  return verdictNames[verdict] ?? null;
};

const extendedDeadlineSummary = (metadata: AuditMetadata, language: AppLanguage): ReactNode => {
  const dueAt = textField(metadata, "dueAt");
  if (!dueAt || Number.isNaN(new Date(dueAt).getTime())) return null;
  return (
    <>
      {wordsIn(AUDIT_LOG_WORDS, language).newDeadlineLead}
      <LocalDate value={dueAt} format="shortDateTime" />
    </>
  );
};

const removedParticipantSummary = (
  removal: ParticipantRemovalNames | null,
  language: AppLanguage,
): string | null => {
  if (removal === null) return null;
  const shownNames = removal.removedNames.map((name) => shownStoredText(name, language));
  const participantNames = shownNames.join(", ");
  return wordsIn(AUDIT_LOG_WORDS, language).removedFrom(participantNames, removal.competitionTitle);
};

// One short line built from the fields the event carries. Free text such as a rejection note is
// never part of it, and an event with nothing useful to say returns null. A removal names its
// participants from the removal records, because its own metadata holds only the group id.
export const auditEventSummary = (
  action: string,
  rawMetadata: unknown,
  participantRemoval: ParticipantRemovalNames | null,
  language: AppLanguage,
): ReactNode => {
  const metadata = asMetadata(rawMetadata);
  switch (action) {
    case "participant.removed":
    case "participant.removal_undone":
      return removedParticipantSummary(participantRemoval, language);
    case "member.role_changed":
      return roleChangeSummary(metadata, language);
    case "member.removed":
      return removedMemberSummary(metadata, language);
    case "result_published":
      return publishedResultSummary(metadata, language);
    case "review_status_changed":
      return reviewStatusSummary(metadata, language);
    case "submission.file_accessed":
      return submissionFileSummary(metadata, language);
    case "payment_proof.file_accessed":
      return paymentProofSummary(metadata, language);
    case "document_request.created":
      return textField(metadata, "title");
    case "document_request.reviewed":
      return documentReviewSummary(metadata, language);
    case "document_request.deadline_extended":
      return extendedDeadlineSummary(metadata, language);
    case "repost.claimed":
      return wordsIn(AUDIT_LOG_WORDS, language).repostClaimed;
    case "host_check.withdrawn":
      return wordsIn(AUDIT_LOG_WORDS, language).checkRequestWithdrawn;
    default:
      return null;
  }
};

const stringifyStoredValue = (value: unknown): string => {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? "";
};

// Every stored key and value as it is, uncut and untranslated.
export const auditEventDataEntries = (
  rawMetadata: unknown,
): Array<{ key: string; value: string }> =>
  Object.entries(asMetadata(rawMetadata)).map(([key, value]) => ({
    key,
    value: stringifyStoredValue(value),
  }));
