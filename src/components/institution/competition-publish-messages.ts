import { changedPartNameOf } from "@/components/institution/competition-colleague-change";
import { competitionFieldLabelIn } from "@/lib/competitions/fields";
import type { CompetitionPublishBlockerCode } from "@/server/competitions/competition-publish-readiness";
import { competitionGuidelineTextIn } from "@/lib/competitions/competition-guidelines";
import { asSentence } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";
import { PUBLISH_WORDS, type ChangedPartsPlace } from "@/lib/language/words/publish-words";
import { separatorBefore } from "@/lib/text/indonesian-list";
import type { CompetitionPart } from "@/server/db/schema";
import type { HostCheckReadout } from "@/server/host-trust/host-check-service";

// Everything the publish control says, in one place, because two shells say it.
//
// The detail shell and the edit shell are separate components that share one server answer
// (`resolveCompetitionPublishReadiness`) and one endpoint. The refusals arrive as CODES, and the
// server's own messages are written for a log and for an operator, not for the recruiter who
// pressed the button. So the translation happens here, and the server's message never reaches a
// toast on this path. Two copies of this map would be two chances to translate one code
// two ways, which is the shape the shared-module rule exists to prevent.
//
// The code type is imported TYPE-ONLY: `@/server/competitions/competition-publish-readiness` is a
// server module and imports the Drizzle schema at its top, and this file is bundled into the
// browser. `import type` erases, so the union arrives without the module.

/** Where a reason's link goes. Resolved to an href by `resolvePublishReasonHref`. */
export type PublishReasonLinkKind = "verification" | "edit";

export type PublishBlockerReason = {
  code: CompetitionPublishBlockerCode;
  text: string;
  link: { kind: PublishReasonLinkKind; label: string } | null;
};

const reasonsIn = (
  language: AppLanguage,
): Record<CompetitionPublishBlockerCode, PublishBlockerReason> => {
  const { reasons, reasonLinks } = wordsIn(PUBLISH_WORDS, language);
  return {
    forbidden: { code: "forbidden", text: reasons.forbidden, link: null },
    // No link: no surface this app renders can turn a published competition back into a draft, so
    // the sentence names the state rather than pointing at a next step that does not exist.
    competition_invalid_transition: {
      code: "competition_invalid_transition",
      text: reasons.competition_invalid_transition,
      link: null,
    },
    institution_suspended: {
      code: "institution_suspended",
      text: reasons.institution_suspended,
      link: null,
    },
    competition_publish_validation_failed: {
      code: "competition_publish_validation_failed",
      text: reasons.competition_publish_validation_failed,
      link: null,
    },
    competition_organizer_contact_missing: {
      code: "competition_organizer_contact_missing",
      text: reasons.competition_organizer_contact_missing,
      link: { kind: "edit", label: reasonLinks.contacts },
    },
    competition_audience_missing: {
      code: "competition_audience_missing",
      text: reasons.competition_audience_missing,
      link: { kind: "edit", label: reasonLinks.audience },
    },
    competition_institution_not_verified: {
      code: "competition_institution_not_verified",
      text: reasons.competition_institution_not_verified,
      link: { kind: "verification", label: reasonLinks.verification },
    },
    competition_institution_name_check_pending: {
      code: "competition_institution_name_check_pending",
      text: reasons.competition_institution_name_check_pending,
      link: null,
    },
    fee_rule_not_in_force: {
      code: "fee_rule_not_in_force",
      text: reasons.fee_rule_not_in_force,
      link: null,
    },
  };
};

export const getPublishBlockerReason = (
  code: CompetitionPublishBlockerCode,
  language: AppLanguage,
): PublishBlockerReason => reasonsIn(language)[code];

export const resolvePublishReasonHref = (
  kind: PublishReasonLinkKind,
  context: { institutionSlug: string; competitionSlug: string },
): string => {
  const institution = `/institution/${encodeURIComponent(context.institutionSlug)}`;
  switch (kind) {
    case "verification":
      return `${institution}/verification`;
    case "edit":
      return `${institution}/competitions/${encodeURIComponent(context.competitionSlug)}/edit`;
  }
};

