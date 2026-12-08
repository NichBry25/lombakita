"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckboxField,
  Feedback,
  FormInput,
  FormLabel,
  FormTextarea,
  Icon,
  IconButton,
  Skeleton,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import {
  DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { formatRupiah } from "@/lib/finance/payment-display";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

const PRIZES_LOCKED_CODE = "competition_prizes_locked_after_publish";

const SAVE_ERROR_COPY: Partial<Record<string, string>> = {
  forbidden: "Anda tidak memiliki akses ke kompetisi institusi ini.",
  competition_prizes_invalid_payload:
    "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  competition_prizes_invalid_value: "Periksa data hadiah lalu coba lagi.",
  [PRIZES_LOCKED_CODE]: PUBLISH_LOCK_REASONS.prizes,
  competition_prizes_held_by_registrations: DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
};

const SAVE_FALLBACK = "Gagal menyimpan hadiah. Coba lagi.";

type PrizeRow = {
  rankLabel: string;
  title: string;
  cashAmount: string;
  isCertificate: boolean;
  description: string;
};

type PrizesResponse = {
  prizes: Array<{
    rankLabel: string | null;
    title: string;
    cashAmount: string | null;
    isCertificate: boolean;
    description: string | null;
  }>;
  locked?: boolean;
};

const emptyRow = (): PrizeRow => ({
  rankLabel: "",
  title: "",
  cashAmount: "",
  isCertificate: false,
  description: "",
});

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

const cashOf = (prize: PrizeRow): number | null => {
  const amount = parseFloat(prize.cashAmount);
  return amount > 0 ? amount : null;
};

// One row per prize after publishing: its rank, its name over its note, the cash at the right.
const ReadOnlyPrizeList = ({ prizes }: { prizes: PrizeRow[] }) => (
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
            {cash !== null ? <strong>{formatRupiah(cash, "IDR")}</strong> : null}
            {prize.isCertificate ? <span className="status-badge">Sertifikat</span> : null}
          </span>
        </li>
      );
    })}
  </ul>
);

