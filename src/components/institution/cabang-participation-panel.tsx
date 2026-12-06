"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import {
  getCompetitionParticipationStateLabel,
  type CompetitionParticipationState,
} from "@/lib/competitions/competition-participation";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

type ParticipationDecision = "cancel" | "proceed";

const INVALID_PAYLOAD_MESSAGE =
  "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.";

export const PARTICIPATION_DECISION_REFUSAL_COPY: Partial<Record<string, string>> = {
  competition_not_found: "Kompetisi tidak ditemukan.",
  forbidden: "Hanya pemilik institusi yang dapat memutuskan kelanjutan kompetisi.",
  competition_already_cancelled: "Kompetisi ini sudah dibatalkan.",
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_invalid_payload: INVALID_PAYLOAD_MESSAGE,
  competition_participation_decision_unavailable:
    "Keputusan kelanjutan belum tersedia atau sudah diambil. Muat ulang halaman lalu coba lagi.",
  competition_participation_not_configured:
    "Kompetisi ini tidak memiliki syarat minimum peserta, jadi tidak perlu keputusan kelanjutan.",
};

export const PARTICIPATION_DECISION_REFUSAL_FALLBACK = "Keputusan gagal disimpan. Coba lagi.";

const FROZEN_REASON_ID = "cabang-participation-frozen-reason";

const PROCEED_TOAST = "Cabang dikonfirmasi tetap berjalan.";
const CANCEL_TOAST = "Cabang dibatalkan.";
const CANCEL_LAST_CABANG_TOAST =
  "Cabang dibatalkan. Semua cabang sudah dibatalkan, jadi lomba ikut dibatalkan.";
const ONLY_CABANG_PROCEED_TOAST = "Lomba dikonfirmasi tetap berjalan.";
const ONLY_CABANG_CANCEL_TOAST = "Lomba dibatalkan.";

type ParticipationSummaryView = {
  minimumParticipantEntries: number;
  participantEntryCount: number;
  state: CompetitionParticipationState;
  canCancel: boolean;
  canConfirmProceed: boolean;
};

const readCompetitionCancelled = async (response: Response): Promise<boolean> => {
  try {
    const body = (await response.json()) as { competitionCancelled?: unknown };
    return body.competitionCancelled === true;
  } catch {
    return false;
  }
};

const successToastFor = (
  decision: ParticipationDecision,
  competitionCancelled: boolean,
  isOnlyCabang: boolean,
): string => {
  if (isOnlyCabang) {
    return decision === "proceed" ? ONLY_CABANG_PROCEED_TOAST : ONLY_CABANG_CANCEL_TOAST;
  }
  if (decision === "proceed") return PROCEED_TOAST;
  return competitionCancelled ? CANCEL_LAST_CABANG_TOAST : CANCEL_TOAST;
};

export function CabangParticipationPanel({
  institutionSlug,
  competitionId,
  categoryId,
  categoryTitle,
  summary,
  canDecide,
  isFrozen,
  isOnlyCabang,
  expectedUserId,
}: {
  institutionSlug: string;
  competitionId: string;
  categoryId: string;
  categoryTitle: string;
  summary: ParticipationSummaryView;
  canDecide: boolean;
  isFrozen: boolean;
  // The competition holds this one cabang, so every text speaks of the competition.
  isOnlyCabang: boolean;
  expectedUserId: string;
}) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();

  const requestDecision = async (decision: ParticipationDecision): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/participation-decision`;
    try {
      const response = await sessionFetch(expectedUserId, url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, categoryId }),
      });
      if (!response.ok) {
        const code = await readErrorCode(response);
        return {
          ok: false,
          message: errorMessageFor(
            code,
            PARTICIPATION_DECISION_REFUSAL_COPY,
            PARTICIPATION_DECISION_REFUSAL_FALLBACK,
          ),
        };
      }
      const competitionCancelled = await readCompetitionCancelled(response);
      addToast({
        type: "success",
        message: successToastFor(decision, competitionCancelled, isOnlyCabang),
      });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: NETWORK_ERROR_MESSAGE };
    }
  };

  const confirmProceed = () => {
    openModal({
      title: isOnlyCabang ? "Tetap jalankan lomba ini?" : "Tetap jalankan cabang ini?",
      body: isOnlyCabang
        ? "Lomba ini dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, lomba ini tidak dapat dibatalkan karena kekurangan peserta."
        : `Cabang ${categoryTitle} dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, cabang ini tidak dapat dibatalkan karena kekurangan peserta.`,
      actions: [
        { label: "Batal" },
        { label: "Tetap jalankan", variant: "primary", onClick: () => requestDecision("proceed") },
      ],
    });
  };

  const confirmCancel = () => {
    openModal({
      title: isOnlyCabang ? "Batalkan lomba ini?" : "Batalkan cabang ini?",
      body: isOnlyCabang
        ? "Minimum peserta lomba ini belum tercapai. Semua pendaftaran aktif dibatalkan dan peserta diberi tahu. Tindakan ini tidak dapat dibatalkan."
        : `Minimum peserta cabang ${categoryTitle} belum tercapai. Semua pendaftaran aktif di cabang ini dibatalkan dan peserta diberi tahu. Cabang lain tetap berjalan. Tindakan ini tidak dapat dibatalkan.`,
      alert: true,
      actions: [
        { label: "Kembali" },
        { label: "Batalkan", variant: "primary", onClick: () => requestDecision("cancel") },
      ],
    });
  };

  const canAct = summary.canCancel || summary.canConfirmProceed;
  const frozenReasonId = isFrozen ? FROZEN_REASON_ID : undefined;

  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>{getCompetitionParticipationStateLabel(summary.state)}</h2>
        </div>
      </div>
      <p className="data-text">
        {summary.participantEntryCount.toLocaleString("id-ID")} dari{" "}
        {summary.minimumParticipantEntries.toLocaleString("id-ID")} pendaftaran
      </p>
      <p className="form-help">
        Satu peserta individu atau satu tim dihitung sebagai satu pendaftaran.
      </p>
      {canDecide && canAct ? (
        <div className="record-actions">
          {summary.canConfirmProceed ? (
            <Button
              variant="primary"
              disabled={isFrozen}
              aria-describedby={frozenReasonId}
              onClick={confirmProceed}
            >
              Tetap jalankan
            </Button>
          ) : null}
          {summary.canCancel ? (
            <Button
              variant="outline"
              disabled={isFrozen}
              aria-describedby={frozenReasonId}
              onClick={confirmCancel}
            >
              Batalkan
            </Button>
          ) : null}
        </div>
      ) : null}
      {isFrozen && canDecide && canAct ? (
        <p className="form-field-aside" id={FROZEN_REASON_ID}>
          {ORGANIZER_COMPETITION_FROZEN_MESSAGE}
        </p>
      ) : null}
      {!canDecide && summary.state === "decision_due" ? (
        <p className="form-help">
          {isOnlyCabang
            ? "Hanya pemilik institusi yang dapat memilih untuk tetap menjalankan atau membatalkan lomba."
            : "Hanya pemilik institusi yang dapat memilih untuk tetap menjalankan atau membatalkan cabang."}
        </p>
      ) : null}
    </section>
  );
}