/** Shown when the server refused for a reason this module does not recognise, or named no code. */
export const PUBLISH_REFUSAL_FALLBACK_TEXT = PUBLISH_WORDS.id.refusalFallback;

/** The toast after a press that opened a host check instead of publishing. */
export const HOST_CHECK_SENT_TOAST_TEXT = PUBLISH_WORDS.id.hostCheckSent;

/** The toast after a paid draft's press opened a host check that holds no fee consent. */
export const HOST_CHECK_SENT_WITHOUT_CONSENT_TEXT = PUBLISH_WORDS.id.hostCheckSentWithoutConsent;

/** Whether the 202 answer of a publish press says the fee consent was stored with the check. */
export const readConsentCarried = async (response: Response): Promise<boolean> => {
  const body: unknown = await response.json().catch(() => null);
  if (typeof body !== "object" || body === null) return false;
  return (body as { consentCarried?: unknown }).consentCarried === true;
};

/** The toast after the host withdrew a pending host check. */
export const HOST_CHECK_WITHDRAWN_TOAST_TEXT = "Permintaan ditarik. Draf bisa diubah lagi.";

// Every guideline text ends with its own full stop, and a staff note may not. A code the list does
// not hold stands as it is.
const turnedDownSentence = (guidelineItem: string, note: string, language: AppLanguage): string => {
  const guidelineText = competitionGuidelineTextIn(guidelineItem, language) ?? guidelineItem;
  return wordsIn(PUBLISH_WORDS, language).turnedDownNote(guidelineText, asSentence(note));
};

export type PublishControl = {
  label: string;
  pressable: boolean;
  note: string | null;
  tone: "info" | "warning";
  // True while the caller's own check on this draft waits for staff, so the request can be withdrawn.
  withdrawable: boolean;
};

/** What the publish button says, whether it can be pressed, and the sentence beside it. */
export const describePublishControl = (
  hostCheck: HostCheckReadout | undefined,
  language: AppLanguage,
): PublishControl => {
  const words = wordsIn(PUBLISH_WORDS, language);
  const publishNow: PublishControl = {
    label: words.publishButton,
    pressable: true,
    note: null,
    tone: "info",
    withdrawable: false,
  };
  if (hostCheck === undefined) return publishNow;
  switch (hostCheck.state) {
    case "not_needed":
      return publishNow;
    case "needed":
      return {
        label: words.sendForCheckButton,
        pressable: true,
        // An account whose trust staff removed has published before, so its sentence names no
        // first competition.
        note: hostCheck.trustRemoved ? words.neededTrustRemovedNote : words.neededFirstNote,
        tone: "info",
        withdrawable: false,
      };
    case "pending":
      return {
        label: words.beingCheckedButton,
        pressable: false,
        note: words.pendingNote,
        tone: "info",
        withdrawable: true,
      };
    case "pending_other_draft":
      return {
        label: words.sendForCheckButton,
        pressable: false,
        // The title of the other draft comes only from the server, which gives it only while the
        // caller still runs that draft's institution.
        note: words.otherDraftPending(hostCheck.competitionTitle),
        tone: "info",
        withdrawable: false,
      };
    case "turned_down":
      return {
        label: words.sendForCheckButton,
        pressable: true,
        note: turnedDownSentence(hostCheck.guidelineItem ?? "", hostCheck.note ?? "", language),
        tone: "warning",
        withdrawable: false,
      };
  }
};

// Two codes have a TOAST that differs from their REASON, because in both the reason describes a
// state and the toast describes what the server just told this particular attempt:
// `competition_publish_validation_failed` names the failing fields, and
// `competition_invalid_transition` says the status changed underneath the caller. Every other code
// refuses for a reason that does not change between the control and the attempt.
const CABANG_FIELD_PATTERN = /^categories\.(\d+)\.(.+)$/;

type CabangFieldKey = keyof (typeof COMPETITION_FIELD_WORDS)["id"]["branch"];

const isCabangFieldKey = (key: string): key is CabangFieldKey =>
  Object.prototype.hasOwnProperty.call(COMPETITION_FIELD_WORDS.id.branch, key);

