import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { InstitutionCompetitionEditShell } from "@/components/institution/institution-competition-edit-shell";
import { CompetitionCabangEditor } from "@/components/institution/competition-cabang-editor";
import { CompetitionRoundsEditor } from "@/components/institution/competition-rounds-editor";
import { CompetitionRequiredDocumentsEditor } from "@/components/institution/competition-required-documents-editor";
import { CompetitionEligibilityEditor } from "@/components/institution/competition-eligibility-editor";
import { CompetitionFeeSection } from "@/components/institution/competition-fee-section";
import { CompetitionContactsEditor } from "@/components/institution/competition-contacts-editor";
import type { CompetitionStep } from "@/components/institution/competition-steps";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { CompetitionError } from "@/server/competitions/competition-core";
import { listCompetitionImages } from "@/server/competitions/competition-image-service";
import { getCompetitionIdByInstitutionAndSlug } from "@/server/competitions/competition-service";
import { resolveCompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import {
  isInstitutionAdminBySlug,
  isInstitutionOwnerBySlug,
} from "@/server/institution-members/member-service";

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
  const viewerIsOwner = await isInstitutionOwnerBySlug(session.user.id, institutionSlug);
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

  return (
    <InstitutionCompetitionEditShell
      institutionSlug={institutionSlug}
      competitionId={competitionId}
      expectedUserId={session.user.id}
      initialPublishReadiness={publishReadiness}
      viewerIsOwner={viewerIsOwner}
      initialImages={images}
      readerStartsOpen={readerStartsOpen}
      step={step}
      stepChildren={{
        2: (
          <>
            <CompetitionCabangEditor
              competitionId={competitionId}
              expectedUserId={session.user.id}
            />
            <CompetitionEligibilityEditor
              competitionId={competitionId}
              expectedUserId={session.user.id}
            />
            <CompetitionRequiredDocumentsEditor
              competitionId={competitionId}
              expectedUserId={session.user.id}
            />
          </>
        ),
        3: (
          <CompetitionRoundsEditor competitionId={competitionId} expectedUserId={session.user.id} />
        ),
        4: <CompetitionFeeSection competitionId={competitionId} expectedUserId={session.user.id} />,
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
