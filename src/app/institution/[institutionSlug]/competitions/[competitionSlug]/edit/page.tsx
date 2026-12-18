import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { InstitutionCompetitionEditShell } from "@/components/institution/institution-competition-edit-shell";
import { CompetitionCabangEditor } from "@/components/institution/competition-cabang-editor";
import { CompetitionRoundsEditor } from "@/components/institution/competition-rounds-editor";
import { CompetitionRequiredDocumentsEditor } from "@/components/institution/competition-required-documents-editor";
import { CompetitionEligibilityEditor } from "@/components/institution/competition-eligibility-editor";
import { CompetitionFeeSection } from "@/components/institution/competition-fee-section";
import { CompetitionContactsEditor } from "@/components/institution/competition-contacts-editor";
import {
  getCompetitionStepHref,
  type CompetitionStep,
} from "@/components/institution/competition-steps";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { CompetitionError } from "@/server/competitions/competition-core";
import { listCompetitionImages } from "@/server/competitions/competition-image-service";
import { getCompetitionIdByInstitutionAndSlug } from "@/server/competitions/competition-service";
import { getHostedCategoriesForEditor } from "@/server/competitions/hosted-cabang-service";
import { resolveCompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import { isInstitutionAdminBySlug } from "@/server/institution-members/member-service";

type Props = {
  params: Promise<{ institutionSlug: string; competitionSlug: string }>;
  searchParams?: Promise<{ langkah?: string | string[]; baca?: string | string[] }>;
};

// Only a single one-digit step is a step; anything else lets the shell pick where a draft resumes.
const parseCompetitionStep = (langkah: string | string[] | undefined): CompetitionStep | null => {
  if (typeof langkah !== "string" || !/^[1-5]$/.test(langkah)) return null;
  return Number(langkah) as CompetitionStep;
};

export default async function InstitutionCompetitionEditPage({ params, searchParams }: Props) {
  const { institutionSlug, competitionSlug } = await params;
  const path = `/institution/${institutionSlug}/competitions/${competitionSlug}/edit`;
  const session = await requireRolePage("recruiter", { callbackPath: path });
  const isAdmin = await isInstitutionAdminBySlug(session.user.id, institutionSlug);
  if (!isAdmin) {
    redirect("/");
  }
  const query = await searchParams;
  const step = parseCompetitionStep(query?.langkah);
  const readerStartsOpen = query?.baca === "1";

  let competitionId: string;
  try {
    competitionId = await getCompetitionIdByInstitutionAndSlug(institutionSlug, competitionSlug);
  } catch (error) {
    if (error instanceof AccessError && error.code === "account_state_unavailable") throw error;
    if (isRedirectError(error)) throw error;
    if (error instanceof CompetitionError || error instanceof AccessError) notFound();
    throw error;
  }

  // The first paint's answer. The shell refreshes it from the competition read after every save,
  // which is what makes the control reflect the state that was just written rather than the state
  // the form was opened on.
  const publishReadiness = await resolveCompetitionPublishReadiness(session.user.id, competitionId);
  const images = await listCompetitionImages(competitionId);
  const { categories } = await getHostedCategoriesForEditor(session.user.id, competitionId);
  const primaryTopic = categories[0]?.topics[0] ?? null;

  return (
    <InstitutionCompetitionEditShell
      institutionSlug={institutionSlug}
      competitionId={competitionId}
      expectedUserId={session.user.id}
      initialPublishReadiness={publishReadiness}
      initialImages={images}
      readerStartsOpen={readerStartsOpen}
      primaryTopic={primaryTopic}
      step={step}
      stepChildren={{
        2: (
          <>
            <div id="cabang-lomba">
              <CompetitionCabangEditor
                competitionId={competitionId}
                expectedUserId={session.user.id}
              />
            </div>
            <div id="kelayakan">
              <CompetitionEligibilityEditor
                competitionId={competitionId}
                expectedUserId={session.user.id}
              />
            </div>
            <div id="dokumen-peserta">
              <CompetitionRequiredDocumentsEditor
                competitionId={competitionId}
                expectedUserId={session.user.id}
              />
            </div>
          </>
        ),
        3: (
          <div id="tahapan">
            <CompetitionRoundsEditor
              competitionId={competitionId}
              expectedUserId={session.user.id}
            />
          </div>
        ),
        4: (
          <div id="biaya-pendaftaran">
            <CompetitionFeeSection
              competitionId={competitionId}
              expectedUserId={session.user.id}
              cabangStepHref={getCompetitionStepHref(institutionSlug, competitionSlug, 2)}
            />
          </div>
        ),
      }}
      contactEditor={
        <CompetitionContactsEditor competitionId={competitionId} expectedUserId={session.user.id} />
      }
    >
      <CompetitionCabangEditor competitionId={competitionId} expectedUserId={session.user.id} />
      <CompetitionRoundsEditor competitionId={competitionId} expectedUserId={session.user.id} />
      <CompetitionEligibilityEditor
        competitionId={competitionId}
        expectedUserId={session.user.id}
      />
      <CompetitionRequiredDocumentsEditor
        competitionId={competitionId}
        expectedUserId={session.user.id}
      />
      <CompetitionFeeSection competitionId={competitionId} expectedUserId={session.user.id} />
    </InstitutionCompetitionEditShell>
  );
}
