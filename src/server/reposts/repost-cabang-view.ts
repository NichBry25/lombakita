import { formatRupiah } from "@/lib/finance/payment-display";
import {
  placeHoldsCity,
  wibStampOrNull,
  type RepostCabangInput,
  type RepostCategoryInput,
  type RepostPrizeRow,
} from "@/server/reposts/repost-category-fields";
import type { RepostRow } from "@/server/reposts/repost-fields";

const isBlankText = (text: string | null): boolean => text === null || text.trim() === "";

const cabangWithEveryOwnKey = (cabang: RepostCabangInput): RepostCabangInput => {
  const location = cabang.location ?? null;
  return {
    ...cabang,
    registrationUrl: cabang.registrationUrl ?? null,
    registrationInstructions: cabang.registrationInstructions ?? null,
    guidebookUrl: cabang.guidebookUrl ?? null,
    guidebookFileId: cabang.guidebookFileId ?? null,
    registrationStartDate: cabang.registrationStartDate ?? null,
    eventStartDate: cabang.eventStartDate ?? null,
    eventEndDate: cabang.eventEndDate ?? null,
    resultAnnouncementDate: cabang.resultAnnouncementDate ?? null,
    location,
    locationCity: placeHoldsCity(location) ? (cabang.locationCity ?? null) : null,
    prizes: cabang.prizes ?? [],
  };
};

/** The prize rows a cabang that holds only amounts shows. */
export const prizeRowsOfAmounts = (
  cabang: Pick<RepostCategoryInput, "prizeFirstAmount" | "prizeTotalAmount">,
): RepostPrizeRow[] => {
  const rows: RepostPrizeRow[] = [];
  if (cabang.prizeFirstAmount !== null) {
    rows.push({ title: "Juara 1", description: formatRupiah(cabang.prizeFirstAmount, "IDR") });
  }
  if (cabang.prizeTotalAmount !== null) {
    rows.push({ title: "Total hadiah", description: formatRupiah(cabang.prizeTotalAmount, "IDR") });
  }
  return rows;
};

const cabangWithValuesOfRow = (repost: RepostRow, cabang: RepostCabangInput): RepostCabangInput => {
  const takesRowDescription = isBlankText(cabang.description) && !isBlankText(repost.description);
  return {
    ...cabang,
    description: takesRowDescription ? repost.description : cabang.description,
    registrationUrl: repost.registrationUrl,
    registrationInstructions: null,
    guidebookUrl: repost.guidebookUrl,
    guidebookFileId: null,
    registrationStartDate: wibStampOrNull(repost.registrationStartAt),
    eventStartDate: wibStampOrNull(repost.eventStartAt),
    eventEndDate: wibStampOrNull(repost.eventEndAt),
    resultAnnouncementDate: wibStampOrNull(repost.resultAnnouncementAt ?? repost.awardingAt),
    location: repost.location,
    locationCity: placeHoldsCity(repost.location) ? repost.locationCity : null,
    prizes: prizeRowsOfAmounts(cabang),
  };
};

const holdsCabangValueOnRow = (repost: RepostRow): boolean => {
  const values = [
    repost.registrationUrl,
    repost.guidebookUrl,
    repost.registrationStartAt,
    repost.eventStartAt,
    repost.eventEndAt,
    repost.resultAnnouncementAt,
    repost.awardingAt,
    repost.location,
    repost.locationCity,
  ];
  return values.some((value) => value !== null) || !isBlankText(repost.description);
};

const emptyCabang = (): RepostCabangInput => ({
  title: "",
  registrationEnd: null,
  submissionDeadline: null,
  audience: [],
  mode: null,
  minTeamSize: null,
  maxTeamSize: null,
  feeState: null,
  feeBasis: null,
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: [],
  description: null,
  audienceNotStated: false,
  topicsNotStated: false,
});

// A draft may hold the values on its row before it has any cabang to show them on.
const cabangToFillFromRow = (
  repost: RepostRow,
  cabang: readonly RepostCabangInput[],
): readonly RepostCabangInput[] => {
  if (cabang.length > 0) return cabang;
  if (repost.status !== "draft" || !holdsCabangValueOnRow(repost)) return [];
  return [emptyCabang()];
};

/**
 * The cabang of a repost as they read with every value of their own. While the values stand on the
 * repost row, each cabang shows the row's values and prize rows made from its own amounts.
 */
export const viewRepostCabang = (
  repost: RepostRow,
  cabang: readonly RepostCabangInput[],
): RepostCabangInput[] => {
  if (repost.cabangFieldsMovedAt !== null) return cabang.map(cabangWithEveryOwnKey);
  return cabangToFillFromRow(repost, cabang).map((entry) => cabangWithValuesOfRow(repost, entry));
};
