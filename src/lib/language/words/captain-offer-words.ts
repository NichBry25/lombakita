import {
  CAPTAIN_OFFER_REFUSAL_MESSAGES,
  type CaptainOfferRefusalCode,
} from "@/lib/teams/captain-offer-copy";
import type { WordsByLanguage } from "../words";

export const CAPTAIN_OFFER_WORDS: WordsByLanguage<Record<CaptainOfferRefusalCode, string>> = {
  id: CAPTAIN_OFFER_REFUSAL_MESSAGES,
  en: {
    captain_offer_not_found: "The offer was not found.",
    captain_offer_not_open: "This offer is no longer valid.",
    captain_offer_registration_closed: "Registration has closed. The captain stays the same.",
    captain_offer_lapsed:
      "You are no longer an active member of this team, so this offer is not valid.",
    captain_offer_superseded: "The captain of this team has changed, so this offer is not valid.",
    captain_offer_target_invalid: "Choose an active team member other than yourself.",
    captain_offer_team_closed: "This team cannot change its captain.",
    team_captain_offer_payment_open:
      "The captain role cannot be handed over until the team's payment is finished.",
    team_captain_offer_open:
      "This team still has an open captain offer. Take that offer back first.",
  },
};
