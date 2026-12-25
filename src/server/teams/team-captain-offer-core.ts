import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { INBOX_WORDS } from "@/lib/language/words/inbox-words";
import type { TeamCaptainOfferStatus } from "@/server/db/schema";
import {
  CAPTAIN_OFFER_REFUSAL_MESSAGES,
  type CaptainOfferRefusalCode,
} from "@/lib/teams/captain-offer-copy";
import { teamNamePhrase } from "@/lib/teams/team-name-phrase";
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
}): CaptainOfferNotice => ({
  inboxTitle: "Tawaran kapten",
  emailSubject: `Tawaran menjadi kapten ${teamNamePhrase(input.teamName)}`,
  body: `${input.captainName} menawarkan peran kapten ${teamNamePhrase(input.teamName)} di ${input.competitionTitle}. Buka Kotak masuk untuk menerima atau menolak.`,
});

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
}): CaptainOfferNotice => {
  if (input.answer === "accepted") {
    return {
      inboxTitle: "Tawaran diterima",
      emailSubject: `${input.memberName} menerima peran kapten ${teamNamePhrase(input.teamName)}`,
      body: `${input.memberName} sekarang kapten ${teamNamePhrase(input.teamName)}.`,
    };
  }
  if (input.answer === "declined") {
    return {
      inboxTitle: "Tawaran ditolak",
      emailSubject: `${input.memberName} menolak peran kapten ${teamNamePhrase(input.teamName)}`,
      body: `${input.memberName} menolak tawaran menjadi kapten ${teamNamePhrase(input.teamName)}. Anda tetap kapten.`,
    };
  }
  return {
    inboxTitle: "Tawaran kapten tidak berlaku",
    emailSubject: `Tawaran kapten ${teamNamePhrase(input.teamName)} tidak berlaku`,
    body: `Tawaran kapten untuk ${input.memberName} tidak berlaku lagi karena ${input.memberName} tidak lagi menjadi anggota aktif tim. Anda tetap kapten.`,
  };
};
