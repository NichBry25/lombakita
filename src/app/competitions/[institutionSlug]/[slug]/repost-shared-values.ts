// What the cabang of a repost have in common, which decides whether the page names it once or in
// each cabang, and the places they name between them. A plain module.

import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import type { AppLanguage } from "@/lib/language/app-languages";
import { isPhysicalLocation } from "@/server/competitions/edit-classification";
import { holdsSignUpPath } from "@/server/reposts/repost-category-fields";
import type { RepostCabangView } from "@/server/reposts/repost-public-read";
import { tidyText } from "@/server/reposts/repost-reading-proposal";

type SharedValue<Value> = { kind: "same"; value: Value | null } | { kind: "different" };

type CabangPlace = Pick<RepostCabangView, "location" | "locationCity">;

type SharedRegistrationWay = Pick<RepostCabangView, "registrationUrl" | "registrationInstructions">;

type RegistrationSharing =
  | ({ kind: "same" } & SharedRegistrationWay)
  | { kind: "none" }
  | { kind: "different" };

/**
 * How the cabang are registered for: one link and text for every cabang, no link and no text in any
 * of them, or ways that differ.
 */
export const sharedRegistrationWayOf = (
  cabang: readonly SharedRegistrationWay[],
): RegistrationSharing => {
  const [first] = cabang;
  if (!first || !cabang.some(holdsSignUpPath)) return { kind: "none" };
  const isSame = cabang.every(
    (entry) =>
      entry.registrationUrl === first.registrationUrl &&
      entry.registrationInstructions === first.registrationInstructions,
  );
  if (!isSame) return { kind: "different" };
  const { registrationUrl, registrationInstructions } = first;
  return { kind: "same", registrationUrl, registrationInstructions };
};

const sharedValueOf = <Value>(values: readonly (Value | null)[]): SharedValue<Value> => {
  const [first = null] = values;
  const isSame = values.every((value) => value === first);
  return isSame ? { kind: "same", value: first } : { kind: "different" };
};

export const sharedLocationOf = (cabang: readonly Pick<RepostCabangView, "location">[]) =>
  sharedValueOf(cabang.map((entry) => entry.location));

export const sharedCityOf = (cabang: readonly Pick<RepostCabangView, "locationCity">[]) =>
  sharedValueOf(cabang.map((entry) => entry.locationCity));

// A hybrid cabang keeps its label beside the city, because a city alone reads as offline.
const placeNameOf = ({ location, locationCity }: CabangPlace, language: AppLanguage): string => {
  const label = getCompetitionLocationLabel(location, language);
  if (!isPhysicalLocation(location) || !locationCity) return label;
  return location === "hybrid" ? `${locationCity} (${label})` : locationCity;
};

// Two names that differ only in capitals or spaces are one, kept as the first of them is written.
const statedOnceOf = (names: readonly string[]): string[] => {
  const firstSpellings = new Map<string, string>();
  for (const name of names.filter(Boolean)) {
    const comparableName = tidyText(name);
    if (!firstSpellings.has(comparableName)) firstSpellings.set(comparableName, name);
  }
  return Array.from(firstSpellings.values());
};

/** The place of each cabang as one name each, none repeated, in the order of the cabang. */
export const placeNamesOf = (cabang: readonly CabangPlace[], language: AppLanguage): string[] =>
  statedOnceOf(cabang.map((entry) => placeNameOf(entry, language)));

/** The city of each cabang, none repeated, in the order of the cabang. */
export const cityNamesOf = (cabang: readonly Pick<RepostCabangView, "locationCity">[]): string[] =>
  statedOnceOf(cabang.map((entry) => entry.locationCity ?? ""));

export const isRegistrationOpenIn = (
  cabang: Pick<RepostCabangView, "registrationEndAt">,
  now: Date,
): boolean =>
  cabang.registrationEndAt === null || cabang.registrationEndAt.getTime() >= now.getTime();
