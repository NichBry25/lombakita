import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { InstitutionCompetitionDetailShell } from "@/components/institution/institution-competition-detail-shell";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { CompetitionError } from "@/server/competitions/competition-core";
import { getCompetitionIdByInstitutionAndSlug } from "@/server/competitions/competition-service";
import { resolveCompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import { isInstitutionAdminBySlug } from "@/server/institution-members/member-service";
import { getOrganizerFreezeNotice } from "@/server/competitions/competition-report-service";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { loadFeeConsentBanner } from "@/server/finance/organiser-fee-consent";
import { readRequestLanguage } from "@/server/language/request-language";
import { detailLinimasaNodes } from "@/app/competitions/[institutionSlug]/[slug]/detail-hosted-parts";

type Props = { params: Promise<{ institutionSlug: string; competitionSlug: string }> };

export default async function InstitutionCompetitionDetailPage({ params }: Props) {
  const { institutionSlug, competitionSlug } = await params;
  const path = `/institution/${institutionSlug}/competitions/${competitionSlug}`;
  const session = await requireRolePage("recruiter", { callbackPath: path });
  const isAdmin = await isInstitutionAdminBySlug(session.user.id, institutionSlug);
  if (!isAdmin) {
    redirect("/");
  }

  let competitionId: string;
  try {
    competitionId = await getCompetitionIdByInstitutionAndSlug(institutionSlug, competitionSlug);
  } catch (error) {
    if (error instanceof AccessError && error.code === "account_state_unavailable") throw error;
    if (isRedirectError(error)) throw error;
    if (error instanceof CompetitionError || error instanceof AccessError) notFound();
    throw error;
  }

  // The first paint's answer. The shell refreshes it from the competition read after every
  // mutation, but a control that starts out claiming "ready" and corrects itself one request later
  // has already lied to whoever pressed it.
  const publishReadiness = await resolveCompetitionPublishReadiness(session.user.id, competitionId);

  const freezeNotice = await getOrganizerFreezeNotice(session.user.id, competitionId);
  const freezeNoticeView = freezeNotice
    ? { ...freezeNotice, decisionDueAt: freezeNotice.decisionDueAt?.toISOString() ?? null }
    : null;

  // A competition with a public page shows the same Linimasa that page shows, rounds included. A
  // draft has none yet, and the shell draws its fixed dates instead.
  const publicDetail = await getPublicCompetitionDetail(institutionSlug, competitionSlug);
  const now = new Date();
  const language = await readRequestLanguage();
  const publicLinimasaNodes = publicDetail
    ? detailLinimasaNodes(publicDetail, now, language)
    : null;
  const feeConsentBanner = await loadFeeConsentBanner(competitionId, now);

  return (
    <InstitutionCompetitionDetailShell
      publicLinimasaNodes={publicLinimasaNodes}
      primaryTopic={publicDetail?.topics[0] ?? null}
      nowIso={now.toISOString()}
      institutionSlug={institutionSlug}
      competitionId={competitionId}
      expectedUserId={session.user.id}
      initialPublishReadiness={publishReadiness}
      freezeNotice={freezeNoticeView}
      feeConsentBanner={feeConsentBanner}
    />
  );
}
