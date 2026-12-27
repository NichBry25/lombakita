"use client";

import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button } from "@/components/ui";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import {
  getCompetitionParticipationStateLabel,
  type CompetitionParticipationState,
} from "@/lib/competitions/competition-participation";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";
import { PUBLISH_WORDS } from "@/lib/language/words/publish-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

type ParticipationDecision = "cancel" | "proceed";

const FROZEN_REASON_ID = "cabang-participation-frozen-reason";

type DecisionWords = (typeof ORGANIZER_COMPETITION_PAGE_WORDS)["id"]["decision"];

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
  words: DecisionWords,
): string => {
  if (isOnlyCabang) {
    return decision === "proceed" ? words.competitionProceeded : words.competitionCanceled;
  }
  if (decision === "proceed") return words.branchProceeded;
  return competitionCancelled ? words.lastBranchCanceled : words.branchCanceled;
};

export function CabangParticipationPanel({
  institutionSlug,
  competitionId,
  categoryId,
  categoryTitle,
  summary,
  isFrozen,
  isOnlyCabang,
  expectedUserId,
}: {
  institutionSlug: string;
  competitionId: string;
  categoryId: string;
  categoryTitle: string;
  summary: ParticipationSummaryView;
  isFrozen: boolean;
  // The competition holds this one cabang, so every text speaks of the competition.
  isOnlyCabang: boolean;
  expectedUserId: string;
}) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const language = useLanguage();
  const pageWords = useWords(ORGANIZER_COMPETITION_PAGE_WORDS);
  const words = pageWords.decision;
  const { entries } = pageWords;
  const cancelButtonText = isOnlyCabang
    ? entries.cancelCompetitionButton
    : entries.cancelBranchButton;
  const { frozenMessage } = useWords(PUBLISH_WORDS);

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
          message: errorMessageFor(code, words.refusals, words.failed, language),
        };
      }
      const competitionCancelled = await readCompetitionCancelled(response);
      addToast({
        type: "success",
        message: successToastFor(decision, competitionCancelled, isOnlyCabang, words),
      });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: pageWords.networkFailed };
    }
  };

  const confirmProceed = () => {
    openModal({
      title: isOnlyCabang ? words.proceedDialog.title : words.proceedBranchDialog.title,
      body: isOnlyCabang ? words.proceedDialog.body : words.proceedBranchDialog.body(categoryTitle),
      actions: [
        { label: pageWords.goBack },
        {
          label: entries.proceedButton,
          variant: "primary",
          onClick: () => requestDecision("proceed"),
        },
      ],
    });
  };

  const confirmCancel = () => {
    openModal({
      title: isOnlyCabang ? words.cancelDialog.title : words.cancelBranchDialog.title,
      body: isOnlyCabang ? words.cancelDialog.body : words.cancelBranchDialog.body(categoryTitle),
      alert: true,
      actions: [
        { label: pageWords.goBack },
        {
          label: cancelButtonText,
          variant: "primary",
          tone: "danger",
          onClick: () => requestDecision("cancel"),
        },
      ],
    });
  };

  const canAct = summary.canCancel || summary.canConfirmProceed;
  const frozenReasonId = isFrozen ? FROZEN_REASON_ID : undefined;

  return (
    <section className="decision-block participation-decision">
      <div className="decision-block-text">
        <h2>{getCompetitionParticipationStateLabel(summary.state, language)}</h2>
        <p className="decision-block-count">
          <span className="data-text">{entries.count(summary.participantEntryCount)}</span>{" "}
          {entries.ofMinimum(summary.minimumParticipantEntries)}
        </p>
        <p>{entries.countingRule}</p>
        {isFrozen && canAct ? <p id={FROZEN_REASON_ID}>{frozenMessage}</p> : null}
      </div>
      {canAct ? (
        <div className="decision-block-actions">
          {summary.canConfirmProceed ? (
            <Button
              variant="primary"
              disabled={isFrozen}
              aria-describedby={frozenReasonId}
              onClick={confirmProceed}
            >
              {entries.proceedButton}
            </Button>
          ) : null}
          {summary.canCancel ? (
            <Button
              variant="outline"
              tone="danger"
              disabled={isFrozen}
              aria-describedby={frozenReasonId}
              onClick={confirmCancel}
            >
              {cancelButtonText}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
