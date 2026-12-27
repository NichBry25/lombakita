"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import {
  CheckboxField,
  Feedback,
  FormError,
  FormInput,
  FormLabel,
  FormTextarea,
  IconButton,
  Skeleton,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useColleagueRefusal,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { readColleagueChange } from "@/components/institution/competition-colleague-change";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { PUBLISH_LOCK_WORDS } from "@/lib/language/words/publish-lock-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

const PRIZES_LOCKED_CODE = "competition_prizes_locked_after_publish";

// id and storedCashAmount are null for a prize that is not stored yet.
type PrizeRow = {
  id: string | null;
  rankLabel: string;
  title: string;
  cashAmount: string;
  storedCashAmount: number | null;
  isCertificate: boolean;
  description: string;
};

type StoredPrize = {
  id?: string;
  rankLabel: string | null;
  title: string;
  cashAmount: string | null;
  isCertificate: boolean;
  description: string | null;
};

type PrizeInput = {
  id?: string;
  rankLabel: string | null;
  title: string;
  cashAmount: number | null;
  isCertificate: boolean;
  description: string | null;
};

type PrizesResponse = {
  editedAt: string | null;
  prizes: StoredPrize[];
  locked?: boolean;
  correctionsOnly?: boolean;
};

type StoredPrizeList = {
  editedAt: string | null;
  rows: PrizeRow[];
  isLocked: boolean;
  isCorrectionsOnly: boolean;
};

const emptyRow = (): PrizeRow => ({
  id: null,
  rankLabel: "",
  title: "",
  cashAmount: "",
  storedCashAmount: null,
  isCertificate: false,
  description: "",
});

const rowOfStoredPrize = (prize: StoredPrize): PrizeRow => ({
  id: prize.id ?? null,
  rankLabel: prize.rankLabel ?? "",
  title: prize.title,
  cashAmount: prize.cashAmount ?? "",
  storedCashAmount: prize.cashAmount === null ? null : Number(prize.cashAmount),
  isCertificate: prize.isCertificate,
  description: prize.description ?? "",
});

// A stored amount only rises, so the amount of a stored prize may not fall below it or be emptied.
const floorMessageOf = (row: PrizeRow, language: AppLanguage): string | null => {
  if (row.id === null || row.storedCashAmount === null) return null;
  const typedAmount = row.cashAmount.trim();
  if (typedAmount !== "" && Number(typedAmount) >= row.storedCashAmount) return null;
  const storedAmount = formatRupiah(row.storedCashAmount, "IDR", language);
  return wordsIn(COMPETITION_SECTION_WORDS, language).prizes.belowStoredAmount(storedAmount);
};

const isBlankPrize = (row: PrizeRow): boolean =>
  !row.isCertificate &&
  [row.rankLabel, row.title, row.cashAmount, row.description].every((value) => value.trim() === "");

const prizeRowsEqual = (a: PrizeRow[], b: PrizeRow[]): boolean =>
  a.length === b.length &&
  a.every((row, index) => {
    const other = b[index];
    return (
      other !== undefined &&
      row.rankLabel === other.rankLabel &&
      row.title === other.title &&
      row.cashAmount === other.cashAmount &&
      row.isCertificate === other.isCertificate &&
      row.description === other.description
    );
  });

// Equal for two lists that name the same stored prizes, in any order.
const storedPrizeIdsKeyOf = (rows: PrizeRow[]): string => {
  const storedIds = rows.flatMap((row) => (row.id === null ? [] : [row.id]));
  return JSON.stringify(storedIds.sort());
};

const cashOf = (prize: PrizeRow): number | null => {
  const amount = parseFloat(prize.cashAmount);
  return amount > 0 ? amount : null;
};

