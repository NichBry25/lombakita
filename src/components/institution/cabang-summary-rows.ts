import {
  cabangDateText,
  momentOfCabangDate,
} from "@/components/institution/competition-linimasa-editor";
import type { StoredCabang } from "@/components/institution/institution-competition-edit-shell";
import { waveEndText } from "@/components/institution/paid-publish-consent";
import { modeHasTeamSize } from "@/components/reposts/repost-form-values";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { groupLinkLine } from "@/lib/competitions/group-links";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_FIELD_WORDS } from "@/lib/language/words/competition-field-words";

export type SummaryRow = {
  term: string;
  // Empty when nothing is filled in.
  value: string;
  isLongText?: boolean;
  // A value of several entries, one per line.
  keepsLines?: boolean;
  // Marks an empty value as one the draft cannot be published without.
  isRequired?: boolean;
};

const dateValueOf = (
  cabangTitle: string,
  dateAndTime: StoredCabang["registrationEnd"],
  language: AppLanguage,
): string => {
  if (dateAndTime === null) return "";
  const cabangDate = { cabangTitle, ...dateAndTime };
  const text = cabangDateText(cabangDate, language);
  // A date printed as it stands is in no known zone.
  return Number.isNaN(momentOfCabangDate(cabangDate)) ? text : `${text} WIB`;
};

const priceValueOf = (cabang: StoredCabang, language: AppLanguage): string => {
  if (cabang.feeState === "free") return wordsIn(BRANCH_EDITOR_WORDS, language).freeChoice;
  const waveLines = cabang.feeWaves.map((wave) => {
    const amount = formatRupiah(wave.amount, "IDR", language);
    return `${amount} ${waveEndText(wave, language)}`;
  });
  return waveLines.join("\n");
};

const teamSizeRowsOf = (cabang: StoredCabang, language: AppLanguage): SummaryRow[] => {
  if (cabang.mode === null || !modeHasTeamSize(cabang.mode)) return [];
  const fields = wordsIn(COMPETITION_FIELD_WORDS, language).branch;
  return [
    { term: fields.minTeamSize, value: cabang.minTeamSize?.toString() ?? "" },
    { term: fields.maxTeamSize, value: cabang.maxTeamSize?.toString() ?? "" },
  ];
};

/** What becomes public of one cabang, as the rows of the last step. */
export const cabangSummaryRowsOf = (cabang: StoredCabang, language: AppLanguage): SummaryRow[] => {
  const fields = wordsIn(COMPETITION_FIELD_WORDS, language).branch;
  const branch = wordsIn(BRANCH_EDITOR_WORDS, language);
  const topicLabels = cabang.topics.map((topic) => getCompetitionTopicLabel(topic, language));
  return [
    { term: branch.descriptionRow, value: cabang.description?.trim() ?? "", isLongText: true },
    {
      term: fields.registrationEnd,
      value: dateValueOf(cabang.title, cabang.registrationEnd, language),
      isRequired: true,
    },
    {
      term: fields.submissionDeadline,
      value: dateValueOf(cabang.title, cabang.submissionDeadline, language),
    },
    {
      term: branch.resultsLine,
      value: dateValueOf(cabang.title, cabang.resultAnnouncement, language),
      isRequired: true,
    },
    { term: fields.mode, value: getCompetitionModeLabel(cabang.mode, language), isRequired: true },
    ...teamSizeRowsOf(cabang, language),
    {
      term: fields.audience,
      value: formatAudienceLabels(cabang.audience, language),
      isRequired: true,
    },
    { term: fields.topics, value: topicLabels.join(", "), isRequired: true },
    {
      term: fields.minimumParticipantEntries,
      value: cabang.minimumParticipantEntries?.toString() ?? branch.noMinimumPlaceholder,
    },
    {
      term: fields.feeState,
      value: priceValueOf(cabang, language),
      keepsLines: true,
      isRequired: true,
    },
    {
      term: fields.groupLinks,
      value: cabang.groupLinks.map(groupLinkLine).join("\n"),
      keepsLines: true,
    },
  ];
};
