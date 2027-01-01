import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { CompetitionError } from "@/server/competitions/competition-core";
import { getCompetitionIdentityByInstitutionAndSlug } from "@/server/competitions/competition-service";
import { isDocumentAskingPausedUntilStart } from "@/server/registration-documents/registration-document-core";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getRegistrationReview } from "@/server/participants/review-service";
import { getParticipantRemovalPanelData } from "@/server/participants/participant-removal-service";
import {
  ParticipantRemovalPanel,
  type ParticipantRemovalPanelState,
} from "@/components/participants/participant-removal-panel";
import { getResultForInstitution } from "@/server/participants/result-service";
import { holdsEntryInCompetition } from "@/server/participants/competition-entry-reads";
import { hasRegistrationInCompetition } from "@/server/participants/participant-service";
import { getSubmissionForInstitution } from "@/server/participants/submission-file-service";
import { listDocumentRequestsForCompetition } from "@/server/registration-documents/registration-document-service";
import { OrganiserDocumentRequestPanel } from "@/components/registration-documents/organiser-document-request-panel";
import { OrganiserSubmissionPanel } from "@/components/submissions/organiser-submission-panel";
import { ReviewForm } from "./review-form";
import { ResultForm } from "./result-form";
import { Feedback, TileHeader } from "@/components/ui";
import { CompetitionTopicTile } from "@/components/institution/competition-topic-tile";
import { readRequestLanguage } from "@/server/language/request-language";
import { wordsIn } from "@/lib/language/words";
import { PARTICIPANT_LIST_WORDS } from "@/lib/language/words/participant-list-words";
import { HOST_IS_ENTRANT_WORDS } from "@/lib/language/words/host-is-entrant-words";

type Props = {
  params: Promise<{ institutionSlug: string; competitionSlug: string; registrationId: string }>;
};

