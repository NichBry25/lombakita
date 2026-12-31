"use client";

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Feedback } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  ClosableFields,
  CompetitionScheduleContext,
  describePartLoadFailure,
  useColleagueRefusal,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { readColleagueChange } from "@/components/institution/competition-colleague-change";
import {
  LinimasaEditorCard,
  type StageRow,
} from "@/components/institution/competition-linimasa-editor";
import { hasImplausibleTypedYear } from "@/lib/competitions/plausible-year";
import { toDateTimeLocalValue } from "@/lib/dates/date-time-local";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

type RoundRow = StageRow;

type RoundInput = {
  title: string;
  platformLabel: string | null;
  startsAt: string | null;
  endsAt: string | null;
  description: string | null;
};

type RoundsResponse = {
  editedAt: string | null;
  rounds: Array<{
    title: string;
    platformLabel: string | null;
    startsAt: string | null;
    endsAt: string | null;
    description: string | null;
  }>;
};

// Local datetime-local input value → absolute ISO instant (or null when blank). Converting on the
// client keeps the instant unambiguous regardless of the server's timezone.
const toIsoOrNull = (localValue: string): string | null => {
  if (!localValue) return null;
  const date = new Date(localValue);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

// A stage keeps its key while it is edited and saved, so the panel stays on it.
let stageKeyCount = 0;
const nextStageKey = (): string => {
  stageKeyCount += 1;
  return `stage-${stageKeyCount}`;
};

const isBlankRound = (row: RoundRow): boolean =>
  [row.title, row.platformLabel, row.startsAt, row.endsAt, row.description].every(
    (value) => value.trim() === "",
  );

const hasImplausibleStageDate = (row: RoundRow): boolean =>
  hasImplausibleTypedYear(row.startsAt) || hasImplausibleTypedYear(row.endsAt);

const roundRowsEqual = (a: RoundRow[], b: RoundRow[]): boolean =>
  a.length === b.length &&
  a.every((row, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      row.title === other.title &&
      row.platformLabel === other.platformLabel &&
      row.startsAt === other.startsAt &&
      row.endsAt === other.endsAt &&
      row.description === other.description
    );
  });

export const CompetitionRoundsEditor = ({
  competitionId,
  expectedUserId,
}: {
  competitionId: string;
  expectedUserId: string;
}) => {
  const { addToast } = useToast();
  const schedule = useContext(CompetitionScheduleContext);
  if (schedule === null) {
    throw new Error("CompetitionRoundsEditor must be used within InstitutionCompetitionEditShell");
  }
  const [nowMoment] = useState(() => Date.now());
  const [rows, setRows] = useState<RoundRow[]>([]);
  const [savedRows, setSavedRows] = useState<RoundRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const language = useLanguage();
  const words = useWords(COMPETITION_SECTION_WORDS).rounds;
  // The loader reads the language from here, so a change of language does not load the stages again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });

  // When the stored stages were last edited, as of the read that filled the rows.
  const [editedAt, setEditedAt] = useState<string | null>(null);

  const loadRounds = useCallback(async (): Promise<boolean> => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/rounds`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).rounds;
        addToast({ type: "error", message: loadFailed });
        return false;
      }
      const loaded = (await response.json()) as RoundsResponse;
      const { rounds } = loaded;
      const loadedRows = rounds.map((round) => ({
        key: nextStageKey(),
        title: round.title,
        platformLabel: round.platformLabel ?? "",
        startsAt: toDateTimeLocalValue(round.startsAt),
        endsAt: toDateTimeLocalValue(round.endsAt),
        description: round.description ?? "",
      }));
      setRows(loadedRows);
      setSavedRows(loadedRows);
      setEditedAt(loaded.editedAt);
      setHasLoaded(true);
      return true;
    } catch {
      const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).rounds;
      addToast({ type: "error", message: loadFailed });
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [competitionId, addToast]);

  useEffect(() => {
    void loadRounds();
  }, [loadRounds]);

  const updateRow = (key: string, patch: Partial<RoundRow>) => {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const isDirty = !roundRowsEqual(rows, savedRows);

  const { isReadingLatest, latestReadFailed, refusedForColleague } = useColleagueRefusal(
    loadRounds,
    setEditedAt,
  );

  const sendRounds = async (
    sentRows: RoundRow[],
    rounds: RoundInput[],
    seenEditedAt: string | null,
  ): Promise<CompetitionPartSaveResult> => {
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/rounds`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rounds, seenEditedAt }),
        },
      );
      if (!response.ok) {
        const colleagueChange = await readColleagueChange(response);
        if (colleagueChange !== null) {
          return refusedForColleague(words.saveFallback, colleagueChange, (refusedEditedAt) =>
            sendRounds(sentRows, rounds, refusedEditedAt),
          );
        }
        const code = await readErrorCode(response);
        return {
          ok: false,
          errorMessage: errorMessageFor(code, words.saveRefusals, words.saveFallback, language),
        };
      }
      setRows(sentRows);
      setSavedRows(sentRows);
      await loadRounds();
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: words.networkFailed };
    }
  };

  const saveRounds = async (): Promise<CompetitionPartSaveResult> => {
    const sentRows = rows.filter((row) => !isBlankRound(row));
    if (sentRows.some((row) => row.title.trim() === "")) {
      return { ok: false, errorMessage: words.titleMissing };
    }
    const misdatedTitles = sentRows.filter(hasImplausibleStageDate).map((row) => row.title.trim());
    if (misdatedTitles.length > 0) {
      const { timeline } = wordsIn(PUBLISH_LOCK_WORDS, language);
      return { ok: false, errorMessage: timeline.implausibleYearOf(misdatedTitles.join(", ")) };
    }
    const rounds = sentRows.map((row) => ({
      title: row.title.trim(),
      platformLabel: row.platformLabel.trim() || null,
      startsAt: toIsoOrNull(row.startsAt),
      endsAt: toIsoOrNull(row.endsAt),
      description: row.description.trim() || null,
    }));
    return sendRounds(sentRows, rounds, editedAt);
  };

  useCompetitionEditorPart("rounds", isDirty, saveRounds);

  const showsLoadFailure = !hasLoaded || latestReadFailed;
  const stageStatus = isLoading ? (
    <p className="muted-copy">{words.loadingLine}</p>
  ) : showsLoadFailure ? (
    <Feedback tone="error">{describePartLoadFailure("rounds", language)}</Feedback>
  ) : null;

  return (
    <ClosableFields isClosed={isReadingLatest}>
      <LinimasaEditorCard
        schedule={schedule}
        stages={hasLoaded ? rows : []}
        newStageKey={nextStageKey}
        onAddStage={(stage) => setRows((prev) => [...prev, stage])}
        onChangeStage={updateRow}
        onRemoveStage={(key) => setRows((prev) => prev.filter((row) => row.key !== key))}
        nowMoment={nowMoment}
        canAddStages={hasLoaded}
        stageStatus={stageStatus}
      />
    </ClosableFields>
  );
};
