"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Button,
  ButtonLink,
  EmptyState,
  Feedback,
  Icon,
  IconButtonLink,
  PageHeader,
  Skeleton,
  usePageTransition,
} from "@/components/ui";
import { CompetitionGuidelinesPanel } from "@/components/institution/competition-guidelines-panel";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { getCompetitionFieldLabel } from "@/lib/competitions/fields";
import {
  getCompetitionHeaderPillTone,
  getCompetitionStatusLabel,
} from "@/lib/competitions/status-labels";
import { resolveResultAnnouncement } from "@/lib/competitions/competition-phase";
import { useWithdrawalAvailability } from "@/components/competitions/use-withdrawal-availability";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { resolveSessionMismatchMessage, sessionFetch } from "@/lib/session/session-fetch";
import { capitalizeFirst } from "@/lib/text/capitalize";
import {
  describePublishControl,
  getPublishBlockerReason,
  HOST_CHECK_SENT_TOAST_TEXT,
  HOST_CHECK_SENT_WITHOUT_CONSENT_TEXT,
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
  PARTICIPATION_DECISION_REFUSAL_COPY,
  PARTICIPATION_DECISION_REFUSAL_FALLBACK,
} from "@/components/institution/cabang-participation-panel";
import {
  FEE_CONSENT_REQUIRED_REASON,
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
import {
  DATE_CHECK_BANNER_BODY,
  DATE_CHECK_BANNER_TITLE,
  ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  ORGANIZER_FREEZE_BANNER_BODY,
  ORGANIZER_FREEZE_BANNER_TITLE,
} from "@/lib/competitions/competition-freeze-copy";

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
  guidelineText: string | null;
  staffNote: string | null;
};

type PublishValidationFailure = {
  field: string;
  code: "missing" | "out_of_order" | "not_in_future";
  message: string;
};

const formatFailures = (failures: PublishValidationFailure[] | undefined): string => {
  if (!failures || failures.length === 0) return "";
  return failures
    .map((f) => `${getCompetitionFieldLabel(f.field)}: ${capitalizeFirst(f.message)}`)
    .join("; ");
};

type RefusalAction = "load" | "unpublish" | "decision" | "delete" | "showAgain";

const REFUSAL_COPY: Record<RefusalAction, Partial<Record<string, string>>> = {
  load: {
    competition_not_found: "Kompetisi tidak ditemukan.",
    forbidden: "Anda tidak memiliki akses ke kompetisi institusi ini.",
  },
  unpublish: {
    competition_not_found: "Kompetisi tidak ditemukan.",
    forbidden: "Hanya pemilik dan staf institusi yang dapat menarik kompetisi.",
    competition_invalid_transition:
      "Status kompetisi sudah berubah. Muat ulang halaman lalu coba lagi.",
    competition_already_cancelled: "Kompetisi ini sudah dibatalkan.",
    competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
    competition_unpublish_blocked_after_registration_close:
      "Kompetisi tidak dapat ditarik setelah pendaftaran ditutup.",
    competition_unpublish_blocked_payment_in_flight:
      "Kompetisi tidak dapat ditarik selama masih ada bukti transfer yang menunggu verifikasi atau sudah diverifikasi. Verifikasi atau tolak dulu setiap bukti yang menunggu. Kompetisi dengan transfer yang sudah diverifikasi tidak dapat ditarik.",
    competition_unpublish_blocked_after_start:
      "Kompetisi yang sudah dimulai dan masih memiliki peserta tidak dapat ditarik. Ubah data kompetisi sebagai gantinya.",
    competition_unpublish_blocked_trust_removed:
      "Status tepercaya akun Anda dicabut staf, jadi kompetisi yang sudah terbit tidak dapat Anda tarik. Minta pemilik atau staf lain di ruang kerja ini menariknya, atau hubungi staf Lombakita lewat halaman Kontak.",
  },
  decision: PARTICIPATION_DECISION_REFUSAL_COPY,
  delete: {
    competition_not_found: "Kompetisi tidak ditemukan.",
    forbidden: "Anda tidak memiliki akses ke kompetisi institusi ini.",
    competition_delete_not_allowed: "Hanya kompetisi berstatus draf yang dapat dihapus.",
  },
  showAgain: {
    competition_dates_still_passed:
      "Batas pendaftaran masih terlewat. Majukan dulu batas pendaftaran.",
    competition_not_waiting_for_date_check:
      "Kompetisi ini tidak sedang menunggu untuk ditampilkan lagi.",
  },
};