// A cabang field is named by its cabang and its label, so a refusal on Cabang 2 is not read as one
// on the first. A competition with one cabang has nothing to tell apart, so the label stands alone.
const labelOfFailedField = (
  field: string,
  cabangCount: number | undefined,
  language: AppLanguage,
): string => {
  const match = CABANG_FIELD_PATTERN.exec(field);
  const key = match?.[2];
  if (match === null || key === undefined || !isCabangFieldKey(key)) {
    return competitionFieldLabelIn(field, language);
  }
  const words = wordsIn(COMPETITION_FIELD_WORDS, language);
  if (cabangCount === 1) return words.branch[key];
  return words.ofBranch(Number(match[1]) + 1, words.branch[key]);
};

// The parts a refused publish names, joined as one list, or null when it names none. A competition
// with one cabang calls that part by the name its editor gives it.
const changedPartNamesOf = (
  parts: readonly CompetitionPart[],
  cabangCount: number | undefined,
  language: AppLanguage,
): string | null => {
  if (parts.length === 0) return null;
  const { partLabels } = wordsIn(COMPETITION_EDITOR_WORDS, language);
  const { only } = wordsIn(BRANCH_EDITOR_WORDS, language);
  const cabangLabel = cabangCount === 1 ? only.partLabel : partLabels.cabang;
  const reportedLabels: Partial<Record<CompetitionPart, string>> = {
    cabang: cabangLabel,
    prizes: partLabels.prizes,
  };
  const namedParts = parts.map((part, index) => {
    const separator = separatorBefore(index, parts.length, language);
    const name = changedPartNameOf(part, reportedLabels[part] ?? "", language);
    return `${separator}${name}`;
  });
  return namedParts.join("");
};

// Whether the last step shows a part itself or only links to it.
const PART_PLACE_ON_LAST_STEP: Record<CompetitionPart, "shown" | "linked"> = {
  main_fields: "shown",
  cabang: "shown",
  contacts: "shown",
  prizes: "linked",
  stages: "linked",
  required_documents: "linked",
  eligibility: "linked",
  payment_window: "linked",
};

// No part named reads as a change on the page itself.
const placeOfChangedParts = (parts: readonly CompetitionPart[]): ChangedPartsPlace => {
  const places = new Set(parts.map((part) => PART_PLACE_ON_LAST_STEP[part]));
  if (!places.has("linked")) return "this_page";
  return places.has("shown") ? "both" : "linked_parts";
};

export const resolvePublishRefusalToastText = (
  code: string | null | undefined,
  failures: ReadonlyArray<{ field: string }> | undefined,
  pendingCompetitionTitle: string | undefined,
  cabangCount: number | undefined,
  language: AppLanguage,
  changedParts?: readonly CompetitionPart[],
): string => {
  const words = wordsIn(PUBLISH_WORDS, language);
  if (code === "competition_publish_validation_failed") {
    const labels = [
      ...new Set(
        (failures ?? []).map((failure) => labelOfFailedField(failure.field, cabangCount, language)),
      ),
    ];
    // No field list to name — the envelope carried no `details.failures`. The sentence drops the
    // clause rather than trailing a colon with nothing after it.
    return labels.length > 0
      ? `${words.validationFailed}: ${labels.join(", ")}.`
      : `${words.validationFailed}.`;
  }

  if (code === "competition_not_found") return words.competitionNotFound;
  if (code === "competition_invalid_transition") return words.statusChanged;
  if (code === "competition_changed_during_edit") return words.feeTermsChanged;
  if (code === "competition_changed_since_seen") {
    const parts = changedParts ?? [];
    const partNames = changedPartNamesOf(parts, cabangCount, language);
    return words.changedSinceSeen(partNames, placeOfChangedParts(parts));
  }
  if (code === "host_check_pending_other_draft") {
    return words.otherDraftPending(pendingCompetitionTitle);
  }
  if (code === "host_check_contact_missing") return words.contactMissing;

  const reasons = reasonsIn(language);
  if (typeof code === "string" && Object.prototype.hasOwnProperty.call(reasons, code)) {
    return reasons[code as CompetitionPublishBlockerCode].text;
  }

  return words.refusalFallback;
};
