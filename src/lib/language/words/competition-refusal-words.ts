import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import {
  INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  REGISTRATION_FEE_CHANGED_MESSAGE,
} from "@/lib/errors/error-copy";
import type { WordsByLanguage } from "../words";
import { SHARED_REFUSAL_WORDS } from "./shared-refusal-words";

// The refusals that more than one candidate surface shows, keyed by the code where there is one.
type CompetitionRefusalWords = {
  competition_frozen: string;
  competition_registration_paused: string;
  institution_suspended: string;
  registration_fee_changed: string;
  rate_limited: string;
  session_user_mismatch: string;
  somethingWentWrong: string;
  networkWentWrong: string;
  requestNotSent: string;
};

export const COMPETITION_REFUSAL_WORDS: WordsByLanguage<CompetitionRefusalWords> = {
  id: {
    competition_frozen: COMPETITION_FREEZE_REFUSAL_COPY.competition_frozen,
    competition_registration_paused:
      COMPETITION_FREEZE_REFUSAL_COPY.competition_registration_paused,
    institution_suspended: INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
    registration_fee_changed: REGISTRATION_FEE_CHANGED_MESSAGE,
    rate_limited: SHARED_REFUSAL_WORDS.id.refusals.rate_limited,
    session_user_mismatch: SHARED_REFUSAL_WORDS.id.refusals.session_user_mismatch,
    somethingWentWrong: "Terjadi kesalahan. Coba lagi.",
    networkWentWrong: "Terjadi kesalahan jaringan. Coba lagi.",
    requestNotSent: SHARED_REFUSAL_WORDS.id.requestNotSent,
  },
  en: {
    competition_frozen: "This competition is under review. Try again after the review is finished.",
    competition_registration_paused: "Registration has not reopened yet. Try again later.",
    institution_suspended:
      "The organizer of this competition is deactivated at the moment, so it cannot take new registrations yet.",
    registration_fee_changed:
      "The registration fee has changed. Reload the page to see the current fee.",
    rate_limited: SHARED_REFUSAL_WORDS.en.refusals.rate_limited,
    session_user_mismatch: SHARED_REFUSAL_WORDS.en.refusals.session_user_mismatch,
    somethingWentWrong: "Something went wrong. Try again.",
    networkWentWrong: "Something went wrong with the network. Try again.",
    requestNotSent: SHARED_REFUSAL_WORDS.en.requestNotSent,
  },
};
