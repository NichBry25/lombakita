import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { INBOX_WORDS } from "@/lib/language/words/inbox-words";
import { TEAM_NOTICE_WORDS } from "@/lib/language/words/team-notice-words";
import type { TeamCaptainOfferStatus } from "@/server/db/schema";
import {
  CAPTAIN_OFFER_REFUSAL_MESSAGES,
  type CaptainOfferRefusalCode,
} from "@/lib/teams/captain-offer-copy";
import { TeamError } from "@/server/teams/team-core";

export type { CaptainOfferRefusalCode };

export const toCaptainOfferError = (code: CaptainOfferRefusalCode): TeamError =>
  new TeamError(code, CAPTAIN_OFFER_REFUSAL_MESSAGES[code]);

// A refusal that also wrote a status is returned, not thrown: a throw would roll the write back.
export type CaptainOfferRefusal = { ok: false; code: CaptainOfferRefusalCode };

export const refuseCaptainOffer = (code: CaptainOfferRefusalCode): CaptainOfferRefusal => ({
  ok: false,
  code,
});

export type CaptainOfferAcceptFacts = {
  offerStatus: TeamCaptainOfferStatus;
  registrationHasClosed: boolean;
  offeredMemberIsActive: boolean;
  makerIsStillCaptain: boolean;
  teamPaymentIsOpen: boolean;
};

export type CaptainOfferAcceptDecision =
  | { allowed: true }
  | {
      allowed: false;
      code: CaptainOfferRefusalCode;
      statusToWrite: Extract<TeamCaptainOfferStatus, "expired" | "lapsed" | "superseded"> | null;
    };

// The order is the order a member should read it in: an offer that is already over is over, then
// the close, then the member's own place, then the maker's, then the money.
export const decideCaptainOfferAccept = (
  facts: CaptainOfferAcceptFacts,
): CaptainOfferAcceptDecision => {
  if (facts.offerStatus !== "open") {
    return { allowed: false, code: "captain_offer_not_open", statusToWrite: null };
  }
  if (facts.registrationHasClosed) {
    return { allowed: false, code: "captain_offer_registration_closed", statusToWrite: "expired" };
  }
  if (!facts.offeredMemberIsActive) {
    return { allowed: false, code: "captain_offer_lapsed", statusToWrite: "lapsed" };
  }
  if (!facts.makerIsStillCaptain) {
    return { allowed: false, code: "captain_offer_superseded", statusToWrite: "superseded" };
  }
  if (facts.teamPaymentIsOpen) {
    return { allowed: false, code: "team_captain_offer_payment_open", statusToWrite: null };
  }
  return { allowed: true };
};

export type CaptainOfferNotice = {
  inboxTitle: string;
  emailSubject: string;
  body: string;
};

export const buildCaptainOfferReceivedNotice = (input: {
  captainName: string;
  teamName: string;
  competitionTitle: string;
  language: AppLanguage;
}): CaptainOfferNotice => {
  const words = wordsIn(TEAM_NOTICE_WORDS, input.language).captainOfferReceived;
  const offerSentence = buildCaptainOfferInboxBody(input, input.language);

  return {
    inboxTitle: words.title,
    emailSubject: words.emailSubject(input.teamName),
    body: `${offerSentence} ${words.answerInInbox}`,
  };
};

export const buildCaptainOfferInboxBody = (
  input: {
    captainName: string;
    teamName: string;
    competitionTitle: string;
  },
  language: AppLanguage,
): string => wordsIn(INBOX_WORDS, language).captainOfferBody(input);

export const buildCaptainOfferAnsweredNotice = (input: {
  answer: "accepted" | "declined" | "lapsed";
  memberName: string;
  teamName: string;
  language: AppLanguage;
}): CaptainOfferNotice => {
  const words = wordsIn(TEAM_NOTICE_WORDS, input.language);
  if (input.answer === "accepted") {
    const accepted = words.captainOfferAccepted;
    return {
      inboxTitle: accepted.title,
      emailSubject: accepted.emailSubject(input),
      body: accepted.body(input),
    };
  }
  if (input.answer === "declined") {
    const declined = words.captainOfferDeclined;
    return {
      inboxTitle: declined.title,
      emailSubject: declined.emailSubject(input),
      body: declined.body(input),
    };
  }
  const lapsed = words.captainOfferLapsed;
  return {
    inboxTitle: lapsed.title,
    emailSubject: lapsed.emailSubject(input.teamName),
    body: lapsed.body(input.memberName),
  };
};
