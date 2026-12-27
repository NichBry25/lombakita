"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ColleagueChange } from "@/components/institution/competition-colleague-change";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";

export const COMPETITION_EDITOR_PART_ORDER = [
  "cabang",
  "topics",
  "eligibility",
  "documents",
  "rounds",
  "prizes",
  "fee",
  "contact",
] as const;
export type CompetitionEditorPartBaseKey = (typeof COMPETITION_EDITOR_PART_ORDER)[number];
export type CompetitionEditorPartKey = CompetitionEditorPartBaseKey | `prizes:${string}`;

export const describePartLoadFailure = (
  key: CompetitionEditorPartBaseKey,
  language: AppLanguage,
): string => {
  const words = wordsIn(COMPETITION_EDITOR_WORDS, language);
  return words.partLoadFailed(words.partLabels[key]);
};

export type CompetitionPartSaveResult =
  | { ok: true }
  | { ok: false; errorMessage: string; colleagueChange?: PartColleagueChange };

export type PartColleagueChange = ColleagueChange & {
  // Sends the same body again with the time of the refusal.
  saveMine: () => Promise<CompetitionPartSaveResult>;
  // Reads the part again in place, over what is typed in it.
  readLatest: () => Promise<void>;
};

/**
 * What a part needs to answer a save refused for a colleague's change. `readAgain` replaces what is
 * typed with what is stored, resolves to false when it cannot, and never throws.
 */
export const useColleagueRefusal = (readAgain: () => Promise<boolean>) => {
  const [isReadingLatest, setIsReadingLatest] = useState(false);
  const [latestReadFailed, setLatestReadFailed] = useState(false);

  const readLatest = async () => {
    setIsReadingLatest(true);
    setLatestReadFailed(false);
    const wasRead = await readAgain();
    setIsReadingLatest(false);
    setLatestReadFailed(!wasRead);
  };

  const refusedForColleague = (
    errorMessage: string,
    change: ColleagueChange,
    saveAgain: (seenEditedAt: string) => Promise<CompetitionPartSaveResult>,
  ): CompetitionPartSaveResult => {
    setLatestReadFailed(false);
    const saveMine = () => saveAgain(change.editedAt);
    return { ok: false, errorMessage, colleagueChange: { ...change, saveMine, readLatest } };
  };

  return { isReadingLatest, latestReadFailed, refusedForColleague };
};

export type CompetitionEditorPart = {
  isDirty: boolean;
  // The words a failure names the part with, when they differ from the label of its key.
  label?: string;
  // True while what is on screen cannot be saved; the shell keeps Simpan off and the field's own message says why.
  blocksSave?: boolean;
  // Sends what is on screen. Never throws and shows no toast, because the shell reports the outcome.
  save: () => Promise<CompetitionPartSaveResult>;
};

export type ReportCompetitionEditorPart = (
  key: CompetitionEditorPartKey,
  part: CompetitionEditorPart | null,
) => void;

export const CompetitionEditorPartsContext = createContext<ReportCompetitionEditorPart | null>(
  null,
);

// The competition's title as the shell's form holds it. A competition with one cabang saves that
// cabang under this title, because the cabang's own name is not shown.
export const CompetitionTitleContext = createContext("");

/** A date of the competition itself that the Linimasa edits, as the shell's form holds it. */
export type ScheduleMainPoint = {
  key: "registrationStart" | "eventStart" | "eventEnd";
  label: string;
  // A datetime-local value, empty while the date is not set.
  value: string;
  onChange: (value: string) => void;
  required: boolean;
  min?: string;
  max?: string;
  // The out-of-order sentence for this date, or null.
  error: string | null;
  isInvalid: boolean;
  // A published competition's lock reason: in the ⓘ beside the date's label, or as the date's error
  // when the value breaks it. Both carry the id the field points at.
  lockHint: ReactNode;
  lockError: ReactNode;
  lockId: string | null;
};

/** A date each cabang sets for itself, shown on the Linimasa and changed on the cabang. */
export type ScheduleCabangDate = { cabangTitle: string; date: string; time: string | null };

export type CompetitionSchedule = {
  mainPoints: ScheduleMainPoint[];
  registrationCloses: ScheduleCabangDate[];
  resultAnnouncements: ScheduleCabangDate[];
  // Where the cabang dates are changed.
  cabangStepHref: string;
  // A draft offers the suggested stages while a gap holds none.
  offersSuggestedStages: boolean;
};

// The shell's dates for the Linimasa, which the stages part draws in one card with its own stages.
export const CompetitionScheduleContext = createContext<CompetitionSchedule | null>(null);

const useReportCompetitionEditorPart = (): ReportCompetitionEditorPart => {
  const reportPart = useContext(CompetitionEditorPartsContext);
  if (reportPart === null) {
    throw new Error("useCompetitionEditorPart must be used within InstitutionCompetitionEditShell");
  }
  return reportPart;
};

export const useCompetitionEditorPart = (
  key: CompetitionEditorPartKey,
  isDirty: boolean,
  save: () => Promise<CompetitionPartSaveResult>,
  label?: string,
  blocksSave = false,
) => {
  const reportPart = useReportCompetitionEditorPart();
  // A part draws a new save on every render. The shell gets one that calls the latest, so a part
  // redrawn by the shell's own state does not report itself again and redraw the shell in turn.
  const latestSaveRef = useRef(save);
  useLayoutEffect(() => {
    latestSaveRef.current = save;
  });
  const saveLatest = useCallback(() => latestSaveRef.current(), []);
  useEffect(() => {
    reportPart(key, { isDirty, save: saveLatest, label, blocksSave });
    return () => reportPart(key, null);
  }, [reportPart, key, isDirty, saveLatest, label, blocksSave]);
};

// The cabang list saves before the prizes of any cabang, because a prize names its cabang.
export const orderedPartKeys = (
  parts: Partial<Record<CompetitionEditorPartKey, CompetitionEditorPart>>,
): CompetitionEditorPartKey[] => {
  const prizeKeys = Object.keys(parts).filter((key) =>
    key.startsWith("prizes:"),
  ) as CompetitionEditorPartKey[];
  return COMPETITION_EDITOR_PART_ORDER.flatMap((key): CompetitionEditorPartKey[] =>
    key === "prizes" ? prizeKeys : [key],
  );
};
