import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { SubmissionShell } from "@/components/submissions/submission-shell";
import { CandidateDocumentRequestPanel } from "@/components/registration-documents/candidate-document-request-panel";
import { CandidatePaymentPanel } from "@/components/finance/candidate-payment-panel";
import {
  ButtonLink,
  EmptyState,
  Feedback,
  PageHeader,
  StepCard,
  Tabs,
  type TabItem,
} from "@/components/ui";
import {
  loadRegistrationCardsState,
  RegistrationAdvisories,
  RegistrationSections,
  RegistrationWindowNotice,
  type RegistrationCardsState,
} from "@/app/competitions/[institutionSlug]/[slug]/registration/registration-cards";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { getPublishedResultForCandidate } from "@/server/participants/result-service";
import { REGISTRATION_TAB_QUERY_KEY } from "./registration-tabs";
import { ResultHero } from "./result-hero";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { HELD_REGISTRATION_WORDS } from "@/lib/language/words/held-registration-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { logger } from "@/lib/logger";
import { requireRolePage } from "@/server/auth/page-guard";
import { markOwnRegistrationSeen } from "@/server/candidate-registrations/registration-seen-service";
import { submissionWindowClosedMessageOf } from "@/server/submissions/submission-core";
import {
  getSubmissionViewForRegistration,
  type SubmissionView,
} from "@/server/submissions/submission-service";
import { getGroupLinksForRegistration } from "@/server/registrations/group-link-service";
import { listDocumentRequestsForRegistration } from "@/server/registration-documents/registration-document-service";
import { loadCandidatePaymentView } from "@/server/finance/candidate-payment-view";
import { getDb } from "@/server/db/client";
import { findOpenRemovalReason } from "@/server/participants/participant-removal-service";
import { removedByHostNotice } from "@/server/participants/participant-removal-core";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";

// The registration cards of the lomba page's own Daftar address, for this registration's lomba and
// cabang. Null when the lomba is no longer public, which leaves nothing to register or cancel.
const loadRegistrationCards = async (
  view: SubmissionView,
  userId: string,
): Promise<RegistrationCardsState | null> => {
  if (view.institutionSlug === null) return null;
  const competition = await getPublicCompetitionDetail(view.institutionSlug, view.competitionSlug);
  if (!competition) return null;
  const cabang = competition.cabang.find((entry) => entry.id === view.cabangId) ?? null;
  if (view.cabangId !== null && cabang === null) return null;
  return loadRegistrationCardsState({
    competition,
    cabang,
    institutionSlug: view.institutionSlug,
    userId,
    now: new Date(),
  });
};

function RegistrationTabPanel({
  cards,
  registrationId,
  registrationCancelled,
  competitionUnderReview,
  groupCard,
  language,
}: {
  cards: RegistrationCardsState | null;
  registrationId: string;
  registrationCancelled: boolean;
  // The page says so above its tabs, so the panel does not say it again.
  competitionUnderReview: boolean;
  // The participant group links, under the registration once it is confirmed.
  groupCard: ReactNode;
  language: AppLanguage;
}) {
  return (
    <div className="registration-tab-cards">
      <RegistrationTabContent
        cards={cards}
        registrationId={registrationId}
        registrationCancelled={registrationCancelled}
        competitionUnderReview={competitionUnderReview}
        language={language}
      />
      {groupCard}
    </div>
  );
}

function RegistrationTabContent({
  cards,
  registrationId,
  registrationCancelled,
  competitionUnderReview,
  language,
}: {
  cards: RegistrationCardsState | null;
  registrationId: string;
  registrationCancelled: boolean;
  competitionUnderReview: boolean;
  language: AppLanguage;
}) {
  const words = wordsIn(HELD_REGISTRATION_WORDS, language);
  if (cards === null) {
    return <Feedback tone="info">{words.notPublishedNote}</Feedback>;
  }
  // The cards show the registration the candidate holds now. On the page of an older, cancelled
  // one they would show another registration's state, so the page points to that one instead.
  const { heldRegistrationId } = cards;
  if (
    registrationCancelled &&
    heldRegistrationId !== null &&
    heldRegistrationId !== registrationId
  ) {
    return (
      <Feedback tone="info">
        {words.supersededNote}{" "}
        <ButtonLink
          variant="link"
          size="sm"
          className="feedback-inline-link"
          href={`/candidate-dashboard/registrations/${heldRegistrationId}`}
        >
          {words.openActiveRegistration}
        </ButtonLink>
      </Feedback>
    );
  }
  return (
    <>
      {competitionUnderReview ? null : (
        <RegistrationWindowNotice state={cards} language={language} />
      )}
      <RegistrationAdvisories state={cards} language={language} />
      <RegistrationSections state={cards} language={language} />
    </>
  );
}

