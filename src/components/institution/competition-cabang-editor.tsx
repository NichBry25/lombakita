"use client";

import { useCallback, useEffect, useState } from "react";
import { Feedback, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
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
import { RepostCategoriesSection } from "@/components/reposts/repost-categories-section";
import {
  RepostTextField,
  type RepostFieldErrors,
} from "@/components/reposts/repost-field-controls";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { categoryFieldKey, REPOST_CATEGORY_FIELD_LABELS } from "@/lib/reposts/repost-field-labels";
import { sessionFetch } from "@/lib/session/session-fetch";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";

type CategoriesAnswer = { categories: HostedCategoryResponse[]; locked: boolean };

const SAVE_FALLBACK = "Cabang lomba gagal disimpan. Coba lagi.";
const PART_LABEL = "Cabang lomba";
const SAVE_PRIZES_FIRST_LINE = "Simpan cabang ini dulu untuk mengisi hadiahnya.";

const requestKeyOf = (values: readonly HostedCabangValues[]): string =>
  JSON.stringify(toHostedCategoriesRequestBody(values));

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

type CabangExtraFieldsProps = {
  competitionId: string;
  expectedUserId: string;
  cabang: HostedCabangValues;
  position: number;
  errors: RepostFieldErrors;
  locked: boolean;
  onChange: (patch: Partial<HostedCabangValues>) => void;
};

function CabangExtraFields({
  competitionId,
  expectedUserId,
  cabang,
  position,
  errors,
  locked,
  onChange,
}: CabangExtraFieldsProps) {
  const resultKey = categoryFieldKey(position, "resultAnnouncement");
  return (
    <>
      <div className="form-grid">
        <RepostTextField
          errorKey={categoryFieldKey(position, "minimumParticipantEntries")}
          errors={errors}
          label={REPOST_CATEGORY_FIELD_LABELS.minimumParticipantEntries}
          value={cabang.minimumParticipantEntries}
          onChange={(minimumParticipantEntries) => onChange({ minimumParticipantEntries })}
          type="number"
          inputMode="numeric"
          help="Kosongkan bila tidak ada minimum. Satu peserta individu atau satu tim dihitung satu pendaftaran."
          disabled={locked}
        />
        <RepostTextField
          errorKey={resultKey}
          errors={errors}
          label={REPOST_CATEGORY_FIELD_LABELS.resultAnnouncement}
          value={cabang.resultAnnouncementDate}
          onChange={(resultAnnouncementDate) => onChange({ resultAnnouncementDate })}
          type="date"
          required
        />
        <RepostTextField
          errorKey={`${resultKey}-time`}
          errors={errors}
          label="Jam pengumuman"
          value={cabang.resultAnnouncementTime}
          onChange={(resultAnnouncementTime) => onChange({ resultAnnouncementTime })}
          type="time"
          help="Kosongkan bila hanya tanggal yang disebutkan."
        />
      </div>
      {cabang.id === null ? (
        <p className="form-help">{SAVE_PRIZES_FIRST_LINE}</p>
      ) : (
        <CompetitionPrizesEditor
          competitionId={competitionId}
          expectedUserId={expectedUserId}
          categoryId={cabang.id}
          categoryTitle={cabang.title}
        />
      )}
    </>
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
  const [today] = useState(() => formatWibDateStamp(new Date()));
  const [values, setValues] = useState<HostedCabangValues[]>([]);
  const [savedKey, setSavedKey] = useState("");
  const [errors, setErrors] = useState<RepostFieldErrors>({});
  const [locked, setLocked] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const categoriesUrl = `/api/v1/competitions/${competitionId}/categories`;

  const loadCabang = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(categoriesUrl, { cache: "no-store", credentials: "include" });
      if (!response.ok) {
        addToast({ type: "error", message: describePartLoadFailure("cabang") });
        return;
      }
      const answer = (await response.json()) as CategoriesAnswer;
      const loaded = answer.categories.map(fromHostedCategoryResponse);
      setValues(loaded);
      setSavedKey(requestKeyOf(loaded));
      setLocked(answer.locked);
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: describePartLoadFailure("cabang") });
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

  const changeStructure = (next: HostedCabangValues[]) => {
    setValues(next);
    setErrors({});
  };

  const saveCabang = async (): Promise<CompetitionPartSaveResult> => {
    const shown = values;
    try {
      const response = await sessionFetch(
        expectedUserId,
        categoriesUrl,
        jsonRequest("PUT", toHostedCategoriesRequestBody(shown)),
      );
      if (!response.ok) {
        const refusal = await toRefusal(response, SAVE_FALLBACK);
        setErrors(refusal.fieldErrors);
        return { ok: false, errorMessage: refusal.message };
      }
      const answer = (await response.json()) as CategoriesAnswer;
      const saved = valuesWithShownKeys(shown, answer.categories);
      setValues(saved);
      setSavedKey(requestKeyOf(saved));
      setLocked(answer.locked);
      setErrors({});
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: NETWORK_ERROR_MESSAGE };
    }
  };

  useCompetitionEditorPart("cabang", isDirty, saveCabang, PART_LABEL);

  if (isLoading) {
    return (
      <section className="content-section">
        <div className="stack-md" aria-label="Memuat cabang lomba">
          <Skeleton variant="title" />
          <Skeleton variant="media" />
        </div>
      </section>
    );
  }

  if (!hasLoaded) {
    return (
      <section className="content-section stack-md">
        <Feedback tone="error">{describePartLoadFailure("cabang")}</Feedback>
      </section>
    );
  }

  return (
    <RepostCategoriesSection
      kind="hosted"
      locked={locked}
      today={today}
      categories={values}
      errors={errors}
      newCategory={emptyHostedCabang}
      onStructureChange={changeStructure}
      onCategoryChange={changeCabang}
      extraFieldsOf={(cabang, position) => (
        <CabangExtraFields
          competitionId={competitionId}
          expectedUserId={expectedUserId}
          cabang={cabang}
          position={position}
          errors={errors}
          locked={locked}
          onChange={(patch) => changeCabang(position, patch)}
        />
      )}
    />
  );
};
