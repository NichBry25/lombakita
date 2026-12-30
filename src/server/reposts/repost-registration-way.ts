// How each cabang of a read post is registered for: the ways the answer names, the link they give
// and the text on what to do.

import { toDialDigits } from "@/lib/competitions/organizer-contact";
import { MAX_REGISTRATION_INSTRUCTIONS_LENGTH } from "@/lib/reposts/repost-limits";
import { cutAtSentenceEnd } from "@/server/instagram-worker/instagram-cabang-description";
import { organiserHandleOf } from "@/server/instagram-worker/instagram-promo-accounts";
import { acceptedLinkOf, isBody } from "@/server/reposts/repost-body-readers";
import type { CheckedRepostReading, ReadingCheck } from "@/server/reposts/repost-reading-checks";
import {
  objectsOf,
  proposedCabangOf,
  textOf,
  type CalendarMonth,
  type JsonObject,
} from "@/server/reposts/repost-reading-proposal";
import { cutToWholeCharacters } from "@/server/reposts/repost-reading-request";

const REGISTRATION_WAY_KINDS = [
  "printed_link",
  "qr_code",
  "this_post",
  "organiser_post",
  "organiser_profile",
  "whatsapp",
  "guidebook",
  "email",
  "other",
  "not_stated",
] as const;

export type RegistrationWayKind = (typeof REGISTRATION_WAY_KINDS)[number];

// number is the printed number of a whatsapp way, and empty for every other way.
export type RegistrationWay = { kind: RegistrationWayKind; number: string };

const isWayKind = (word: string): word is RegistrationWayKind =>
  (REGISTRATION_WAY_KINDS as readonly string[]).includes(word);

const wayOf = (part: string): RegistrationWay | null => {
  const [word = "", ...rest] = part.trim().split(/\s+/);
  const kind = word.toLowerCase();
  if (!isWayKind(kind)) return null;
  return { kind, number: kind === "whatsapp" ? rest.join(" ") : "" };
};

const rankOf = ({ kind }: RegistrationWay): number => REGISTRATION_WAY_KINDS.indexOf(kind);

const waysAsWritten = (text: unknown): RegistrationWay[] =>
  textOf(text)
    .split(";")
    .map(wayOf)
    .filter((way) => way !== null);

/**
 * The ways a registration_ways text names, in the order of REGISTRATION_WAY_KINDS and without a
 * word that is no way. Two ways of one kind keep the order of the text.
 */
export const readRegistrationWays = (text: unknown): RegistrationWay[] =>
  waysAsWritten(text).sort((left, right) => rankOf(left) - rankOf(right));

// True when the order of the ways puts another one first than the text does.
const isAnotherWayPutFirst = (text: unknown): boolean => {
  const [writtenFirst] = waysAsWritten(text);
  const [rankedFirst] = readRegistrationWays(text);
  return writtenFirst?.kind !== rankedFirst?.kind;
};

export type RegistrationLinkSources = {
  printedLink: string | null;
  sourcePostUrl: string | null;
  organiserHandle: string | null;
};

const whatsappChatOf = (number: string): string | null => {
  const digits = toDialDigits(number);
  return digits === null ? null : `https://wa.me/${digits}`;
};

const linkOfWay = (way: RegistrationWay, sources: RegistrationLinkSources): string | null => {
  if (way.kind === "this_post") return sources.sourcePostUrl;
  if (way.kind === "whatsapp") return whatsappChatOf(way.number);
  if (way.kind !== "organiser_post" && way.kind !== "organiser_profile") return null;
  const { organiserHandle } = sources;
  return organiserHandle === null ? null : `https://www.instagram.com/${organiserHandle}`;
};

// printed_number is a chat address built here from a printed number.
export type RegistrationLinkOrigin = "printed" | "printed_number" | "other_way";

type FoundLink = { link: string; origin: RegistrationLinkOrigin };

const foundLinkOf = (
  ways: readonly RegistrationWay[],
  sources: RegistrationLinkSources,
): FoundLink | null => {
  if (sources.printedLink !== null) return { link: sources.printedLink, origin: "printed" };
  for (const way of ways) {
    const link = linkOfWay(way, sources);
    const accepted = link === null ? null : acceptedLinkOf(link);
    if (accepted === null) continue;
    return { link: accepted, origin: way.kind === "whatsapp" ? "printed_number" : "other_way" };
  }
  return null;
};

/** The printed link when there is one, else the link of the first way that has one. */
export const registrationLinkOf = (
  ways: readonly RegistrationWay[],
  sources: RegistrationLinkSources,
): string | null => foundLinkOf(ways, sources)?.link ?? null;

// True when a way names a QR code and no link is printed. A printed link is all that stands above a
// code among the ways that give a link.
const isQrCodeFirst = (
  ways: readonly RegistrationWay[],
  { printedLink }: RegistrationLinkSources,
): boolean => printedLink === null && ways.some((way) => way.kind === "qr_code");

/** The answer's text on how to register, cut to its limit. Null when there is none. */
export const cutInstructionsOf = (value: unknown): string | null => {
  const cut = cutAtSentenceEnd(textOf(value), MAX_REGISTRATION_INSTRUCTIONS_LENGTH);
  const text = cutToWholeCharacters(cut, MAX_REGISTRATION_INSTRUCTIONS_LENGTH);
  return text === "" ? null : text;
};

