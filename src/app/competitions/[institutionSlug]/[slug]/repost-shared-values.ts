// What the cabang of a repost have in common, which decides whether the page names it once or in
// each cabang. A plain module.

import type { RepostCabangView } from "@/server/reposts/repost-public-read";

type SharedValue<Value> = { kind: "same"; value: Value | null } | { kind: "different" };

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

export const isRegistrationOpenIn = (
  cabang: Pick<RepostCabangView, "registrationEndAt">,
  now: Date,
): boolean =>
  cabang.registrationEndAt === null || cabang.registrationEndAt.getTime() >= now.getTime();