export default async function RegistrationReviewPage({ params }: Props) {
  const { institutionSlug, competitionSlug, registrationId } = await params;

  const listPath = `/institution/${institutionSlug}/competitions/${competitionSlug}/participants`;
  const selfPath = `${listPath}/${registrationId}`;

  const session = await requireRolePage("recruiter", { callbackPath: selfPath });

  const db = getDb();
  let institutionId: string;
  try {
    ({ institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug.trim().toLowerCase(),
      db,
    ));
  } catch (e) {
    if (e instanceof AccessError && e.code === "account_state_unavailable") throw e;
    if (e instanceof AccessError) redirect("/");
    throw e;
  }

  let competitionId: string;
  let competitionStatus: string;
  let registrationEndAt: Date | null;
  let eventStartAt: Date | null;
  let primaryTopic: string | null;
  try {
    ({
      id: competitionId,
      status: competitionStatus,
      registrationEndAt = null,
      eventStartAt = null,
      primaryTopic = null,
    } = await getCompetitionIdentityByInstitutionAndSlug(institutionSlug, competitionSlug, db));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof CompetitionError) notFound();
    throw error;
  }

  // Asked before any participant read, so this page never meets a refusal of its own services.
  if (await holdsEntryInCompetition(db, session.user.id, competitionId)) {
    const registrationExists = await hasRegistrationInCompetition(
      institutionId,
      competitionId,
      registrationId,
      db,
    );
    if (!registrationExists) notFound();
    const language = await readRequestLanguage();
    return (
      <main className="page-shell app-page card-stack-page participant-review-page">
        <TileHeader
          tile={<CompetitionTopicTile topic={primaryTopic} />}
          title={wordsIn(PARTICIPANT_LIST_WORDS, language).detail.title}
          backHref={listPath}
          language={language}
        />
        <Feedback tone="info">{wordsIn(HOST_IS_ENTRANT_WORDS, language).notice}</Feedback>
      </main>
    );
  }

  // Cross-institution competition/registration collapses to null → 404 (no info leak).
  const [review, resultCtx, documentRequests, submission] = await Promise.all([
    getRegistrationReview(institutionId, session.user.id, competitionId, registrationId, db),
    getResultForInstitution(institutionId, session.user.id, competitionId, registrationId, db),
    listDocumentRequestsForCompetition(
      institutionId,
      session.user.id,
      competitionId,
      { registrationId },
      db,
    ),
    getSubmissionForInstitution(institutionId, session.user.id, competitionId, registrationId, db),
  ]);
  if (!review) {
    notFound();
  }

  const removal = await getParticipantRemovalPanelData(
    {
      institutionId,
      actorUserId: session.user.id,
      competitionId,
      registrationId,
      now: new Date(),
    },
    db,
  );
  const removalPanelState: ParticipantRemovalPanelState | null =
    removal.kind === "hidden"
      ? null
      : removal.kind === "removed"
        ? { ...removal, removedAt: removal.removedAt.toISOString() }
        : removal;

  const language = await readRequestLanguage();
  const words = wordsIn(PARTICIPANT_LIST_WORDS, language).detail;

  const reviewApiPath = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/registrations/${registrationId}/review`;
  const resultApiBase = `/api/v1/institutions/${institutionSlug}/competitions/${competitionId}/registrations/${registrationId}/result`;

  return (
    <main className="page-shell app-page card-stack-page participant-review-page">
      <TileHeader
        tile={<CompetitionTopicTile topic={primaryTopic} />}
        title={words.title}
        subLine={words.subLine}
        backHref={listPath}
        language={language}
      />
      {/* The work comes before the verdict: a reviewer should read the submission, then judge it. */}
      <OrganiserSubmissionPanel
        expectedUserId={session.user.id}
        institutionSlug={institutionSlug}
        competitionId={competitionId}
        registrationId={registrationId}
        submission={
          submission === null
            ? null
            : {
                fileName: submission.fileName,
                fileErased: submission.fileErased,
                description: submission.description,
                fileSizeBytes: submission.fileSizeBytes,
                version: submission.version,
                submittedAt: submission.submittedAt,
                canRenderInline: submission.canRenderInline,
              }
        }
      />
      <ReviewForm
        expectedUserId={session.user.id}
        apiPath={reviewApiPath}
        initialStatus={review.internalReviewStatus}
        initialNotes={review.internalNotes}
        registrationType={review.registrationType}
        teamName={review.teamName}
        activeMemberCount={review.activeMemberCount}
      />
      <OrganiserDocumentRequestPanel
        expectedUserId={session.user.id}
        institutionSlug={institutionSlug}
        competitionId={competitionId}
        registrationId={registrationId}
        isTeam={review.registrationType === "team"}
        askingPausedUntilStart={isDocumentAskingPausedUntilStart(
          { status: competitionStatus, registrationEndAt, eventStartAt },
          new Date(),
        )}
        requests={documentRequests.map((request) => ({
          id: request.id,
          title: request.title,
          instructions: request.instructions,
          dueAt: request.dueAt.toISOString(),
          status: request.status,
          displayStatus: request.display.status,
          isOverdue: request.display.isOverdue,
          isLate: request.display.isLate,
          reviewNote: request.reviewNote,
          revisionCount: request.revisionCount,
          files: request.files.map((file) => ({
            id: file.id,
            originalFileName: file.originalFileName,
            fileSizeBytes: file.fileSizeBytes,
            createdAt: file.createdAt.toISOString(),
            uploaderName: file.uploaderName,
          })),
        }))}
      />
      <ResultForm
        expectedUserId={session.user.id}
        apiBasePath={resultApiBase}
        initialStatus={resultCtx?.resultStatus ?? "draft"}
        initialLabel={resultCtx?.resultLabel ?? null}
        initialNotes={resultCtx?.resultNotes ?? null}
        initialIsWinner={resultCtx?.isWinner ?? false}
        registrationType={review.registrationType}
        teamName={review.teamName}
        activeMemberCount={review.activeMemberCount}
      />
      {removalPanelState === null ? null : (
        <ParticipantRemovalPanel
          expectedUserId={session.user.id}
          institutionSlug={institutionSlug}
          competitionId={competitionId}
          registrationId={registrationId}
          state={removalPanelState}
        />
      )}
    </main>
  );
}