// The tab the address names, when the page shows it. Otherwise the payment while it is still owed,
// because its deadline ends the registration, and Pendaftaran in every other case.
const openTabIdOf = (
  value: string | string[] | undefined,
  shownIds: readonly string[],
  paymentIsOwed: boolean,
): string => {
  const asked = Array.isArray(value) ? value[0] : value;
  if (asked !== undefined && shownIds.includes(asked)) return asked;
  return paymentIsOwed && shownIds.includes("pembayaran-dokumen")
    ? "pembayaran-dokumen"
    : "pendaftaran";
};

export default async function RegistrationPage({
  params,
  searchParams,
}: {
  params: Promise<{ registrationId: string }>;
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const session = await requireRolePage("candidate", {
    callbackPath: "/candidate-dashboard",
    missingRoleRedirect: "/auth/verify-role?as=candidate",
  });
  const language = await readRequestLanguage();
  const words = wordsIn(HELD_REGISTRATION_WORDS, language);

  const { registrationId } = await params;
  const view = await getSubmissionViewForRegistration(registrationId, session.user.id);

  // Null = caller cannot access this registration (missing, not owner / not a team member).
  if (!view) {
    notFound();
  }

  // Opening one's own registration marks its news as seen. The service writes nothing on a
  // teammate's row, and a failed mark is logged and never fails the page.
  try {
    await markOwnRegistrationSeen(registrationId, session.user.id);
  } catch (error) {
    logger.warn("registration.seen_mark.failed", {
      registrationId,
      userId: session.user.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const groupLinks = await getGroupLinksForRegistration(registrationId, session.user.id);

  const documentRequests = await listDocumentRequestsForRegistration(
    session.user.id,
    registrationId,
  );

  // Null for a free competition, which is most of them. The panel is simply absent then, because
  // there is no payment to describe and an empty "Pembayaran" section would invent an obligation.
  const payment = await loadCandidatePaymentView(registrationId, session.user.id);
  const removedByHostReason = await findOpenRemovalReason(
    getDb(),
    session.user.id,
    view.competitionId,
  );
  const logoUrl = await resolveInstitutionMediaUrl(view.institutionLogoR2Key);
  const cards = await loadRegistrationCards(view, session.user.id);
  // Null for a teammate's row and for a registration without a published result.
  const result = await getPublishedResultForCandidate(
    session.user.id,
    view.competitionId,
    registrationId,
  );

  // The cards of a tab are numbered in the order they show: payment, then documents.
  const paymentStep = payment ? 1 : 0;
  const documentsStep = documentRequests.length > 0 ? paymentStep + 1 : paymentStep;
  const hasPaymentOrDocuments = payment !== null || documentRequests.length > 0;

  const groupCard =
    groupLinks.length === 0 ? null : (
      <StepCard title={words.groupTitle} headingId="registration-group-heading">
        <ul className="step-card-group-links">
          {groupLinks.map((link) => (
            <li key={link.url}>
              {link.description === null ? null : (
                <span className="step-card-group-description" dir="auto">
                  {link.description}
                </span>
              )}
              <ButtonLink
                variant="link"
                size="sm"
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="step-card-group-link"
                dir="ltr"
              >
                {link.url}
              </ButtonLink>
            </li>
          ))}
        </ul>
      </StepCard>
    );

  // Every tab shows from the start, so the candidate knows the parts of a registration. An empty
  // one says what will come there.
  const paymentAndDocumentsPanel = !hasPaymentOrDocuments ? (
    <EmptyState
      kind="nothing-yet"
      size="compact"
      title={words.noPaymentOrDocumentsTitle}
      description={words.noPaymentOrDocumentsDescription}
    />
  ) : (
    <div className="stack-md">
      {/* PAYMENT LEADS. All the panels of this tab are time-bound, but this is the only one whose
          deadline ENDS the registration when it passes. A document request gates nothing. */}
      {payment ? (
        <CandidatePaymentPanel
          step={paymentStep}
          expectedUserId={session.user.id}
          competitionId={payment.competitionId}
          registrationId={registrationId}
          payment={{
            currency: payment.currency,
            owedAmount: payment.owedAmount,
            priceNow: payment.priceNow,
            dueAt: payment.dueAt ? payment.dueAt.toISOString() : null,
            deadlineSuspended: payment.deadlineSuspended,
            competitionUnderReview: payment.competitionUnderReview,
            status: payment.status,
            registrationStatus: payment.registrationStatus,
            registrationCancellationReason: payment.registrationCancellationReason,
            instructions: payment.instructions,
            instructionsHiddenFromViewer: payment.instructionsHiddenFromViewer,
            proof: payment.proof
              ? {
                  status: payment.proof.status,
                  submittedAt: payment.proof.submittedAt.toISOString(),
                  originalFileName: payment.proof.originalFileName,
                  rejectionReason: payment.proof.rejectionReason,
                  resubmissionAllowed: payment.proof.resubmissionAllowed,
                }
              : null,
            proofSender: payment.proofSender,
            isTeamPayment: payment.isTeamPayment,
            isPayer: payment.isPayer,
            canSubmitProof: payment.canSubmitProof,
            canResubmitProof: payment.canResubmitProof,
          }}
        />
      ) : null}

      <CandidateDocumentRequestPanel
        step={documentsStep}
        expectedUserId={session.user.id}
        uploadsPaused={view.competitionUnderReview}
        requests={documentRequests.map((request) => ({
          id: request.id,
          title: request.title,
          instructions: request.instructions,
          dueAt: request.dueAt.toISOString(),
          status: request.status,
          scope: request.scope,
          displayStatus: request.display.status,
          isOverdue: request.display.isOverdue,
          isLate: request.display.isLate,
          uploadsClosedAtStart: request.uploadsClosedAtStart,
          reviewNote: request.reviewNote,
          files: request.files.map((file) => ({
            id: file.id,
            originalFileName: file.originalFileName,
            fileSizeBytes: file.fileSizeBytes,
            createdAt: file.createdAt.toISOString(),
          })),
        }))}
      />
    </div>
  );

  const submissionWindow = {
    eventStartAt: view.eventStartAt,
    submissionClosesAt: view.submissionClosesAt,
  };
  const windowClosedMessage = submissionWindowClosedMessageOf(
    submissionWindow,
    new Date(),
    language,
  );

  const submissionPanel = (
    <SubmissionShell
      step={1}
      expectedUserId={session.user.id}
      competitionId={view.competitionId}
      registrationId={registrationId}
      windowOpen={view.windowOpen}
      windowClosedMessage={windowClosedMessage}
      registrationCancelled={view.registrationStatus === "cancelled"}
      uploadsPaused={view.competitionUnderReview}
      initialSubmission={
        view.submission
          ? {
              fileName: view.submission.fileName,
              fileKey: view.submission.fileKey,
              version: view.submission.version,
              description: view.submission.description,
            }
          : null
      }
    />
  );

  const dashboardWords = wordsIn(CANDIDATE_DASHBOARD_WORDS, language);

  const tabs: TabItem[] = [
    {
      id: "pendaftaran",
      label: words.registrationTab,
      panel: (
        <RegistrationTabPanel
          cards={cards}
          registrationId={registrationId}
          registrationCancelled={view.registrationStatus === "cancelled"}
          competitionUnderReview={view.competitionUnderReview}
          groupCard={groupCard}
          language={language}
        />
      ),
    },
    {
      id: "pembayaran-dokumen",
      label: words.paymentAndDocumentsTab,
      panel: paymentAndDocumentsPanel,
    },
    { id: "karya", label: dashboardWords.table.submissionColumn, panel: submissionPanel },
    {
      id: "hasil",
      label: dashboardWords.results.resultLead,
      panel: result ? (
        <ResultHero
          resultLabel={result.resultLabel}
          resultNotes={result.resultNotes}
          language={language}
        />
      ) : (
        <EmptyState
          kind="nothing-yet"
          size="compact"
          title={words.noResultTitle}
          description={words.noResultDescription}
        />
      ),
    },
  ];
  const shownTabIds = tabs.map((tab) => tab.id);
  const { tab: askedTab } = await searchParams;
  const pageWords = wordsIn(COMPETITION_PAGE_WORDS, language);

  return (
    <main className="page-shell app-page submission-page">
      <PageHeader
        title={words.pageTitle(view.competitionTitle)}
        titleLead={<InstitutionLogoTile logoUrl={logoUrl} />}
        description={view.cabangTitle !== null ? words.branch(view.cabangTitle) : undefined}
        backHref="/candidate-dashboard"
        backName={dashboardWords.results.dashboardName}
        language={language}
        action={
          view.institutionSlug === null
            ? undefined
            : {
                kind: "text",
                href: addressInLanguage(
                  language,
                  `/competitions/${view.institutionSlug}/${view.competitionSlug}`,
                ),
                label: words.viewCompetition,
                icon: "eye",
              }
        }
      />

      {removedByHostReason === null ? null : (
        <Feedback tone="warning">{removedByHostNotice(removedByHostReason, language)}</Feedback>
      )}

      {view.competitionUnderReview ? (
        <Feedback tone="warning" lead={pageWords.underReviewTitle}>
          {pageWords.underReviewBody}
        </Feedback>
      ) : null}

      {view.registrationStatus === "cancelled" ? null : (
        <Feedback tone="info">{words.nextStepNote}</Feedback>
      )}

      <Tabs
        label={words.tabRowName}
        tabs={tabs}
        selectedId={openTabIdOf(
          askedTab,
          shownTabIds,
          view.registrationStatus === "pending_payment",
        )}
        queryKey={REGISTRATION_TAB_QUERY_KEY}
      />
    </main>
  );
}
