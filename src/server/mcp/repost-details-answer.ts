import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/mcp/repost-details-answer");

import { isRegistrationOpenIn } from "@/app/competitions/[institutionSlug]/[slug]/repost-shared-values";
import { absoluteSiteUrl } from "@/config/site-url";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { toListingText } from "@/server/mcp/competition-answers";
import type {
  PublicRepostDetail,
  RepostCabangView,
  RepostContactView,
} from "@/server/reposts/repost-public-read";

// What the tool for a connected account says of a repost. Descriptions, words on how to register and
// registration links go as stored, with the contacts in them, and the contact list only when it is
// asked for and may be given. Never a guidebook, an organizer site, an original post, a source
// account or a poster: the answer is built field by field.

export const REGISTRATION_NOTES = {
  closed: "Registration has closed.",
  noLink: "The page of this repost holds no registration link.",
} as const;

// Why a contact list that was asked for is missing.
export const CONTACTS_NOTES = {
  limit_reached:
    "This account has received 50 contact lists in 24 hours, which is the limit. The page at url " +
    "shows the contacts.",
  unavailable: "The contact list cannot be given right now. The page at url shows the contacts.",
} as const;

export type ContactsOutcome = "given" | "not_asked" | keyof typeof CONTACTS_NOTES;

type RegistrationWay = Pick<RepostCabangView, "registrationUrl" | "registrationInstructions">;

const openRegistrationWayOf = ({ registrationUrl, registrationInstructions }: RegistrationWay) => {
  const holdsNoWay = registrationUrl === null && registrationInstructions === null;
  return {
    registrationUrl: toListingText(registrationUrl),
    registrationInstructions: toListingText(registrationInstructions),
    registrationNote: holdsNoWay ? REGISTRATION_NOTES.noLink : null,
  };
};

const CLOSED_REGISTRATION_WAY = {
  registrationUrl: null,
  registrationInstructions: null,
  registrationNote: REGISTRATION_NOTES.closed,
};

type LombaClose = { isLombaClosed: boolean; now: Date };

const toCabangAnswer = (cabang: RepostCabangView, { isLombaClosed, now }: LombaClose) => {
  const isOpen = !isLombaClosed && cabang.cancelledAt === null && isRegistrationOpenIn(cabang, now);
  return {
    title: toListingText(cabang.title),
    description: toListingText(cabang.description),
    registrationEndAt: cabang.registrationEndAt,
    registrationEndHasTime: cabang.registrationEndHasTime,
    registrationState: isOpen ? "open" : "closed",
    ...(isOpen ? openRegistrationWayOf(cabang) : CLOSED_REGISTRATION_WAY),
  };
};

// An empty phone or role is none, as on the page.
const toContactAnswer = ({ name, phone, roleLabel }: RepostContactView) => ({
  name: toListingText(name),
  phone: toListingText(phone || null),
  roleLabel: toListingText(roleLabel || null),
});

const toContactsPart = (contacts: RepostContactView[], outcome: ContactsOutcome) => {
  if (outcome === "given") return { contacts: contacts.map(toContactAnswer) };
  if (outcome === "not_asked") return { contacts: null };
  return { contacts: null, contactsNote: CONTACTS_NOTES[outcome] };
};

type AnswerAsk = { contactsOutcome: ContactsOutcome; now: Date };

export const toRepostDetailsAnswer = (
  competition: PublicCompetitionDetail,
  repost: PublicRepostDetail,
  { contactsOutcome, now }: AnswerAsk,
) => {
  const closeAt = competition.registrationEndAt;
  const isLombaClosed = closeAt !== null && closeAt.getTime() < now.getTime();
  // The repost page shows a description of the repost as a whole only when it has one cabang.
  const onlyCabang = repost.categories.length === 1 ? repost.categories[0] : undefined;
  const institutionSlug = competition.organizer.slug;

  return {
    url: absoluteSiteUrl(`/competitions/${institutionSlug}/${competition.slug}`),
    institutionSlug,
    slug: competition.slug,
    title: toListingText(competition.title),
    description: toListingText(onlyCabang?.description ?? null),
    cabang: repost.categories.map((cabang) => toCabangAnswer(cabang, { isLombaClosed, now })),
    ...toContactsPart(repost.contacts, contactsOutcome),
  };
};