// One row per prize after publishing: its rank, its name over its note, the cash at the right.
const ReadOnlyPrizeList = ({ prizes }: { prizes: PrizeRow[] }) => {
  const language = useLanguage();
  const words = useWords(COMPETITION_SECTION_WORDS).prizes;
  return (
    <ul className="edit-prize-list">
      {prizes.map((prize, index) => {
        const cash = cashOf(prize);
        return (
          <li key={`${prize.title}-${index}`} className="edit-prize-row">
            <span className="edit-number-mark" aria-hidden="true">
              {index + 1}
            </span>
            <span className="edit-prize-name">
              <strong>{prize.title}</strong>
              {prize.rankLabel ? <span>{prize.rankLabel}</span> : null}
              {prize.description ? <span>{prize.description}</span> : null}
            </span>
            <span className="edit-prize-value">
              {cash !== null ? <strong>{formatRupiah(cash, "IDR", language)}</strong> : null}
              {prize.isCertificate ? (
                <span className="status-badge">{words.certificate}</span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
};

// A branch that is gone stays gone, so that refusal names its reason instead of the failed load.
const loadRefusalMessageOf = (code: string | null, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_SECTION_WORDS, language).prizes;
  if (code !== "competition_category_not_found") return words.loadFailed;
  return words.saveRefusals.competition_category_not_found;
};

export const CompetitionPrizesEditor = ({
  competitionId,
  expectedUserId,
  categoryId,
  categoryTitle,
  isOnlyCabang = false,
  onLockReasonChange,
}: {
  competitionId: string;
  expectedUserId: string;
  categoryId: string;
  // Tells the Hadiah row why the prizes are locked, for the ⓘ beside its label, or null.
  onLockReasonChange?: (reason: string | null) => void;
  categoryTitle: string;
  isOnlyCabang?: boolean;
}) => {
  const { addToast } = useToast();
  const [rows, setRows] = useState<PrizeRow[]>([]);
  const [savedRows, setSavedRows] = useState<PrizeRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [isCorrectionsOnly, setIsCorrectionsOnly] = useState(false);
  const language = useLanguage();
  const words = useWords(COMPETITION_SECTION_WORDS).prizes;
  const lockWords = useWords(PUBLISH_LOCK_WORDS);
  // The loader reads the language from here, so a change of language does not load the prizes again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });

  // Null when the list could not be read, after its toast.
  const fetchStoredPrizes = useCallback(async (): Promise<StoredPrizeList | null> => {
    try {
      const response = await fetch(
        `/api/v1/competitions/${competitionId}/prizes?categoryId=${encodeURIComponent(categoryId)}`,
        {
          cache: "no-store",
          credentials: "include",
        },
      );
      if (!response.ok) {
        const code = await readErrorCode(response);
        addToast({ type: "error", message: loadRefusalMessageOf(code, languageRef.current) });
        return null;
      }
      const { prizes, locked, correctionsOnly, editedAt } =
        (await response.json()) as PrizesResponse;
      return {
        editedAt,
        rows: prizes.map(rowOfStoredPrize),
        isLocked: locked !== false,
        isCorrectionsOnly: correctionsOnly === true,
      };
    } catch {
      const { loadFailed } = wordsIn(COMPETITION_SECTION_WORDS, languageRef.current).prizes;
      addToast({ type: "error", message: loadFailed });
      return null;
    }
  }, [competitionId, categoryId, addToast]);

  const showLockAndBaseline = useCallback((stored: StoredPrizeList) => {
    setSavedRows(stored.rows);
    setIsLocked(stored.isLocked);
    setIsCorrectionsOnly(stored.isCorrectionsOnly);
  }, []);

  // When the stored list was last edited, as of the read that filled the rows.
  const [editedAt, setEditedAt] = useState<string | null>(null);

  const loadPrizes = useCallback(async (): Promise<boolean> => {
    setIsLoading(true);
    try {
      const stored = await fetchStoredPrizes();
      if (stored === null) return false;
      setRows(stored.rows);
      setEditedAt(stored.editedAt);
      showLockAndBaseline(stored);
      setHasLoaded(true);
      return true;
    } finally {
      setIsLoading(false);
    }
  }, [fetchStoredPrizes, showLockAndBaseline]);

  // After the server refuses a save as locked. The typed rows stay, unless the list is now read
  // only: then the stored list is all there is, and nothing is left to save. True when the rows
  // that stay no longer name the stored prizes the server holds.
  const rereadLockAfterRefusal = async (): Promise<boolean> => {
    const stored = await fetchStoredPrizes();
    if (stored === null) return false;
    showLockAndBaseline(stored);
    if (stored.isLocked && !stored.isCorrectionsOnly) {
      setRows(stored.rows);
      setEditedAt(stored.editedAt);
      return false;
    }
    return storedPrizeIdsKeyOf(rows) !== storedPrizeIdsKeyOf(stored.rows);
  };

  useEffect(() => {
    void loadPrizes();
  }, [loadPrizes]);

  const lockReason = !hasLoaded
    ? null
    : isCorrectionsOnly
      ? lockWords.prizeCorrectionsOnly
      : isLocked
        ? lockWords.lockedField.prizes
        : null;
  useEffect(() => {
    onLockReasonChange?.(lockReason);
  }, [lockReason, onLockReasonChange]);

  const updateRow = (index: number, patch: Partial<PrizeRow>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const isDirty = !prizeRowsEqual(rows, savedRows);

  const { latestReadFailed, refusedForColleague } = useColleagueRefusal(loadPrizes, setEditedAt);

  const sendPrizes = async (
    sentRows: PrizeRow[],
    prizes: PrizeInput[],
    seenEditedAt: string | null,
  ): Promise<CompetitionPartSaveResult> => {
    const lockedMessage = isCorrectionsOnly
      ? lockWords.prizeCorrectionsOnly
      : lockWords.lockedField.prizes;

    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/prizes`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ categoryId, prizes, seenEditedAt }),
        },
      );
      if (!response.ok) {
        const colleagueChange = await readColleagueChange(response);
        if (colleagueChange !== null) {
          return refusedForColleague(words.saveFallback, colleagueChange, (refusedEditedAt) =>
            sendPrizes(sentRows, prizes, refusedEditedAt),
          );
        }
        const code = await readErrorCode(response);
        if (code === PRIZES_LOCKED_CODE) {
          const isKeptListOutOfDate = await rereadLockAfterRefusal();
          if (isKeptListOutOfDate) return { ok: false, errorMessage: words.listChanged };
        }
        const copy = { ...words.saveRefusals, [PRIZES_LOCKED_CODE]: lockedMessage };
        return {
          ok: false,
          errorMessage: errorMessageFor(code, copy, words.saveFallback, language),
        };
      }
      if (isCorrectionsOnly) {
        const answer = (await response.json().catch(() => null)) as {
          prizes?: StoredPrize[];
        } | null;
        if (Array.isArray(answer?.prizes)) {
          const savedPrizeRows = answer.prizes.map(rowOfStoredPrize);
          setRows(savedPrizeRows);
          setSavedRows(savedPrizeRows);
        } else {
          await loadPrizes();
        }
        return { ok: true };
      }
      setRows(sentRows);
      setSavedRows(sentRows);
      await loadPrizes();
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: words.networkFailed };
    }
  };

  const savePrizes = async (): Promise<CompetitionPartSaveResult> => {
    const sentRows = rows.filter((row) => !isBlankPrize(row));
    if (sentRows.some((row) => row.title.trim() === "")) {
      return { ok: false, errorMessage: words.titleMissing };
    }
    if (sentRows.some((row) => row.cashAmount.trim() === "" && !row.isCertificate)) {
      return { ok: false, errorMessage: words.rewardMissing };
    }
    const prizes = sentRows.map((row) => ({
      ...(isCorrectionsOnly && row.id !== null ? { id: row.id } : {}),
      rankLabel: row.rankLabel.trim() || null,
      title: row.title.trim(),
      cashAmount: row.cashAmount.trim() ? Number(row.cashAmount) : null,
      isCertificate: row.isCertificate,
      description: row.description.trim() || null,
    }));
    return sendPrizes(sentRows, prizes, editedAt);
  };

  const hasFloorViolation = rows.some((row) => floorMessageOf(row, language) !== null);

  useCompetitionEditorPart(
    `prizes:${categoryId}`,
    isDirty,
    savePrizes,
    isOnlyCabang ? words.partLabel : words.partLabelOfBranch(categoryTitle),
    isCorrectionsOnly && hasFloorViolation,
  );

  // The Hadiah row of the cabang names the section and its hint, so this part draws only the
  // prizes.
  if (isLoading) {
    return (
      <div className="stack-sm" aria-label={words.loadingName}>
        <Skeleton variant="block" />
        <p className="muted-copy">{words.loadingLine}</p>
      </div>
    );
  }
  if (!hasLoaded) {
    return <Feedback tone="error">{describePartLoadFailure("prizes", language)}</Feedback>;
  }
  const latestReadFailure = latestReadFailed ? (
    <Feedback tone="error">{describePartLoadFailure("prizes", language)}</Feedback>
  ) : null;
  if (isLocked && !isCorrectionsOnly) {
    return (
      <div className="stack-sm">
        {latestReadFailure}
        {savedRows.length > 0 ? (
          <ReadOnlyPrizeList prizes={savedRows} />
        ) : (
          <p className="muted-copy">{words.empty}</p>
        )}
      </div>
    );
  }
  return (
    <div className="stack-md">
      {latestReadFailure}
      {/* The + sits at the top right of the list, as on every list of the editor. */}
      <div className="list-editor-add">
        <IconButton
          type="button"
          variant="outline"
          icon="plus"
          label={words.addName}
          onClick={() => setRows((prev) => [...prev, emptyRow()])}
        />
      </div>
      {rows.map((row, index) => {
        const isStoredPrizeInCorrection = isCorrectionsOnly && row.id !== null;
        const floorMessage = isCorrectionsOnly ? floorMessageOf(row, language) : null;
        const floorMessageId = `prize-cash-${categoryId}-${index}-error`;
        return (
          <div key={index} className="edit-prize-entry">
            <span className="edit-number-mark" aria-hidden="true">
              {index + 1}
            </span>
            <div className="edit-prize-fields">
              <div className="form-field">
                <FormLabel htmlFor={`prize-rank-${categoryId}-${index}`}>
                  {words.rankLabel}
                </FormLabel>
                <FormInput
                  id={`prize-rank-${categoryId}-${index}`}
                  value={row.rankLabel}
                  maxLength={80}
                  disabled={isStoredPrizeInCorrection}
                  onChange={(event) => updateRow(index, { rankLabel: event.target.value })}
                />
              </div>
              <div className="form-field">
                <FormLabel htmlFor={`prize-title-${categoryId}-${index}`} required>
                  {words.nameLabel}
                </FormLabel>
                <FormInput
                  id={`prize-title-${categoryId}-${index}`}
                  value={row.title}
                  maxLength={160}
                  onChange={(event) => updateRow(index, { title: event.target.value })}
                />
              </div>
              <div className="form-field">
                <FormLabel
                  htmlFor={`prize-cash-${categoryId}-${index}`}
                  required={!row.isCertificate}
                >
                  {words.cashLabel}
                </FormLabel>
                <FormInput
                  id={`prize-cash-${categoryId}-${index}`}
                  type="number"
                  min={0}
                  value={row.cashAmount}
                  aria-invalid={floorMessage ? true : undefined}
                  aria-describedby={floorMessage ? floorMessageId : undefined}
                  onChange={(event) => updateRow(index, { cashAmount: event.target.value })}
                />
                {floorMessage ? <FormError id={floorMessageId}>{floorMessage}</FormError> : null}
              </div>
              <div className="form-field edit-prize-certificate">
                <CheckboxField
                  id={`prize-cert-${categoryId}-${index}`}
                  checked={row.isCertificate}
                  disabled={isStoredPrizeInCorrection}
                  onChange={(event) => updateRow(index, { isCertificate: event.target.checked })}
                >
                  {words.certificateCheckbox}
                </CheckboxField>
              </div>
              <div className="form-field edit-prize-description">
                <FormLabel htmlFor={`prize-desc-${categoryId}-${index}`}>
                  {words.descriptionLabel}
                </FormLabel>
                <FormTextarea
                  id={`prize-desc-${categoryId}-${index}`}
                  rows={2}
                  value={row.description}
                  maxLength={1000}
                  disabled={isStoredPrizeInCorrection}
                  onChange={(event) => updateRow(index, { description: event.target.value })}
                />
              </div>
            </div>
            {isCorrectionsOnly ? null : (
              <IconButton
                icon="trash"
                label={words.deleteName(index + 1)}
                variant="outline"
                className="remove-row-button"
                onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
              />
            )}
          </div>
        );
      })}
    </div>
  );
};
