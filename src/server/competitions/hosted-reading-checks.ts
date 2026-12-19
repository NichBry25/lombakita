import { HOSTED_CABANG_CHECK_FIELDS } from "@/server/competitions/hosted-reading-check-fields";
import type {
  HostedCompetitionProposal,
  HostedProposal,
} from "@/server/competitions/hosted-reading-proposal";
import type { HostedCategoryInput } from "@/server/competitions/hosted-cabang-fields";
import {
  collectReadingChecks,
  resultDateBeforeCloseCheck,
  type ReadingCheck,
  type ReadingCheckField,
  type ReadingForm,
  type ReadingSource,
} from "@/server/reposts/repost-reading-checks";
import type { CalendarMonth } from "@/server/reposts/repost-reading-proposal";

const HOSTED_LOMBA_FIELDS: readonly ReadingCheckField[] = [
  "registration_open",
  "event_start",
  "event_end",
  "location",
  "guidebook_link",
];

const HOSTED_KEYS_LEFT_OUT: Partial<
  Record<ReadingCheckField, readonly (keyof HostedCompetitionProposal)[]>
> = {
  registration_open: ["registrationStartAt"],
  event_start: ["eventStartAt"],
  event_end: ["eventEndAt"],
  location: ["location", "locationCity"],
  guidebook_link: ["guidebookUrl"],
};

const HOSTED_CABANG_LEFT_OUT: Partial<Record<ReadingCheckField, Partial<HostedCategoryInput>>> = {
  competition_title: { title: "" },
  registration_close: { registrationEnd: null },
  submission_deadline: { submissionDeadline: null },
  result_date: { resultAnnouncement: null },
  fee: { feeState: null, feeBasis: null, feeWaves: [] },
};

const hostedResultDateChecks = (proposal: HostedProposal): ReadingCheck[] =>
  proposal.cabang.flatMap((cabang, index) => {
    const resultDate = cabang.resultAnnouncement?.date;
    const closeDate = cabang.registrationEnd?.date;
    if (resultDate === undefined || closeDate === undefined || resultDate >= closeDate) return [];
    return [
      resultDateBeforeCloseCheck(resultDate, index, cabang.title === "" ? null : cabang.title),
    ];
  });

const leftOutOfCabang = (
  cabang: HostedCategoryInput,
  index: number,
  checks: ReadingCheck[],
): HostedCategoryInput =>
  checks.reduce((current, check) => {
    const leftOut = HOSTED_CABANG_LEFT_OUT[check.field];
    if (leftOut === undefined || check.reason === "not_stated") return current;
    if (check.cabangIndex !== null && check.cabangIndex !== index) return current;
    return { ...current, ...leftOut };
  }, cabang);

const withCheckedValuesLeftOut = (
  proposal: HostedProposal,
  checks: ReadingCheck[],
): HostedProposal => {
  const competition: HostedCompetitionProposal = { ...proposal.competition };
  for (const check of checks) {
    if (check.reason === "not_stated") continue;
    for (const key of HOSTED_KEYS_LEFT_OUT[check.field] ?? []) delete competition[key];
  }
  const cabang = proposal.cabang.map((one, index) => leftOutOfCabang(one, index, checks));
  return { ...proposal, competition, cabang };
};

/**
 * The checks of one hosted reading, and a copy of the proposal with every checked value left out.
 * The proposal it is given is never changed. A hosted reading sends no caption.
 */
export const applyHostedReadingChecks = (
  answer: unknown,
  proposal: HostedProposal,
  sentSources: readonly ReadingSource[],
  today: CalendarMonth,
): { proposal: HostedProposal; checks: ReadingCheck[]; imageCutOff: boolean } => {
  const form: ReadingForm = {
    lombaFields: HOSTED_LOMBA_FIELDS,
    cabangFields: HOSTED_CABANG_CHECK_FIELDS,
    cabangTitles: proposal.cabang.map((cabang) => cabang.title),
    holdsLocation: Boolean(proposal.competition.location),
    holdsAnyValue:
      Object.keys(proposal.competition).length > 0 ||
      proposal.contacts.length > 0 ||
      proposal.cabang.length > 0,
    holdsValue: (field) => field === "guidebook_link" && Boolean(proposal.competition.guidebookUrl),
  };
  const { checks, imageCutOff } = collectReadingChecks(
    answer,
    sentSources,
    today,
    form,
    hostedResultDateChecks(proposal),
  );
  return { proposal: withCheckedValuesLeftOut(proposal, checks), checks, imageCutOff };
};