const isAboutCabang = (check: ReadingCheck, index: number): boolean =>
  check.cabangIndex === null || check.cabangIndex === index;

const isLinkDisputed = (checks: ReadingCheck[], index: number): boolean =>
  checks.some(
    (check) =>
      check.field === "registration_link" &&
      check.reason === "sources_differ" &&
      isAboutCabang(check, index),
  );

/**
 * The checks without a qr_only check on a link once every cabang it speaks of is filled, which only
 * a printed link or a code does: the link of another way leaves the line, so that a person sees the
 * code. isFilledCabang follows the order of the cabang.
 */
export const withoutSettledQrChecks = (
  checks: ReadingCheck[],
  isFilledCabang: readonly boolean[],
): ReadingCheck[] => {
  const isSettledQrCheck = (check: ReadingCheck): boolean => {
    if (check.field !== "registration_link" || check.reason !== "qr_only") return false;
    const concerned = isFilledCabang.filter((_, index) => isAboutCabang(check, index));
    return concerned.length > 0 && concerned.every(Boolean);
  };
  return checks.filter((check) => !isSettledQrCheck(check));
};

// Where the link of one cabang comes from.
export type CabangLinkSource = {
  // Null when the cabang has no link.
  origin: RegistrationLinkOrigin | null;
  // True when a link read from a code takes the place of what the cabang holds.
  isQrCodeFirst: boolean;
  // True when the sources differ on the link, the cabang holds none and a way names a code, which is
  // then not read.
  isQrCodeSkipped: boolean;
};

export type RegisteredRepostReading = {
  reading: CheckedRepostReading;
  // The cabang of the answer each cabang of the reading's proposal was read from, in its order.
  answerCabangOfCabang: JsonObject[];
  // In the same order. The ways of each cabang.
  waysOfCabang: RegistrationWay[][];
  // In the same order.
  linkSourceOfCabang: CabangLinkSource[];
  // In the same order. True when the first way of the cabang is not the one the answer put first.
  isAnotherWayFirstOfCabang: boolean[];
  // True when a cabang is registered for on the read post and the request gave no address of it.
  sourcePostNeeded: boolean;
};

/**
 * The checked reading with the text on how to register on each cabang, and a link on each cabang
 * whose ways give one and whose sources do not differ on it. A qr_only check on a link goes once
 * every cabang it speaks of holds a printed one. The answer must be the one the reading was built
 * from, and neither is changed.
 */
export const withRegistrationWays = (
  reading: CheckedRepostReading,
  answer: unknown,
  { sourcePostUrl, yearReference }: { sourcePostUrl: string | null; yearReference: CalendarMonth },
): RegisteredRepostReading => {
  const categories = reading.proposal.categories ?? [];
  const answerCabang = objectsOf(isBody(answer) ? answer.cabang : undefined);
  const proposed = proposedCabangOf(answerCabang, yearReference);
  const organiserHandle = organiserHandleOf(answer);
  const waysOfCabang = proposed.map((entry) =>
    readRegistrationWays(entry.answerCabang.registration_ways),
  );
  const isAnotherWayFirstOfCabang = proposed.map((entry) =>
    isAnotherWayPutFirst(entry.answerCabang.registration_ways),
  );

  const registeredWithSource = categories.map((category, index) => {
    const registrationInstructions = cutInstructionsOf(
      proposed[index]?.answerCabang.registration_instructions,
    );
    const printedLink = category.registrationUrl ?? null;
    const ways = waysOfCabang[index] ?? [];
    const sources = { printedLink, sourcePostUrl, organiserHandle };
    if (isLinkDisputed(reading.checks, index)) {
      const origin = printedLink === null ? null : ("printed" as const);
      const cabang = { ...category, registrationInstructions };
      const isQrCodeSkipped = isQrCodeFirst(ways, sources);
      return { cabang, linkSource: { origin, isQrCodeFirst: false, isQrCodeSkipped } };
    }
    const found = foundLinkOf(ways, sources);
    const cabang = { ...category, registrationInstructions, registrationUrl: found?.link ?? null };
    const linkSource = {
      origin: found?.origin ?? null,
      isQrCodeFirst: isQrCodeFirst(ways, sources),
      isQrCodeSkipped: false,
    };
    return { cabang, linkSource };
  });
  const registered = registeredWithSource.map((entry) => entry.cabang);
  const linkSourceOfCabang = registeredWithSource.map((entry) => entry.linkSource);

  const sourcePostNeeded =
    sourcePostUrl === null &&
    registered.some(
      (cabang, index) =>
        !cabang.registrationUrl &&
        !isLinkDisputed(reading.checks, index) &&
        (waysOfCabang[index] ?? []).some((way) => way.kind === "this_post"),
    );

  const holdsPrintedLink = linkSourceOfCabang.map(({ origin }) => origin === "printed");
  const checks = withoutSettledQrChecks(reading.checks, holdsPrintedLink);
  const proposal =
    registered.length > 0 ? { ...reading.proposal, categories: registered } : reading.proposal;
  return {
    reading: { ...reading, proposal, checks },
    answerCabangOfCabang: proposed.map((entry) => entry.answerCabang),
    waysOfCabang,
    linkSourceOfCabang,
    isAnotherWayFirstOfCabang,
    sourcePostNeeded,
  };
};