export const CompetitionPrizesEditor = ({
  competitionId,
  expectedUserId,
  categoryId,
  categoryTitle,
  isOnlyCabang = false,
}: {
  competitionId: string;
  expectedUserId: string;
  categoryId: string;
  categoryTitle: string;
  isOnlyCabang?: boolean;
}) => {
  const { addToast } = useToast();
  const [rows, setRows] = useState<PrizeRow[]>([]);
  const [savedRows, setSavedRows] = useState<PrizeRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLocked, setIsLocked] = useState(false);

  const loadPrizes = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(
        `/api/v1/competitions/${competitionId}/prizes?categoryId=${encodeURIComponent(categoryId)}`,
        {
          cache: "no-store",
          credentials: "include",
        },
      );
      if (!response.ok) {
        addToast({ type: "error", message: "Gagal memuat hadiah." });
        return;
      }
      const { prizes, locked } = (await response.json()) as PrizesResponse;
      const loadedRows = prizes.map((prize) => ({
        rankLabel: prize.rankLabel ?? "",
        title: prize.title,
        cashAmount: prize.cashAmount ?? "",
        isCertificate: prize.isCertificate,
        description: prize.description ?? "",
      }));
      setRows(loadedRows);
      setSavedRows(loadedRows);
      setIsLocked(locked !== false);
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: "Gagal memuat hadiah." });
    } finally {
      setIsLoading(false);
    }
  }, [competitionId, categoryId, addToast]);

  useEffect(() => {
    void loadPrizes();
  }, [loadPrizes]);

  const updateRow = (index: number, patch: Partial<PrizeRow>) => {
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const isDirty = !prizeRowsEqual(rows, savedRows);

  const savePrizes = async (): Promise<CompetitionPartSaveResult> => {
    const sentRows = rows.filter((row) => !isBlankPrize(row));
    if (sentRows.some((row) => row.title.trim() === "")) {
      return {
        ok: false,
        errorMessage: "Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki judul.",
      };
    }
    if (sentRows.some((row) => row.cashAmount.trim() === "" && !row.isCertificate)) {
      return {
        ok: false,
        errorMessage:
          "Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki nominal tunai atau sertifikat.",
      };
    }
    const prizes = sentRows.map((row) => ({
      rankLabel: row.rankLabel.trim() || null,
      title: row.title.trim(),
      cashAmount: row.cashAmount.trim() ? Number(row.cashAmount) : null,
      isCertificate: row.isCertificate,
      description: row.description.trim() || null,
    }));

    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/prizes`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ categoryId, prizes }),
        },
      );
      if (!response.ok) {
        const code = await readErrorCode(response);
        if (code === PRIZES_LOCKED_CODE) await loadPrizes();
        return { ok: false, errorMessage: errorMessageFor(code, SAVE_ERROR_COPY, SAVE_FALLBACK) };
      }
      setRows(sentRows);
      setSavedRows(sentRows);
      await loadPrizes();
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: "Gagal menyimpan hadiah karena gangguan koneksi." };
    }
  };

  useCompetitionEditorPart(
    `prizes:${categoryId}`,
    isDirty,
    savePrizes,
    isOnlyCabang ? "Hadiah" : `Hadiah cabang ${categoryTitle}`,
  );

  // The Hadiah row of the cabang names the section and its hint, so this part draws only the
  // prizes.
  if (isLoading) {
    return (
      <div className="stack-sm" aria-label="Memuat hadiah">
        <Skeleton variant="block" />
        <p className="muted-copy">Memuat hadiah…</p>
      </div>
    );
  }
  if (!hasLoaded) {
    return <Feedback tone="error">{describePartLoadFailure("prizes")}</Feedback>;
  }
  if (isLocked) {
    return (
      <div className="stack-sm">
        {savedRows.length > 0 ? (
          <ReadOnlyPrizeList prizes={savedRows} />
        ) : (
          <p className="muted-copy">Belum ada hadiah.</p>
        )}
        <p className="form-lock-line">
          <Icon name="lock" size="sm" aria-hidden="true" />
          {PUBLISH_LOCK_REASONS.prizes}
        </p>
      </div>
    );
  }
  return (
    <div className="stack-md">
      {rows.map((row, index) => (
        <div key={index} className="edit-prize-entry">
          <span className="edit-number-mark" aria-hidden="true">
            {index + 1}
          </span>
          <div className="edit-prize-fields">
            <div className="form-field">
              <FormLabel htmlFor={`prize-rank-${categoryId}-${index}`}>
                Tingkat (mis. Juara 1)
              </FormLabel>
              <FormInput
                id={`prize-rank-${categoryId}-${index}`}
                value={row.rankLabel}
                maxLength={80}
                onChange={(event) => updateRow(index, { rankLabel: event.target.value })}
              />
            </div>
            <div className="form-field">
              <FormLabel htmlFor={`prize-title-${categoryId}-${index}`} required>
                Nama hadiah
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
                Nominal tunai (Rp)
              </FormLabel>
              <FormInput
                id={`prize-cash-${categoryId}-${index}`}
                type="number"
                min={0}
                value={row.cashAmount}
                onChange={(event) => updateRow(index, { cashAmount: event.target.value })}
              />
            </div>
            <div className="form-field edit-prize-certificate">
              <CheckboxField
                id={`prize-cert-${categoryId}-${index}`}
                checked={row.isCertificate}
                onChange={(event) => updateRow(index, { isCertificate: event.target.checked })}
              >
                Termasuk sertifikat
              </CheckboxField>
            </div>
            <div className="form-field edit-prize-description">
              <FormLabel htmlFor={`prize-desc-${categoryId}-${index}`}>Deskripsi</FormLabel>
              <FormTextarea
                id={`prize-desc-${categoryId}-${index}`}
                rows={2}
                value={row.description}
                maxLength={1000}
                onChange={(event) => updateRow(index, { description: event.target.value })}
              />
            </div>
          </div>
          <IconButton
            icon="trash"
            label={`Hapus hadiah ${index + 1}`}
            variant="outline"
            className="remove-row-button"
            onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
          />
        </div>
      ))}
      <div className="cluster">
        <IconButton
          type="button"
          variant="outline"
          icon="plus"
          label="Tambah hadiah"
          onClick={() => setRows((prev) => [...prev, emptyRow()])}
        />
      </div>
    </div>
  );
};
