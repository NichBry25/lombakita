// What the cabang of a repost have in common, which decides whether the page names it once or in
// each cabang, and the places they name between them. A plain module.

import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import type { AppLanguage } from "@/lib/language/app-languages";
import { isPhysicalLocation } from "@/server/competitions/edit-classification";
import type { RepostCabangView } from "@/server/reposts/repost-public-read";
import { tidyText } from "@/server/reposts/repost-reading-proposal";

type SharedValue<Value> = { kind: "same"; value: Value | null } | { kind: "different" };

type CabangPlace = Pick<RepostCabangView, "location" | "locationCity">;

/** The sign-up link of every cabang, or null when one has none or the links differ. */
export const sharedRegistrationUrlOf = (
  cabang: readonly Pick<RepostCabangView, "registrationUrl">[],
): string | null => {
  const [first] = cabang;
  if (!first) return null;
  const isSame = cabang.every((entry) => entry.registrationUrl === first.registrationUrl);
  return isSame ? first.registrationUrl : null;
};

/** True when every cabang has the same guidebook link and the same uploaded file, or none has one. */
export const isGuidebookShared = (
  cabang: readonly Pick<RepostCabangView, "guidebookUrl" | "guidebookFile">[],
): boolean => {
  const [first] = cabang;
  if (!first) return true;
  return cabang.every(
    (entry) =>
      entry.guidebookUrl === first.guidebookUrl &&
      entry.guidebookFile?.id === first.guidebookFile?.id,
  );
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
