"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { Feedback, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  CompetitionTitleContext,
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import {
  emptyHostedCabang,
  fromHostedCategoryResponse,
  toHostedCategoriesRequestBody,
  type HostedCabangValues,
} from "@/components/institution/competition-cabang-values";
import { CompetitionPrizesEditor } from "@/components/institution/competition-prizes-editor";
import { HostedCabangSection } from "@/components/institution/competition-cabang-section";
import { type RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import { minimumEditMessageOf } from "@/lib/competitions/cabang-minimum-rule";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { sessionFetch } from "@/lib/session/session-fetch";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";

// An answer without minimumLowerableCategoryIds lists no cabang whose minimum can be lowered.
type CategoriesAnswer = {
  categories: HostedCategoryResponse[];
  locked: boolean;
  minimumLowerableCategoryIds?: string[];
};

type MinimumFacts = {
  storedMinimumById: ReadonlyMap<string, number | null>;
  lowerableIds: ReadonlySet<string>;
};

const NO_MINIMUM_FACTS: MinimumFacts = { storedMinimumById: new Map(), lowerableIds: new Set() };

const minimumFactsOf = (answer: CategoriesAnswer): MinimumFacts => ({
  storedMinimumById: new Map(
    answer.categories.map((category) => [category.id, category.minimumParticipantEntries]),
  ),
  lowerableIds: new Set(answer.minimumLowerableCategoryIds ?? []),
});

type CabangWording = {
  saveFallback: string;
  partLabel: string;
  savePrizesFirstLine: string;
  loadingLabel: string;
};

const SEVERAL_CABANG_WORDING: CabangWording = {
  saveFallback: "Cabang lomba gagal disimpan. Coba lagi.",
  partLabel: "Cabang lomba",
  savePrizesFirstLine: "Simpan cabang ini dulu untuk mengisi hadiahnya.",
  loadingLabel: "Memuat cabang lomba",
};

const ONLY_CABANG_WORDING: CabangWording = {
  saveFallback: "Detail lomba gagal disimpan. Coba lagi.",
  partLabel: "Detail lomba",
  savePrizesFirstLine: "Simpan detail lomba dulu untuk mengisi hadiahnya.",
  loadingLabel: "Memuat detail lomba",
};

const wordingFor = (cabangCount: number): CabangWording =>
  cabangCount === 1 ? ONLY_CABANG_WORDING : SEVERAL_CABANG_WORDING;

const requestKeyOf = (values: readonly HostedCabangValues[]): string =>
  JSON.stringify(toHostedCategoriesRequestBody(values));

// With one cabang the competition and the cabang are one thing to the organizer, so the cabang is
// saved under the competition's title and its own name is never typed.
const withCompetitionTitleWhenOnlyCabang = (
  values: readonly HostedCabangValues[],
  competitionTitle: string,
): HostedCabangValues[] =>
  values.length === 1
    ? values.map((cabang) => ({ ...cabang, title: competitionTitle }))
    : [...values];

// A card keeps its React key through a save, so none of them remounts and loses focus. A stored
// cabang keeps the key of the card with its id, and a cabang the answer adds takes the key of a
// card that had no id, in screen order.
const valuesWithShownKeys = (
  shown: readonly HostedCabangValues[],
  saved: readonly HostedCategoryResponse[],
): HostedCabangValues[] => {
  const keyById = new Map<string, string>();
  const keysOfUnsavedCards: string[] = [];
  for (const card of shown) {
    if (card.id === null) keysOfUnsavedCards.push(card.key);
    else keyById.set(card.id, card.key);
  }
  return saved.map((response) => {
    const values = fromHostedCategoryResponse(response);
    const shownKey = keyById.get(response.id) ?? keysOfUnsavedCards.shift();
    return shownKey === undefined ? values : { ...values, key: shownKey };
  });
};

type CabangPrizesProps = {
  competitionId: string;
  expectedUserId: string;
  cabang: HostedCabangValues;
  isOnlyCabang: boolean;
  savePrizesFirstLine: string;
  onLockReasonChange: (categoryId: string, reason: string | null) => void;
};

// A cabang gets prizes once it is stored, because a prize belongs to a stored cabang.
function CabangPrizes({
  competitionId,
  expectedUserId,
  cabang,
  isOnlyCabang,
  savePrizesFirstLine,
  onLockReasonChange,
}: CabangPrizesProps) {
  const categoryId = cabang.id;
  const reportLockReason = useCallback(
    (reason: string | null) => {
      if (categoryId !== null) onLockReasonChange(categoryId, reason);
    },
    [categoryId, onLockReasonChange],
  );
  if (cabang.id === null) return <p className="form-help">{savePrizesFirstLine}</p>;
  return (
    <CompetitionPrizesEditor
      competitionId={competitionId}
      expectedUserId={expectedUserId}
      categoryId={cabang.id}
      categoryTitle={cabang.title}
      isOnlyCabang={isOnlyCabang}
      onLockReasonChange={reportLockReason}
    />
  );
}

export const CompetitionCabangEditor = ({
  competitionId,
  expectedUserId,
}: {
  competitionId: string;
  expectedUserId: string;
}) => {
  const { addToast } = useToast();
  const competitionTitle = useContext(CompetitionTitleContext);
  const [values, setValues] = useState<HostedCabangValues[]>([]);
  const [savedKey, setSavedKey] = useState("");
  const [errors, setErrors] = useState<RepostFieldErrors>({});
  const [locked, setLocked] = useState(false);
  const [minimumFacts, setMinimumFacts] = useState<MinimumFacts>(NO_MINIMUM_FACTS);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  // Each stored cabang's prize lock reason, as its prizes editor reports it.
  const [prizeLockReasons, setPrizeLockReasons] = useState<Record<string, string | null>>({});
  const reportPrizeLockReason = useCallback((categoryId: string, reason: string | null) => {
    setPrizeLockReasons((previous) =>
      previous[categoryId] === reason ? previous : { ...previous, [categoryId]: reason },
    );
  }, []);
  const categoriesUrl = `/api/v1/competitions/${competitionId}/categories`;

  const loadCabang = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(categoriesUrl, { cache: "no-store", credentials: "include" });
      if (!response.ok) {
        addToast({ type: "error", message: describePartLoadFailure("cabang", "id") });
        return;
      }
      const answer = (await response.json()) as CategoriesAnswer;
      const loaded = answer.categories.map(fromHostedCategoryResponse);
      setValues(loaded);
      setSavedKey(requestKeyOf(loaded));
      setLocked(answer.locked);
      setMinimumFacts(minimumFactsOf(answer));
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: describePartLoadFailure("cabang", "id") });
    } finally {
      setIsLoading(false);
    }
  }, [categoriesUrl, addToast]);

  useEffect(() => {
    void loadCabang();
  }, [loadCabang]);

  const isDirty = hasLoaded && requestKeyOf(values) !== savedKey;

  const changeCabang = (position: number, patch: Partial<HostedCabangValues>) => {
    setValues((previous) =>
      previous.map((cabang, at) => (at === position ? { ...cabang, ...patch } : cabang)),
    );
  };

  // A second cabang makes the first one's name visible, so it starts as the competition's title.
  const changeStructure = (next: HostedCabangValues[]) => {
    const isSecondCabangAdded = values.length === 1 && next.length === 2;
    const [first, ...others] = next;
    const firstWithTitle =
      isSecondCabangAdded && first !== undefined && competitionTitle !== ""
        ? { ...first, title: competitionTitle }
        : first;
    setValues(firstWithTitle === undefined ? next : [firstWithTitle, ...others]);
    setErrors({});
  };

  const wording = wordingFor(values.length);

  const saveCabang = async (): Promise<CompetitionPartSaveResult> => {
    const shown = values;
    const sent = withCompetitionTitleWhenOnlyCabang(shown, competitionTitle);
    try {
      const response = await sessionFetch(
        expectedUserId,
        categoriesUrl,
        jsonRequest("PUT", toHostedCategoriesRequestBody(sent)),
      );
      if (!response.ok) {
        const refusal = await toRefusal(response, wordingFor(shown.length).saveFallback);
        setErrors(refusal.fieldErrors);
        return { ok: false, errorMessage: refusal.message };
      }
      const answer = (await response.json()) as CategoriesAnswer;
      const saved = valuesWithShownKeys(shown, answer.categories);
      setValues(saved);
      setSavedKey(requestKeyOf(saved));
      setLocked(answer.locked);
      setMinimumFacts(minimumFactsOf(answer));
      setErrors({});
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: NETWORK_ERROR_MESSAGE };
    }
  };

  const isMinimumLowerable = (cabang: HostedCabangValues): boolean =>
    cabang.id !== null && minimumFacts.lowerableIds.has(cabang.id);

  const minimumMessageOf = (cabang: HostedCabangValues): string | null => {
    if (!locked || cabang.id === null || !isMinimumLowerable(cabang)) return null;
    const storedMinimum = minimumFacts.storedMinimumById.get(cabang.id) ?? null;
    return minimumEditMessageOf(cabang.minimumParticipantEntries, storedMinimum);
  };

  const blocksSave = values.some((cabang) => minimumMessageOf(cabang) !== null);

  useCompetitionEditorPart("cabang", isDirty, saveCabang, wording.partLabel, blocksSave);

  if (isLoading) {
    return (
      <section className="content-section">
        <div className="stack-md" aria-label={wording.loadingLabel}>
          <Skeleton variant="title" />
          <Skeleton variant="media" />
        </div>
      </section>
    );
  }

  if (!hasLoaded) {
    return (
      <section className="content-section stack-md">
        <Feedback tone="error">{describePartLoadFailure("cabang", "id")}</Feedback>
      </section>
    );
  }

  return (
    <HostedCabangSection
      cabang={values}
      errors={errors}
      locked={locked}
      onCabangChange={changeCabang}
      onAdd={() => changeStructure([...values, emptyHostedCabang()])}
      onRemove={(position) => changeStructure(values.filter((_, at) => at !== position))}
      minimumOf={(cabang) => ({
        isLowerable: isMinimumLowerable(cabang),
        message: minimumMessageOf(cabang),
      })}
      prizesOf={(cabang) => (
        <CabangPrizes
          competitionId={competitionId}
          expectedUserId={expectedUserId}
          cabang={cabang}
          isOnlyCabang={values.length === 1}
          savePrizesFirstLine={wording.savePrizesFirstLine}
          onLockReasonChange={reportPrizeLockReason}
        />
      )}
      prizeLockReasonOf={(cabang) =>
        cabang.id === null ? null : (prizeLockReasons[cabang.id] ?? null)
      }
    />
  );
};
