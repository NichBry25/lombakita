// @vitest-environment node
// A page words these refusals itself, so its sentence and the service's must stay the same.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CANDIDATE_PAYMENT_WORDS } from "@/lib/language/words/candidate-payment-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { REPOST_REFUSAL_WORDS } from "@/lib/language/words/repost-refusal-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { TEAM_CARD_WORDS } from "@/lib/language/words/team-card-words";
import { CATEGORY_NOT_FOUND_MESSAGE } from "@/server/competitions/hosted-cabang-fields";
import {
  REMOVED_BY_HOST_REGISTRATION_MESSAGE,
  REMOVED_INVITEE_MESSAGE,
  REMOVED_MEMBER_SUBMIT_MESSAGE,
} from "@/server/participants/participant-removal-core";
import { CLAIM_DOCUMENT_RULES } from "@/server/reposts/repost-claim-service";
import { REPOST_INSTITUTION_SUSPENDED_MESSAGE } from "@/server/reposts/repost-store";

// The sentence a service writes where it throws the code, read from its source.
const thrownSentenceOf = (file: string, code: string): string => {
  const source = readFileSync(join(process.cwd(), file), "utf8");
  const thrown = new RegExp(`Error\\(\\s*"${code}",\\s*(?:\\d+,\\s*)?"([^"]+)"`);
  const sentence = thrown.exec(source)?.[1];
  if (sentence === undefined) throw new Error(`${file} throws no sentence for ${code}`);
  return sentence;
};

describe("the Indonesian sentence of a refusal", () => {
  it.each([
    [
      "registration_removed_by_host",
      REGISTRATION_PAGE_WORDS.id.refusals.registration_removed_by_host,
      REMOVED_BY_HOST_REGISTRATION_MESSAGE,
    ],
    [
      "team_member_removed_by_host",
      TEAM_CARD_WORDS.id.refusals.team_member_removed_by_host,
      REMOVED_MEMBER_SUBMIT_MESSAGE,
    ],
    [
      "team_invitee_removed_by_host",
      TEAM_CARD_WORDS.id.refusals.team_invitee_removed_by_host,
      REMOVED_INVITEE_MESSAGE,
    ],
    [
      "competition_category_not_found",
      COMPETITION_SECTION_WORDS.id.prizes.saveRefusals.competition_category_not_found,
      CATEGORY_NOT_FOUND_MESSAGE,
    ],
    [
      "competition_topics_required",
      COMPETITION_SECTION_WORDS.id.topics.saveRefusals.competition_topics_required,
      thrownSentenceOf(
        "src/server/competitions/competition-topics-service.ts",
        "competition_topics_required",
      ),
    ],
    [
      "repost_institution_suspended",
      REPOST_REFUSAL_WORDS.id.refusals.repost_institution_suspended,
      REPOST_INSTITUTION_SUSPENDED_MESSAGE,
    ],
    [
      "password_not_set",
      PASSWORD_WORDS.id.refusals.password_not_set,
      thrownSentenceOf("src/server/auth/password-reset.ts", "password_not_set"),
    ],
    [
      "manual_proof_file_too_old",
      CANDIDATE_PAYMENT_WORDS.id.recordRefusals.manual_proof_file_too_old,
      thrownSentenceOf(
        "src/server/finance/manual-payment-proof-service.ts",
        "manual_proof_file_too_old",
      ),
    ],
  ])("is the one the service writes for %s", (_code, onThePage, fromTheService) => {
    expect(onThePage).toBe(fromTheService);
  });

  it("opens with the sentence of the service for verification_unavailable", () => {
    const fromTheService = thrownSentenceOf(
      "src/server/auth/credentials-auth.ts",
      "verification_unavailable",
    );

    expect(SIGN_IN_WORDS.id.verificationUnavailable).toBe(
      `${fromTheService} Coba lagi beberapa saat.`,
    );
  });

  it("names the document limit of the claim rules in English", () => {
    const sentence = REPOST_REFUSAL_WORDS.en.serverWorded.repost_claim_document_limit;

    expect(sentence).toBe(`Max. ${CLAIM_DOCUMENT_RULES.maxDocuments} documents per claim.`);
  });
});
