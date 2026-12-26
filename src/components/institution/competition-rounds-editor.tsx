"use client";

import { useCallback, useContext, useEffect, useState } from "react";
import { Feedback } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  CompetitionScheduleContext,
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import {
  LinimasaEditorCard,
  type StageRow,
} from "@/components/institution/competition-linimasa-editor";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON } from "@/lib/competitions/publish-locks";

const SAVE_ERROR_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  forbidden: "Anda tidak memiliki akses ke lomba institusi ini.",
  competition_rounds_invalid_payload:
    "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  competition_rounds_invalid_value:
    "Periksa data tahapan lalu coba lagi. Tanggal selesai tidak boleh sebelum tanggal mulai.",
  competition_rounds_outside_schedule:
    "Periksa tanggal tahapan. Setiap tahapan harus berada di antara Pendaftaran tutup dan Acara berakhir.",
  competition_public_edit_blocked_trust_removed: PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
};

const SAVE_FALLBACK = "Gagal menyimpan tahapan. Coba lagi.";

type RoundRow = StageRow;

type RoundsResponse = {
  rounds: Array<{
    title: string;
    platformLabel: string | null;
    startsAt: string | null;
    endsAt: string | null;
    description: string | null;
  }>;
};

// ISO instant → local datetime-local input value.
const toLocalInputValue = (iso: string | null): string => {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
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

  const loadRounds = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/rounds`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        addToast({ type: "error", message: "Gagal memuat tahapan." });
        return;
      }
      const { rounds } = (await response.json()) as RoundsResponse;
      const loadedRows = rounds.map((round) => ({
        key: nextStageKey(),
        title: round.title,
        platformLabel: round.platformLabel ?? "",
        startsAt: toLocalInputValue(round.startsAt),
        endsAt: toLocalInputValue(round.endsAt),
        description: round.description ?? "",
      }));
      setRows(loadedRows);
      setSavedRows(loadedRows);
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: "Gagal memuat tahapan." });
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

  const saveRounds = async (): Promise<CompetitionPartSaveResult> => {
    const sentRows = rows.filter((row) => !isBlankRound(row));
    if (sentRows.some((row) => row.title.trim() === "")) {
      return {
        ok: false,
        errorMessage: "Periksa data tahapan lalu coba lagi. Setiap tahapan wajib memiliki judul.",
      };
    }
    const rounds = sentRows.map((row) => ({
      title: row.title.trim(),
      platformLabel: row.platformLabel.trim() || null,
      startsAt: toIsoOrNull(row.startsAt),
      endsAt: toIsoOrNull(row.endsAt),
      description: row.description.trim() || null,
    }));

    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/rounds`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ rounds }),
        },
      );
      if (!response.ok) {
        const code = await readErrorCode(response);
        return { ok: false, errorMessage: errorMessageFor(code, SAVE_ERROR_COPY, SAVE_FALLBACK) };
      }
      setRows(sentRows);
      setSavedRows(sentRows);
      await loadRounds();
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: "Gagal menyimpan tahapan karena gangguan koneksi." };
    }
  };

  useCompetitionEditorPart("rounds", isDirty, saveRounds);

  const stageStatus = isLoading ? (
    <p className="muted-copy">Memuat tahapan…</p>
  ) : !hasLoaded ? (
    <Feedback tone="error">{describePartLoadFailure("rounds", "id")}</Feedback>
  ) : null;

  return (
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
  );
};
