import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-post-checks");

import { toMatchKey } from "@/server/instagram-worker/instagram-match-key";
import {
  closeInstantOf,
  latestCategoryClose,
  type RepostCabangInput,
} from "@/server/reposts/repost-category-fields";
import { RepostError } from "@/server/reposts/repost-error";
import { parseRepostInput, type RepostInput } from "@/server/reposts/repost-fields";
import type { CheckedRepostReading, ReadingCheck } from "@/server/reposts/repost-reading-checks";
import { withWebScheme } from "@/server/reposts/repost-reading-proposal";
import { isCalendarDate } from "@/server/reposts/repost-wib";

export type PostSkipReason = "no_title" | "closed" | "school_only";

const isClosedBefore = (category: RepostCabangInput, now: Date): boolean => {
  if (category.registrationEnd === null) return false;
  return closeInstantOf(category.registrationEnd).getTime() < now.getTime();
};

const isForSchoolsOnly = (category: RepostCabangInput): boolean => {
  if (category.audience.length === 0) return false;
  return !category.audience.includes("umum") && !category.audience.includes("mahasiswa");
};

/** Why a post makes no draft, or null. A cabang that states no audience keeps the post. */
export const skipReasonOf = (proposal: RepostInput, now: Date): PostSkipReason | null => {
  if (toMatchKey(proposal.title ?? "") === "") return "no_title";
  const cabang = proposal.categories ?? [];
  if (cabang.length === 0) return null;
  if (cabang.every((category) => isClosedBefore(category, now))) return "closed";
  if (cabang.every(isForSchoolsOnly)) return "school_only";
  return null;
};

const isQrOnlyRegistrationLink = (check: ReadingCheck): boolean =>
  check.field === "registration_link" && check.reason === "qr_only";

/** True when the poster may hold what the caption lacks: the Judul, a close or a registration link. */
export const needsPosterReading = (reading: CheckedRepostReading): boolean => {
  const { proposal, checks } = reading;
  if ((proposal.title ?? "").trim() === "") return true;
  const cabang = proposal.categories ?? [];
  if (cabang.length === 0) return true;
  if (cabang.some((category) => category.registrationEnd === null)) return true;
  if (!proposal.registrationUrl) return true;
  return checks.some(isQrOnlyRegistrationLink);
};

const posterValueOf = (check: ReadingCheck): string | null => {
  if (check.reason !== "sources_differ") return null;
  const candidate = check.candidates.find((entry) => entry.source === "poster");
  return candidate === undefined ? null : candidate.value;
};

type CabangDateKey = "registrationEnd" | "submissionDeadline";

const withCabangDate = (
  proposal: RepostInput,
  check: ReadingCheck,
  key: CabangDateKey,
  date: string,
): RepostInput => {
  const cabang = proposal.categories ?? [];
  const categories = cabang.map((category, index) => {
    const isTarget = check.cabangIndex === null || check.cabangIndex === index;
    return isTarget ? { ...category, [key]: { date, time: null } } : category;
  });
  return { ...proposal, categories };
};

const POSTER_DATE_FIELDS = {
  registration_open: "registrationStartDate",
  event_start: "eventStartDate",
  event_end: "eventEndDate",
  result_date: "resultAnnouncementDate",
} as const;

const POSTER_CABANG_DATE_FIELDS = {
  registration_close: "registrationEnd",
  submission_deadline: "submissionDeadline",
} as const;

const POSTER_LINK_FIELDS = {
  registration_link: "registrationUrl",
  guidebook_link: "guidebookUrl",
} as const;

type PosterLinkKey = (typeof POSTER_LINK_FIELDS)[keyof typeof POSTER_LINK_FIELDS];

// A poster is a third party's print, so its link passes the check a link typed by staff passes.
const checkedPosterLinkOf = (key: PosterLinkKey, value: string): string | null => {
  try {
    const parsed = parseRepostInput({ [key]: withWebScheme(value) });
    return parsed[key] ?? null;
  } catch (error) {
    if (error instanceof RepostError) return null;
    throw error;
  }
};

const withPosterValueOf = (proposal: RepostInput, check: ReadingCheck): RepostInput => {
  const value = posterValueOf(check);
  if (value === null) return proposal;
  if (check.field in POSTER_DATE_FIELDS) {
    if (!isCalendarDate(value)) return proposal;
    const key = POSTER_DATE_FIELDS[check.field as keyof typeof POSTER_DATE_FIELDS];
    return { ...proposal, [key]: value };
  }
  if (check.field in POSTER_CABANG_DATE_FIELDS) {
    if (!isCalendarDate(value)) return proposal;
    const key = POSTER_CABANG_DATE_FIELDS[check.field as keyof typeof POSTER_CABANG_DATE_FIELDS];
    return withCabangDate(proposal, check, key, value);
  }
  if (check.field in POSTER_LINK_FIELDS) {
    const key = POSTER_LINK_FIELDS[check.field as keyof typeof POSTER_LINK_FIELDS];
    const link = checkedPosterLinkOf(key, value);
    if (link === null) return proposal;
    return { ...proposal, [key]: link };
  }
  return proposal;
};

/**
 * A copy of the reading's proposal where a date or link the poster and another source disagreed on
 * takes the poster's value. Every other checked value stays left out, and the reading is not changed.
 */
export const withPosterValuesAsDefault = (reading: CheckedRepostReading): RepostInput =>
  reading.checks.reduce(withPosterValueOf, { ...reading.proposal });

export const latestCloseOf = (proposal: RepostInput): Date | null =>
  latestCategoryClose(proposal.categories ?? [])?.at ?? null;
