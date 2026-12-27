"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Button,
  ButtonLink,
  EmptyState,
  Feedback,
  Icon,
  IconButton,
  IconButtonLink,
  InfoHint,
  Skeleton,
  TileHeader,
  usePageTransition,
} from "@/components/ui";
import { CompetitionTopicTile } from "@/components/institution/competition-topic-tile";
import { DetailLinimasa } from "@/app/competitions/[institutionSlug]/[slug]/detail-linimasa";
import {
  fixedDateLinimasaNodes,
  type LinimasaNode,
} from "@/app/competitions/[institutionSlug]/[slug]/linimasa-nodes";
import { CompetitionGuidelinesPanel } from "@/components/institution/competition-guidelines-panel";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { competitionFieldLabelIn } from "@/lib/competitions/fields";
import {
  competitionGuidelineTextIn,
  type CompetitionGuidelineCode,
} from "@/lib/competitions/competition-guidelines";
import {
  getCompetitionHeaderPillTone,
  getCompetitionStatusLabel,
} from "@/lib/competitions/status-labels";
import { resolveResultAnnouncement } from "@/lib/competitions/competition-phase";
import { useWithdrawalAvailability } from "@/components/competitions/use-withdrawal-availability";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";
import { PUBLISH_WORDS } from "@/lib/language/words/publish-words";
import { SERVICE_FEE_WORDS } from "@/lib/language/words/service-fee-words";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";
import { capitalizeFirst } from "@/lib/text/capitalize";
import {
  describePublishControl,
  getPublishBlockerReason,
  readConsentCarried,
  resolvePublishReasonHref,
  resolvePublishRefusalToastText,
} from "@/components/institution/competition-publish-messages";
import { WithdrawHostCheckButton } from "@/components/institution/withdraw-host-check-button";
import {
  CabangDashboardCard,
  type CabangDashboardCardView,
} from "@/components/institution/cabang-dashboard-card";
import {
  FeeRuleConsentBanner,
  type FeeConsentBannerView,
} from "@/components/institution/fee-rule-consent-banner";
import {
  feeConsentBodyOf,
  PaidPublishConsent,
  type GivenFeeConsent,
  type PaidCabang,
} from "@/components/institution/paid-publish-consent";
import type { CompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import {
  getCompetitionCancellationReasonLabel,
  getCompetitionParticipationStateLabel,
  type CompetitionParticipationState,
} from "@/lib/competitions/competition-participation";

type CompetitionStatus = "draft" | "published";
type CompetitionMode = "individual" | "team" | "both";

type Competition = {
  id: string;
  institutionId: string;
  slug: string;
  title: string;
  description: string;
  status: CompetitionStatus;
  mode: CompetitionMode | null;
  registrationStartAt: string | null;
  registrationEndAt: string | null;
  eventStartAt: string | null;
  eventEndAt: string | null;
  resultAnnouncementAt: string | null;
  minimumParticipantEntries: number | null;
  participationConfirmedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  publishedAt: string | null;
  frozenAt: string | null;
  dateCheckRequiredAt: string | null;
};

type ParticipationSummary = {
  minimumParticipantEntries: number | null;
  participationConfirmedAt: string | null;
  participantEntryCount: number;
  state: CompetitionParticipationState;
  canCancel: boolean;
  canConfirmProceed: boolean;
};

export type OrganizerFreezeNoticeView = {
  decisionDueAt: string;
  guidelineItem: CompetitionGuidelineCode | null;
  staffNote: string | null;
};

type PublishValidationFailure = {
  field: string;
  code: "missing" | "out_of_order" | "not_in_future";
  message: string;
};

const formatFailures = (
  failures: PublishValidationFailure[] | undefined,
  language: AppLanguage,
): string => {
  if (!failures || failures.length === 0) return "";
  return failures
    .map((f) => `${competitionFieldLabelIn(f.field, language)}: ${capitalizeFirst(f.message)}`)
    .join("; ");
};

type RefusalAction = "load" | "unpublish" | "decision" | "delete" | "showAgain";

const refusalCopyOf = (
  language: AppLanguage,
): Record<RefusalAction, Partial<Record<string, string>>> => {
  const { page, decision } = wordsIn(ORGANIZER_COMPETITION_PAGE_WORDS, language);
  const publish = wordsIn(PUBLISH_WORDS, language);
  return {
    load: page.loadRefusals,
    unpublish: publish.unpublishRefusals,
    decision: decision.refusals,
    delete: page.deleteRefusals,
    showAgain: publish.showAgainRefusals,
  };
};

const refusalFallbackOf = (language: AppLanguage): Record<RefusalAction, string> => {
  const { page, decision } = wordsIn(ORGANIZER_COMPETITION_PAGE_WORDS, language);
  const publish = wordsIn(PUBLISH_WORDS, language);
  return {
    load: page.loadFailed,
    unpublish: publish.unpublishFailed,
    decision: decision.failed,
    delete: page.deleteFailed,
    showAgain: publish.showAgainFailed,
  };
};

const extractError = async (
  response: Response,
): Promise<{
  code?: string;
  failures?: PublishValidationFailure[];
  pendingCompetitionTitle?: string;
}> => {
  try {
    const payload = (await response.json()) as {
      error?: {
        code?: string;
        details?: { failures?: PublishValidationFailure[]; pendingCompetitionTitle?: string };
      };
    };
    return {
      code: payload.error?.code,
      failures: payload.error?.details?.failures,
      pendingCompetitionTitle: payload.error?.details?.pendingCompetitionTitle,
    };
  } catch {
    return {};
  }
};

type ActionKind = "publish" | "unpublish";
type ParticipationDecision = "cancel" | "proceed";

const actionToastsOf = (language: AppLanguage): Record<ActionKind, string> => {
  const publish = wordsIn(PUBLISH_WORDS, language);
  return { publish: publish.published, unpublish: publish.unpublished };
};

export const InstitutionCompetitionDetailShell = ({
  institutionSlug,
  competitionId,
  expectedUserId,
  initialPublishReadiness,
  freezeNotice,
  feeConsentBanner,
  publicLinimasaNodes,
  primaryTopic,
  nowIso,
}: {
  institutionSlug: string;
  competitionId: string;
  // Rule 16: the rendered-for user id, sent as `X-Expected-User-Id` on every mutation from here.
  expectedUserId: string;
  initialPublishReadiness: CompetitionPublishReadiness;
  // Read on the server for the owner and staff only, so the staff note never rides the competition read.
  freezeNotice: OrganizerFreezeNoticeView | null;
  // A fee rule this lomba's institution has not yet agreed to; read on the server for owner and staff.
  feeConsentBanner?: FeeConsentBannerView | null;
  // The public page's Linimasa, rounds included; null for a competition with no public page yet.
  publicLinimasaNodes: LinimasaNode[] | null;
  primaryTopic: string | null;
  nowIso: string;
}) => {
  const { openModal } = useModal();
  const { addToast } = useToast();
  const { begin: beginPageTransition } = usePageTransition();
  const language = useLanguage();
  // The read takes its refusal language from this ref, so that a change of the page's language
  // does not read again over the fee approval the owner has ticked.
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);
  const pageWords = useWords(ORGANIZER_COMPETITION_PAGE_WORDS);
  const words = pageWords.page;
  const { entries, networkFailed } = pageWords;
  const publishWords = useWords(PUBLISH_WORDS);
  const feeWords = useWords(SERVICE_FEE_WORDS).publish;
  const [competition, setCompetition] = useState<Competition | null>(null);
  const [cabang, setCabang] = useState<CabangDashboardCardView[]>([]);
  const [withdrawalClosesAt, setWithdrawalClosesAt] = useState<string | null>(null);
  const [feeConsent, setFeeConsent] = useState<GivenFeeConsent | null>(null);
  const feeConsentGiven = feeConsent !== null;
  const [hasActiveRegistrations, setHasActiveRegistrations] = useState(false);
  const [participation, setParticipation] = useState<ParticipationSummary | null>(null);
  // Seeded from the page's server answer, then refreshed by every `load()` — the same request that
  // refreshes the competition refreshes what the server would say about publishing it.
  const [publishReadiness, setPublishReadiness] =
    useState<CompetitionPublishReadiness>(initialPublishReadiness);
  // Whether the readiness above came from a live read. A refetch that FAILS leaves the answer
  // UNKNOWN rather than stale — the same rule the edit shell applies (F5): the server is still the
  // authority, so the control stays offered and pressing it sends the attempt, whose refusal arrives
  // in the reader's language through `competition-publish-messages`. Holding the last known value would
  // disable the control on a reason nobody was shown.
  const [readinessIsKnown, setReadinessIsKnown] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  // Several lifecycle actions live side by side; the key records which one is running so only
  // that button spins while the rest stay locked.
  const [pendingAction, setPendingAction] = useState<ActionKind | null>(null);
  const isSubmitting = pendingAction !== null;
  const [isShowingAgain, setIsShowingAgain] = useState(false);

  const load = useCallback(async () => {
    setIsLoading(true);
    const response = await fetch(`/api/v1/competitions/${encodeURIComponent(competitionId)}`, {
      cache: "no-store",
      credentials: "include",
    });
    if (!response.ok) {
      const { code } = await extractError(response);
      addToast({
        type: "error",
        message: errorMessageFor(
          code,
          refusalCopyOf(languageRef.current).load,
          refusalFallbackOf(languageRef.current).load,
          languageRef.current,
        ),
      });
      // The read failed, so the readiness on screen is no longer an answer to anything. Drop it.
      setReadinessIsKnown(false);
      setIsLoading(false);
      return;
    }
    const data = (await response.json()) as {
      competition: Competition;
      cabang: CabangDashboardCardView[];
      withdrawalClosesAt: string | null;
      hasActiveRegistrations: boolean;
      participation: ParticipationSummary;
      publishReadiness?: CompetitionPublishReadiness;
    };
    setCompetition(data.competition);
    setCabang(data.cabang);
    setWithdrawalClosesAt(data.withdrawalClosesAt);
    setHasActiveRegistrations(data.hasActiveRegistrations);
    setParticipation(data.participation);
    if (data.publishReadiness) setPublishReadiness(data.publishReadiness);
    // Set on every successful read, whether or not the optional key came with it: the flag records
    // whether the last READ succeeded, not whether that read carried a new answer (the edit shell's
    // A6 rule, applied here at the point it is introduced).
    setReadinessIsKnown(true);
    setIsLoading(false);
  }, [competitionId, addToast]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  // Called before the loading and not-found returns below so the hook order stays stable. The
  // competition is absent on the first pass, which reads as "not started" and is never shown.
  const canWithdraw = useWithdrawalAvailability({
    eventStartAt: competition?.eventStartAt ?? null,
    registrationEndAt: withdrawalClosesAt,
    hasActiveRegistrations,
  });

  // DEC-0337: the account that presses publish agrees to the platform fee, so an owner or staff
  // member sees the consent on a paid draft.
  const paidCabang: PaidCabang[] = cabang.flatMap((card) =>
    card.isPaid && card.feeWaves.length > 0
      ? [{ id: card.id, title: card.title, waves: card.feeWaves }]
      : [],
  );
  const feeConsentIsRequired = competition?.status === "draft" && paidCabang.length > 0;
  const feeConsentIsMissing = feeConsentIsRequired && !feeConsentGiven;

  // Reports an outcome instead of toasting the refusal, so a pop-up can show it inside itself and
  // the page's own button can toast it.
  const requestAction = async (action: ActionKind): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/${action}`;
    const init: RequestInit =
      action === "publish"
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(
              feeConsentBodyOf(feeConsentIsRequired ? feeConsent : null, paidCabang),
            ),
          }
        : { method: "POST" };
    const response = await sessionFetch(expectedUserId, url, init);
    if (!response.ok) {
      const { code, failures, pendingCompetitionTitle } = await extractError(response);
      // A publish refusal is translated from its code, never relayed. The server's message is
      // written for a log; the person who pressed the button gets the reader's language.
      if (action === "publish") {
        return {
          ok: false,
          message: resolveSessionMismatchMessage(
            code,
            resolvePublishRefusalToastText(
              code,
              failures,
              pendingCompetitionTitle,
              cabang.length,
              language,
            ),
            language,
          ),
        };
      }
      const message = errorMessageFor(
        code,
        refusalCopyOf(language).unpublish,
        refusalFallbackOf(language).unpublish,
        language,
      );
      const failureText = formatFailures(failures, language);
      return { ok: false, message: failureText ? `${message} (${failureText})` : message };
    }
    // A 202 is the host check the press opened instead of publishing.
    const opensHostCheck = action === "publish" && response.status === 202;
    const successMessage = opensHostCheck
      ? publishWords.hostCheckSent
      : actionToastsOf(language)[action];
    addToast({ type: "success", message: successMessage });
    if (opensHostCheck && paidCabang.length > 0 && !(await readConsentCarried(response))) {
      addToast({ type: "info", message: publishWords.hostCheckSentWithoutConsent });
    }
    void load();
    return { ok: true };
  };

  const onAction = async (action: ActionKind) => {
    setPendingAction(action);
    const outcome = await requestAction(action);
    setPendingAction(null);
    if (!outcome.ok) addToast({ type: "error", message: outcome.message });
  };

  const requestShowAgain = async () => {
    setIsShowingAgain(true);
    try {
      const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/show-again`;
      const response = await sessionFetch(expectedUserId, url, { method: "POST" });
      if (!response.ok) {
        const { code } = await extractError(response);
        addToast({
          type: "error",
          message: errorMessageFor(
            code,
            refusalCopyOf(language).showAgain,
            refusalFallbackOf(language).showAgain,
            language,
          ),
        });
        return;
      }
      addToast({ type: "success", message: publishWords.shownAgain });
      void load();
    } catch {
      addToast({ type: "error", message: networkFailed });
    } finally {
      setIsShowingAgain(false);
    }
  };

  const requestParticipationDecision = async (
    decision: ParticipationDecision,
  ): Promise<ModalOutcome> => {
    const url = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competitionId)}/participation-decision`;
    const response = await sessionFetch(expectedUserId, url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (!response.ok) {
      const { code } = await extractError(response);
      return {
        ok: false,
        message: errorMessageFor(
          code,
          refusalCopyOf(language).decision,
          refusalFallbackOf(language).decision,
          language,
        ),
      };
    }
    addToast({
      type: "success",
      message:
        decision === "cancel"
          ? pageWords.decision.competitionCanceled
          : pageWords.decision.competitionProceeded,
    });
    void load();
    return { ok: true };
  };

  const requestDelete = async (): Promise<ModalOutcome> => {
    const response = await sessionFetch(
      expectedUserId,
      `/api/v1/competitions/${encodeURIComponent(competitionId)}`,
      { method: "DELETE" },
    );
    if (!response.ok && response.status !== 204) {
      const { code } = await extractError(response);
      return {
        ok: false,
        message: errorMessageFor(
          code,
          refusalCopyOf(language).delete,
          refusalFallbackOf(language).delete,
          language,
        ),
      };
    }
    // Deleting the draft leaves this page for the competition list.
    beginPageTransition(words.deleting);
    window.location.href = `/institution/${encodeURIComponent(institutionSlug)}/competitions`;
    return { ok: true };
  };

  const confirmDelete = () => {
    if (!competition) return;
    openModal({
      title: words.deleteDialog.title,
      body: words.deleteDialog.body(competition.title),
      alert: true,
      actions: [
        { label: pageWords.goBack },
        { label: words.deleteButton, variant: "primary", tone: "danger", onClick: requestDelete },
      ],
    });
  };

  const confirmWithdrawPublication = () => {
    if (!competition) return;
    openModal({
      title: publishWords.unpublishDialog.title,
      body: publishWords.unpublishDialog.body(competition.title),
      alert: true,
      actions: [
        { label: pageWords.goBack },
        {
          label: publishWords.unpublishDialog.confirm,
          variant: "primary",
          tone: "danger",
          onClick: () => requestAction("unpublish"),
        },
      ],
    });
  };

  const confirmProceedDespiteMinimum = () => {
    openModal({
      title: words.proceedDialog.title,
      body: words.proceedDialog.body,
      actions: [
        { label: pageWords.goBack },
        {
          label: entries.proceedButton,
          variant: "primary",
          onClick: () => requestParticipationDecision("proceed"),
        },
      ],
    });
  };

  const confirmCancelForMinimum = () => {
    openModal({
      title: words.cancelDialog.title,
      body: words.cancelDialog.body,
      alert: true,
      actions: [
        { label: pageWords.goBack },
        {
          label: entries.cancelCompetitionButton,
          variant: "primary",
          tone: "danger",
          onClick: () => requestParticipationDecision("cancel"),
        },
      ],
    });
  };

  if (isLoading) {
    return (
      <main className="page-shell app-page competition-management-page">
        <div className="stack-md" aria-label={words.loadingName}>
          <Skeleton variant="title" />
          <Skeleton variant="media" />
          <Skeleton variant="media" />
        </div>
      </main>
    );
  }

  if (!competition) {
    return (
      <main className="page-shell app-page competition-management-page">
        <EmptyState
          kind="not-found"
          titleIsPageHeading
          title={words.notFoundTitle}
          description={words.notFoundDescription}
          action={{
            label: words.backToList,
            href: `/institution/${institutionSlug}/competitions`,
          }}
        />
      </main>
    );
  }

  const isDraft = competition.status === "draft";
  const isPublished = competition.status === "published";
  const isCancelled = competition.cancelledAt !== null;
  const isFrozen = Boolean(competition.frozenAt);
  const isWaitingForDateCheck =
    isPublished && !isCancelled && !isFrozen && Boolean(competition.dateCheckRequiredAt);
  // Whether the server is known to refuse. An answer the shell could not REFRESH is not an answer,
  // so an unknown readiness neither disables the control nor prints a reason against it.
  const publishIsBlockedByServer = readinessIsKnown && !publishReadiness.canPublish;
  // Every reason the server would refuse a publish, in the publish path's own order. The one
  // reason only this shell can see, a fee breakdown not yet agreed to, is shown beside the consent.
  const publishBlockers = publishIsBlockedByServer
    ? publishReadiness.blockers.map((code) => getPublishBlockerReason(code, language))
    : [];
  // The host check of this draft names the button and the sentence under it. A readiness the shell
  // could not refresh names none, so the control falls back to Terbitkan.
  const publishControl = describePublishControl(
    readinessIsKnown ? publishReadiness.hostCheck : undefined,
    language,
  );
  const publishHostCheckNoteId =
    publishControl.note === null ? undefined : "publish-host-check-note";
  const publishDescribedBy = feeConsentIsMissing
    ? "publish-fee-consent-reason"
    : publishHostCheckNoteId;
  // When no date was entered the public page falls back to one derived from the event end; show
  // the organizer the same value, marked as the estimate it is.
  const resolvedAnnouncement = resolveResultAnnouncement(competition);
  const publicPath = addressInLanguage(
    language,
    `/competitions/${encodeURIComponent(institutionSlug)}/${encodeURIComponent(competition.slug)}`,
  );
  const publicUrl = `${window.location.origin}${publicPath}`;
  const participantsPath = `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competition.slug)}/participants`;
  const paymentsPath = `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competition.slug)}/payments`;
  const cabangPageHref = (cabangId: string): string =>
    cabang.length > 1
      ? `${participantsPath}?cabang=${encodeURIComponent(cabangId)}`
      : participantsPath;
  const cabangPaymentsHref = (cabangId: string): string =>
    cabang.length > 1 ? `${paymentsPath}?cabang=${encodeURIComponent(cabangId)}` : paymentsPath;

  const copyPublicUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      addToast({ type: "success", message: words.linkCopied });
    } catch {
      addToast({ type: "error", message: words.linkCopyFailed });
    }
  };

  const editPath = `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(
    competition.slug,
  )}/edit`;
  const linimasaNodes =
    publicLinimasaNodes ??
    fixedDateLinimasaNodes(
      {
        registrationStartAt: competition.registrationStartAt,
        registrationEndAt: competition.registrationEndAt,
        eventStartAt: competition.eventStartAt,
        eventEndAt: competition.eventEndAt,
        resultAnnouncementAt: resolvedAnnouncement.at
          ? new Date(resolvedAnnouncement.at).toISOString()
          : null,
      },
      nowIso,
      language,
    );
  // A disabled Tarik says why in its i icon, and what to do instead. The server refuses the call on
  // the same condition, so the two never disagree.
  const withdrawBlockedReason = isFrozen
    ? publishWords.frozenMessage
    : canWithdraw
      ? null
      : withdrawalClosesAt && new Date() >= new Date(withdrawalClosesAt)
        ? publishWords.closedBlocksUnpublish
        : publishWords.startedBlocksUnpublish;

  // A frozen competition carries the public page's own status, so the organiser and the public
  // never read two different statuses for the same competition.
  const headerPill = isFrozen ? (
    <span className="status-badge" data-status="overdue">
      {words.underReviewPill}
    </span>
  ) : (
    <span
      className="status-badge"
      data-status={getCompetitionHeaderPillTone({ status: competition.status, isCancelled })}
    >
      {isCancelled ? words.canceledPill : getCompetitionStatusLabel(competition.status, language)}
    </span>
  );

  return (
    <main className="page-shell app-page card-stack-page competition-management-page">
      <TileHeader
        tile={<CompetitionTopicTile topic={primaryTopic} />}
        title={competition.title}
        mark={headerPill}
        backHref={`/institution/${institutionSlug}/competitions`}
        backName={words.listName}
        language={language}
      />

      {isFrozen ? (
        <Feedback tone="warning" lead={publishWords.freezeBannerTitle}>
          <p>
            {publishWords.freezeBannerBody}
            {freezeNotice ? (
              <>
                {` ${publishWords.staffDecidesBy} `}
                <LocalDate value={freezeNotice.decisionDueAt} format="longDate" />
                {"."}
              </>
            ) : null}
          </p>
          {freezeNotice?.guidelineItem ? (
            <p>
              <strong>{publishWords.guidelineLead}</strong>{" "}
              {competitionGuidelineTextIn(freezeNotice.guidelineItem, language)}
            </p>
          ) : null}
          {freezeNotice?.staffNote ? (
            <p>
              <strong>{publishWords.staffNoteLead}</strong> {freezeNotice.staffNote}
            </p>
          ) : null}
          <p>
            <ButtonLink
              href={addressInLanguage(language, "/panduan#pemeriksaan")}
              variant="link"
              size="sm"
            >
              {publishWords.duringCheckLink}
            </ButtonLink>
          </p>
        </Feedback>
      ) : null}

      {feeConsentBanner ? (
        <FeeRuleConsentBanner
          view={feeConsentBanner}
          competitionId={competitionId}
          expectedUserId={expectedUserId}
        />
      ) : null}

      {isWaitingForDateCheck ? (
        <Feedback
          tone="warning"
          lead={publishWords.dateCheckTitle}
          action={
            <Button type="button" loading={isShowingAgain} onClick={() => void requestShowAgain()}>
              {publishWords.showAgainButton}
            </Button>
          }
        >
          <p>{publishWords.dateCheckBody}</p>
        </Feedback>
      ) : null}

      {isPublished && !isCancelled ? (
        <div className="public-link-row">
          <div className="public-link-text">
            <span className="record-meta">{words.publicLinkLabel}</span>
            <span className="data-text public-link-url" title={publicUrl}>
              {publicUrl}
            </span>
          </div>
          <div className="public-link-actions">
            <IconButton
              icon="copy"
              label={words.copyLinkName}
              variant="outline"
              onClick={copyPublicUrl}
            />
            <ButtonLink
              href={publicPath}
              variant="link"
              leadingIcon={<Icon name="arrow-up-right" size="sm" />}
            >
              {words.viewPageLink}
            </ButtonLink>
          </div>
        </div>
      ) : null}

      <section className="page-card" aria-labelledby="manage-linimasa-heading">
        <div className="page-card-head">
          <h2 id="manage-linimasa-heading">{words.timelineHeading}</h2>
          {competition.publishedAt ? (
            <p className="page-card-head-note">
              {words.publishedLead} <LocalDate value={competition.publishedAt} format="shortDate" />
            </p>
          ) : null}
          <div className="page-card-head-action">
            <IconButtonLink
              href={editPath}
              icon="edit"
              variant="outline"
              label={words.editName}
              className="panel-icon-button"
            />
          </div>
        </div>
        {linimasaNodes.length > 0 ? (
          <DetailLinimasa
            nodes={linimasaNodes}
            nowIso={nowIso}
            labelledBy="manage-linimasa-heading"
          />
        ) : (
          <p className="muted-copy">{words.noDates}</p>
        )}
      </section>

      {cabang.length > 1 ? (
        <section className="stack-md manage-cabang-group" aria-labelledby="manage-cabang-heading">
          <h2 id="manage-cabang-heading" className="section-title">
            {words.branchesHeading}
          </h2>
          {isCancelled ? (
            <Feedback tone="error">
              {getCompetitionCancellationReasonLabel(
                competition.cancellationReason,
                cabang.length,
                language,
              ) ?? words.canceled}
            </Feedback>
          ) : null}
          {cabang.map((card) => (
            <CabangDashboardCard
              key={card.id}
              card={card}
              href={cabangPageHref(card.id)}
              paymentsHref={cabangPaymentsHref(card.id)}
              showsTitle
            />
          ))}
        </section>
      ) : null}

      {cabang.length === 1 ? (
        <>
          {isCancelled ? (
            <Feedback tone="error">
              {getCompetitionCancellationReasonLabel(
                competition.cancellationReason,
                cabang.length,
                language,
              ) ?? words.canceled}
            </Feedback>
          ) : null}
          <CabangDashboardCard
            card={cabang[0]!}
            href={cabangPageHref(cabang[0]!.id)}
            paymentsHref={cabangPaymentsHref(cabang[0]!.id)}
            showsTitle={false}
          />
        </>
      ) : null}

      {cabang.length === 0 &&
      participation &&
      competition.minimumParticipantEntries !== null &&
      competition.minimumParticipantEntries >= 1 ? (
        <section className="page-card">
          <div className="page-card-head">
            <h2>{getCompetitionParticipationStateLabel(participation.state, language)}</h2>
          </div>
          <p className="data-text">
            {entries.count(participation.participantEntryCount)}{" "}
            {entries.ofMinimum(competition.minimumParticipantEntries)}
          </p>
          <p className="form-help">{entries.countingRule}</p>
          {isCancelled ? (
            <Feedback tone="error">
              {getCompetitionCancellationReasonLabel(
                competition.cancellationReason,
                cabang.length,
                language,
              ) ?? words.canceled}
            </Feedback>
          ) : null}
          {participation.canCancel || participation.canConfirmProceed ? (
            <div className="record-actions">
              {participation.canConfirmProceed ? (
                <Button
                  variant="primary"
                  disabled={isSubmitting || isFrozen}
                  aria-describedby={isFrozen ? "participation-frozen-reason" : undefined}
                  onClick={confirmProceedDespiteMinimum}
                >
                  {entries.proceedButton}
                </Button>
              ) : null}
              {participation.canCancel ? (
                <Button
                  variant="outline"
                  tone="danger"
                  disabled={isSubmitting || isFrozen}
                  aria-describedby={isFrozen ? "participation-frozen-reason" : undefined}
                  onClick={confirmCancelForMinimum}
                >
                  {entries.cancelCompetitionButton}
                </Button>
              ) : null}
            </div>
          ) : null}
          {isFrozen && (participation.canCancel || participation.canConfirmProceed) ? (
            <p className="form-field-aside" id="participation-frozen-reason">
              {publishWords.frozenMessage}
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="page-card lifecycle-card">
        <div className="page-card-head">
          <h2>{words.statusActionsHeading}</h2>
          {isPublished && !isCancelled ? (
            <div className="page-card-head-action">
              {withdrawBlockedReason ? (
                <InfoHint id="unpublish-blocked-reason" text={withdrawBlockedReason} />
              ) : null}
              <Button
                variant="outline"
                tone="danger"
                onClick={confirmWithdrawPublication}
                disabled={isSubmitting || !canWithdraw || isFrozen}
                aria-describedby={withdrawBlockedReason ? "unpublish-blocked-reason" : undefined}
              >
                {publishWords.unpublishDialog.confirm}
              </Button>
            </div>
          ) : null}
          {isDraft ? (
            <div className="page-card-head-action">
              {publishIsBlockedByServer ? null : (
                <Button
                  onClick={() => onAction("publish")}
                  loading={pendingAction === "publish"}
                  disabled={isSubmitting || !publishControl.pressable || feeConsentIsMissing}
                  aria-describedby={publishDescribedBy}
                >
                  {publishControl.label}
                </Button>
              )}
              {publishControl.withdrawable ? (
                <WithdrawHostCheckButton
                  institutionSlug={institutionSlug}
                  competitionId={competitionId}
                  expectedUserId={expectedUserId}
                  disabled={isSubmitting}
                  onWithdrawn={() => void load()}
                />
              ) : null}
              <Button
                variant="outline"
                tone="danger"
                onClick={confirmDelete}
                disabled={isSubmitting}
              >
                {words.deleteButton}
              </Button>
            </div>
          ) : null}
        </div>
        {isDraft ? (
          <div className="stack-sm">
            {feeConsentIsRequired && !publishIsBlockedByServer ? (
              <PaidPublishConsent
                competitionId={competitionId}
                paidCabang={paidCabang}
                cabangCount={cabang.length}
                onConsentChange={setFeeConsent}
              />
            ) : null}
            {!publishIsBlockedByServer && feeConsentIsMissing ? (
              <p className="form-field-aside" id="publish-fee-consent-reason">
                {feeWords.consentRequired}
              </p>
            ) : null}
            {!publishIsBlockedByServer && publishControl.note !== null ? (
              <p className="form-field-aside" id="publish-host-check-note">
                {publishControl.note}
              </p>
            ) : null}
            {/* A disabled control has to say why, and it has to say it in the page rather than only
                through aria-describedby: the reasons can carry links, and nothing inside a described
                element is reachable by keyboard. */}
            {publishIsBlockedByServer ? (
              <div className="form-field-aside" id="publish-blocked-reason">
                <ul className="stack-xs">
                  {publishBlockers.map((reason) => (
                    <li key={reason.code} className="publish-reason">
                      {reason.text}
                      {reason.link ? (
                        <>
                          {" "}
                          <Link
                            href={resolvePublishReasonHref(reason.link.kind, {
                              institutionSlug,
                              competitionSlug: competition.slug,
                            })}
                          >
                            {reason.link.label}
                          </Link>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <CompetitionGuidelinesPanel />
          </div>
        ) : null}
      </section>
    </main>
  );
};
