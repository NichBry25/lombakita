import { notFound } from "next/navigation";
import { SubmissionShell } from "@/components/submissions/submission-shell";
import { CandidateDocumentRequestPanel } from "@/components/registration-documents/candidate-document-request-panel";
import { CandidatePaymentPanel } from "@/components/finance/candidate-payment-panel";
import { ButtonLink, Feedback, PageHeader, StepCard } from "@/components/ui";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
} from "@/lib/competitions/competition-freeze-copy";
import { logger } from "@/lib/logger";
import { requireRolePage } from "@/server/auth/page-guard";
import { markOwnRegistrationSeen } from "@/server/candidate-registrations/registration-seen-service";
import { getSubmissionViewForRegistration } from "@/server/submissions/submission-service";
import { getGroupLinkForRegistration } from "@/server/registrations/group-link-service";
import { listDocumentRequestsForRegistration } from "@/server/registration-documents/registration-document-service";
import { loadCandidatePaymentView } from "@/server/finance/candidate-payment-view";
import { getDb } from "@/server/db/client";
import { findOpenRemovalReason } from "@/server/participants/participant-removal-service";
import { removedByHostNotice } from "@/server/participants/participant-removal-core";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";

export default async function SubmissionPage({
  params,
}: {
  params: Promise<{ registrationId: string }>;
}) {
  const session = await requireRolePage("candidate", {
    callbackPath: "/candidate-dashboard",
    missingRoleRedirect: "/auth/verify-role?as=candidate",
  });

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

  const groupLink = await getGroupLinkForRegistration(registrationId, session.user.id);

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

  // The cards are numbered in the order they show: payment, then documents, then the submission.
  const paymentStep = payment ? 1 : 0;
  const documentsStep = documentRequests.length > 0 ? paymentStep + 1 : paymentStep;
  const submissionStep = documentsStep + 1;

  return (
    <main className="page-shell app-page submission-page">
      <PageHeader
        title={`Submission ${view.competitionTitle}`}
        titleLead={<InstitutionLogoTile logoUrl={logoUrl} />}
        description={view.cabangTitle !== null ? `Cabang ${view.cabangTitle}.` : undefined}
        backHref="/candidate-dashboard"
        backName="Dasbor kandidat"
      />

      {removedByHostReason === null ? null : (
        <Feedback tone="warning">{removedByHostNotice(removedByHostReason)}</Feedback>
      )}

      {view.competitionUnderReview ? (
        <Feedback tone="warning" lead={COMPETITION_UNDER_REVIEW_TITLE}>
          {COMPETITION_UNDER_REVIEW_BODY}
        </Feedback>
      ) : null}

      {/* PAYMENT LEADS. All three panels below are time-bound, but this is the only one whose
          deadline ENDS the registration when it passes. A document request gates nothing and the
          submission window closes without cancelling anyone. */}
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

      {groupLink === null ? null : (
        <StepCard
          step={0}
          title="Grup peserta"
          headingId="registration-group-heading"
          status={
            <ButtonLink
              variant="link"
              size="sm"
              href={groupLink}
              target="_blank"
              rel="noopener noreferrer"
              className="step-card-group-link"
            >
              {groupLink}
            </ButtonLink>
          }
        />
      )}

      {/* Rendered above the submission form: a document request is time-bound and the submission
          window usually is not, so the thing with a deadline goes first. It gates nothing. */}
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

      <SubmissionShell
        step={submissionStep}
        expectedUserId={session.user.id}
        competitionId={view.competitionId}
        registrationId={registrationId}
        windowOpen={view.windowOpen}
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
    </main>
  );
}