const REFUSAL_FALLBACK: Record<RefusalAction, string> = {
  load: "Data kompetisi gagal dimuat. Muat ulang halaman lalu coba lagi.",
  unpublish: "Kompetisi gagal ditarik. Coba lagi atau hubungi dukungan Lombakita.",
  decision: PARTICIPATION_DECISION_REFUSAL_FALLBACK,
  delete: "Draf gagal dihapus. Coba lagi.",
  showAgain: "Kompetisi gagal ditampilkan lagi. Coba lagi.",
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

const actionLabel: Record<ActionKind, string> = {
  publish: "Kompetisi diterbitkan.",
  unpublish: "Kompetisi ditarik ke draft dan semua pendaftaran dibatalkan.",
};

export const InstitutionCompetitionDetailShell = ({
  institutionSlug,
  competitionId,
  expectedUserId,
  initialPublishReadiness,
  canDecideParticipation,
  freezeNotice,
}: {
  institutionSlug: string;
  competitionId: string;
  // Rule 16: the rendered-for user id, sent as `X-Expected-User-Id` on every mutation from here.
  expectedUserId: string;
  initialPublishReadiness: CompetitionPublishReadiness;
  canDecideParticipation: boolean;
  // Read on the server for the owner and staff only, so the staff note never rides the competition read.
  freezeNotice: OrganizerFreezeNoticeView | null;
}) => {
  const { openModal } = useModal();
  const { addToast } = useToast();
  const { begin: beginPageTransition } = usePageTransition();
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
  // as Indonesian text through `competition-publish-messages`. Holding the last known value would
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
        message: errorMessageFor(code, REFUSAL_COPY.load, REFUSAL_FALLBACK.load),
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

  // DEC-0179: only the owner agrees to the platform fee, so a staff member's publish carries no
  // acknowledgement and the server decides whether that is enough.
  const paidCabang: PaidCabang[] = cabang.flatMap((card) =>
    card.isPaid && card.feeWaves.length > 0
      ? [{ id: card.id, title: card.title, waves: card.feeWaves }]
      : [],
  );
  const feeConsentIsRequired =
    competition?.status === "draft" && paidCabang.length > 0 && canDecideParticipation;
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
      // English and written for a log; the person who pressed the button gets Indonesian.
      if (action === "publish") {
        return {
          ok: false,
          message: resolveSessionMismatchMessage(
            code,
            resolvePublishRefusalToastText(code, failures, pendingCompetitionTitle, cabang.length),
          ),
        };
      }
      const message = errorMessageFor(code, REFUSAL_COPY.unpublish, REFUSAL_FALLBACK.unpublish);
      const failureText = formatFailures(failures);
      return { ok: false, message: failureText ? `${message} (${failureText})` : message };
    }
    // A 202 is the host check the press opened instead of publishing.
    const opensHostCheck = action === "publish" && response.status === 202;
    const successMessage = opensHostCheck ? HOST_CHECK_SENT_TOAST_TEXT : actionLabel[action];
    addToast({ type: "success", message: successMessage });
    if (opensHostCheck && paidCabang.length > 0 && !(await readConsentCarried(response))) {
      addToast({ type: "info", message: HOST_CHECK_SENT_WITHOUT_CONSENT_TEXT });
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
          message: errorMessageFor(code, REFUSAL_COPY.showAgain, REFUSAL_FALLBACK.showAgain),
        });
        return;
      }
      addToast({ type: "success", message: "Kompetisi tampil lagi di daftar." });
      void load();
    } catch {
      addToast({ type: "error", message: NETWORK_ERROR_MESSAGE });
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
        message: errorMessageFor(code, REFUSAL_COPY.decision, REFUSAL_FALLBACK.decision),
      };
    }
    addToast({
      type: "success",
      message:
        decision === "cancel" ? "Kompetisi dibatalkan." : "Kompetisi dikonfirmasi tetap berjalan.",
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
        message: errorMessageFor(code, REFUSAL_COPY.delete, REFUSAL_FALLBACK.delete),
      };
    }
    // Deleting the draft leaves this page for the competition list.
    beginPageTransition("Menghapus draf…");
    window.location.href = `/institution/${encodeURIComponent(institutionSlug)}/competitions`;
    return { ok: true };
  };

  const confirmDelete = () => {
    if (!competition) return;
    openModal({
      title: "Hapus draf kompetisi ini?",
      body: `“${competition.title}” akan dihapus dan tidak dapat dikembalikan.`,
      alert: true,
      actions: [
        { label: "Batal" },
        { label: "Hapus kompetisi", variant: "primary", onClick: requestDelete },
      ],
    });
  };

  const confirmWithdrawPublication = () => {
    if (!competition) return;
    openModal({
      title: "Tarik publikasi kompetisi?",
      body: `Semua pendaftaran peserta untuk “${competition.title}” akan dibatalkan dan setiap peserta diberi tahu. Tindakan ini tidak dapat dibatalkan.`,
      alert: true,
      actions: [
        { label: "Batal" },
        { label: "Tarik", variant: "primary", onClick: () => requestAction("unpublish") },
      ],
    });
  };

  const confirmProceedDespiteMinimum = () => {
    openModal({
      title: "Tetap jalankan kompetisi?",
      body: "Kompetisi akan dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, kompetisi tidak dapat dibatalkan karena kekurangan peserta.",
      actions: [
        { label: "Batal" },
        {
          label: "Tetap jalankan",
          variant: "primary",
          onClick: () => requestParticipationDecision("proceed"),
        },
      ],
    });
  };

  const confirmCancelForMinimum = () => {
    openModal({
      title: "Batalkan kompetisi?",
      body: "Minimum peserta belum tercapai. Kompetisi akan tetap terlihat dengan status Dibatalkan, semua pendaftaran aktif dibatalkan, dan peserta diberi tahu. Tindakan ini tidak dapat dibatalkan.",
      alert: true,
      actions: [
        { label: "Kembali" },
        {
          label: "Batalkan",
          variant: "primary",
          onClick: () => requestParticipationDecision("cancel"),
        },
      ],
    });
  };

  if (isLoading) {
    return (
      <main className="page-shell app-page competition-management-page">
        <div className="stack-md" aria-label="Memuat kompetisi">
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
          title="Kompetisi tidak ditemukan"
          description="Data kompetisi tidak dapat dimuat."
          action={{
            label: "Kembali ke daftar",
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
    ? publishReadiness.blockers.map(getPublishBlockerReason)
    : [];
  // The host check of this draft names the button and the sentence under it. A readiness the shell
  // could not refresh names none, so the control falls back to Terbitkan.
  const publishControl = describePublishControl(
    readinessIsKnown ? publishReadiness.hostCheck : undefined,
  );
  const publishHostCheckNoteId =
    publishControl.note === null ? undefined : "publish-host-check-note";
  const publishDescribedBy = feeConsentIsMissing
    ? "publish-fee-consent-reason"
    : publishHostCheckNoteId;
  // When no date was entered the public page falls back to one derived from the event end; show
  // the organizer the same value, marked as the estimate it is.
  const resolvedAnnouncement = resolveResultAnnouncement(competition);
  const announcementIsDerived = resolvedAnnouncement.source === "derived";
  const publicPath = `/competitions/${encodeURIComponent(institutionSlug)}/${encodeURIComponent(competition.slug)}`;
  const publicUrl = `${window.location.origin}${publicPath}`;
  const participantsPath = `/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(competition.slug)}/participants`;
  const cabangPageHref = (cabangId: string): string =>
    cabang.length > 1
      ? `${participantsPath}?cabang=${encodeURIComponent(cabangId)}`
      : participantsPath;

  const copyPublicUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      addToast({ type: "success", message: "Tautan disalin ke papan klip." });
    } catch {
      addToast({ type: "error", message: "Gagal menyalin tautan. Coba lagi." });
    }
  };

  return (
    <main className="page-shell app-page competition-management-page">
      <PageHeader
        title={competition.title}
        backHref={`/institution/${institutionSlug}/competitions`}
        backName="Kompetisi"
        titleMark={
          <span
            className="status-badge"
            data-status={getCompetitionHeaderPillTone({ status: competition.status, isCancelled })}
          >
            {isCancelled ? "Dibatalkan" : getCompetitionStatusLabel(competition.status)}
          </span>
        }
      />

      {isFrozen ? (
        <Feedback tone="warning" lead={ORGANIZER_FREEZE_BANNER_TITLE}>
          <p>
            {ORGANIZER_FREEZE_BANNER_BODY}
            {freezeNotice ? (
              <>
                {" Staf memutuskan paling lambat "}
                <LocalDate value={freezeNotice.decisionDueAt} format="longDate" />
                {"."}
              </>
            ) : null}
          </p>
          {freezeNotice?.guidelineText ? <p>{`Pedoman: ${freezeNotice.guidelineText}`}</p> : null}
          {freezeNotice?.staffNote ? <p>{`Catatan staf: ${freezeNotice.staffNote}`}</p> : null}
          <p>
            <Link href="/panduan#pemeriksaan">Apa yang terjadi selama pemeriksaan</Link>
          </p>
        </Feedback>
      ) : null}

      {isWaitingForDateCheck ? (
        <>
          <Feedback tone="warning" lead={DATE_CHECK_BANNER_TITLE}>
            <p>{DATE_CHECK_BANNER_BODY}</p>
          </Feedback>
          <div className="record-actions">
            <Button type="button" loading={isShowingAgain} onClick={() => void requestShowAgain()}>
              Tampilkan lagi
            </Button>
          </div>
        </>
      ) : null}

      {isPublished && !isCancelled ? (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>Kompetisi sudah terbit</h2>
            </div>
          </div>
          <p className="muted-copy">
            Bagikan tautan ini agar peserta dapat menemukan dan mendaftar.
          </p>
          <dl className="management-detail-grid">
            <div className="management-detail-wide">
              <dt>Tautan publik</dt>
              <dd className="data-text">{publicUrl}</dd>
            </div>
          </dl>
          <div className="record-actions">
            <Button
              type="button"
              variant="outline"
              leadingIcon={<Icon name="copy" size="sm" />}
              onClick={copyPublicUrl}
            >
              Salin tautan
            </Button>
            <ButtonLink href={publicPath} variant="link">
              Lihat halaman
            </ButtonLink>
          </div>
        </section>
      ) : null}

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Informasi kompetisi</h2>
          </div>
          <IconButtonLink
            href={`/institution/${encodeURIComponent(institutionSlug)}/competitions/${encodeURIComponent(
              competition.slug,
            )}/edit`}
            icon="edit"
            label="Ubah informasi kompetisi"
            variant="outline"
          />
        </div>
        <dl className="management-detail-grid">
          <div>
            <dt>Pendaftaran mulai</dt>
            <dd className="data-text">
              {competition.registrationStartAt ? (
                <LocalDate value={competition.registrationStartAt} format="longDateTime" />
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Pendaftaran berakhir</dt>
            <dd className="data-text">
              {competition.registrationEndAt ? (
                <LocalDate value={competition.registrationEndAt} format="longDateTime" />
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Acara mulai</dt>
            <dd className="data-text">
              {competition.eventStartAt ? (
                <LocalDate value={competition.eventStartAt} format="longDateTime" />
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Acara berakhir</dt>
            <dd className="data-text">
              {competition.eventEndAt ? (
                <LocalDate value={competition.eventEndAt} format="longDateTime" />
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>Pengumuman hasil</dt>
            <dd className="data-text">
              {resolvedAnnouncement.at ? (
                <LocalDate value={resolvedAnnouncement.at} format="longDateTime" />
              ) : (
                "—"
              )}
              {announcementIsDerived ? " (perkiraan)" : ""}
            </dd>
          </div>
          <div>
            <dt>Diterbitkan</dt>
            <dd className="data-text">
              {competition.publishedAt ? (
                <LocalDate value={competition.publishedAt} format="longDateTime" />
              ) : (
                "—"
              )}
            </dd>
          </div>
        </dl>
      </section>

      {cabang.length > 0 ? (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>{cabang.length > 1 ? "Cabang lomba" : "Peserta"}</h2>
            </div>
          </div>
          {isCancelled ? (
            <p className="feedback" data-tone="error">
              {getCompetitionCancellationReasonLabel(
                competition.cancellationReason,
                cabang.length,
              ) ?? "Kompetisi dibatalkan."}
            </p>
          ) : null}
          <div className="summary-grid">
            {cabang.map((card) => (
              <CabangDashboardCard
                key={card.id}
                card={card}
                href={cabangPageHref(card.id)}
                showsTitle={cabang.length > 1}
              />
            ))}
          </div>
        </section>
      ) : null}

      {cabang.length === 0 &&
      participation &&
      competition.minimumParticipantEntries !== null &&
      competition.minimumParticipantEntries >= 1 ? (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>{getCompetitionParticipationStateLabel(participation.state)}</h2>
            </div>
          </div>
          <p className="data-text">
            {participation.participantEntryCount.toLocaleString("id-ID")} dari{" "}
            {competition.minimumParticipantEntries.toLocaleString("id-ID")} pendaftaran
          </p>
          <p className="form-help">
            Satu peserta individu atau satu tim dihitung sebagai satu pendaftaran.
          </p>
          {isCancelled ? (
            <p className="feedback" data-tone="error">
              {getCompetitionCancellationReasonLabel(
                competition.cancellationReason,
                cabang.length,
              ) ?? "Kompetisi dibatalkan."}
            </p>
          ) : null}
          {canDecideParticipation &&
          (participation.canCancel || participation.canConfirmProceed) ? (
            <div className="record-actions">
              {participation.canConfirmProceed ? (
                <Button
                  variant="primary"
                  disabled={isSubmitting || isFrozen}
                  aria-describedby={isFrozen ? "participation-frozen-reason" : undefined}
                  onClick={confirmProceedDespiteMinimum}
                >
                  Tetap jalankan
                </Button>
              ) : null}
              {participation.canCancel ? (
                <Button
                  variant="outline"
                  disabled={isSubmitting || isFrozen}
                  aria-describedby={isFrozen ? "participation-frozen-reason" : undefined}
                  onClick={confirmCancelForMinimum}
                >
                  Batalkan
                </Button>
              ) : null}
            </div>
          ) : null}
          {isFrozen &&
          canDecideParticipation &&
          (participation.canCancel || participation.canConfirmProceed) ? (
            <p className="form-field-aside" id="participation-frozen-reason">
              {ORGANIZER_COMPETITION_FROZEN_MESSAGE}
            </p>
          ) : null}
          {!canDecideParticipation && participation.state === "decision_due" ? (
            <p className="form-help">
              Hanya pemilik institusi yang dapat memilih untuk tetap menjalankan atau membatalkan
              kompetisi.
            </p>
          ) : null}
        </section>
      ) : null}

      <section className="content-section lifecycle-card">
        <div className="section-heading">
          <div>
            <h2>Aksi status</h2>
          </div>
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
            <div className="record-actions">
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
              <Button variant="outline" onClick={confirmDelete} disabled={isSubmitting}>
                Hapus
              </Button>
            </div>
            {!publishIsBlockedByServer && feeConsentIsMissing ? (
              <p className="form-field-aside" id="publish-fee-consent-reason">
                {FEE_CONSENT_REQUIRED_REASON}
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
                    <li key={reason.code}>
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
        {isPublished && !isCancelled ? (
          <div className="stack-sm">
            <div className="record-actions">
              <Button
                variant="outline"
                onClick={confirmWithdrawPublication}
                disabled={isSubmitting || !canWithdraw || isFrozen}
                aria-describedby={canWithdraw && !isFrozen ? undefined : "unpublish-blocked-reason"}
              >
                Tarik
              </Button>
            </div>
            {/* A disabled action has to say why it is disabled, and what to do instead. The server
                refuses this call on the same condition, so the two never disagree. */}
            {isFrozen ? (
              <p className="form-field-aside" id="unpublish-blocked-reason">
                {ORGANIZER_COMPETITION_FROZEN_MESSAGE}
              </p>
            ) : canWithdraw ? null : (
              <p className="form-field-aside" id="unpublish-blocked-reason">
                {withdrawalClosesAt && new Date() >= new Date(withdrawalClosesAt)
                  ? "Pendaftaran sudah ditutup. Kompetisi tidak dapat ditarik lagi; gunakan keputusan minimum peserta yang tersedia."
                  : "Kompetisi sudah dimulai dan pesertanya sudah terdaftar. Menarik publikasi akan membatalkan pendaftaran mereka semua, jadi tombol ini terkunci. Untuk memperbaiki informasi yang keliru, ubah lewat halaman edit. Semua peserta akan diberi tahu."}
              </p>
            )}
          </div>
        ) : null}
      </section>
    </main>
  );
};
