import { redirect } from "next/navigation";
import { InstitutionTeamShell } from "@/components/institution/institution-team-shell";
import { requireRolePage } from "@/server/auth/page-guard";
import {
  isInstitutionAdminBySlug,
  isInstitutionOwnerBySlug,
} from "@/server/institution-members/member-service";
import { loadInstitutionVerificationSummaryBySlug } from "@/server/institution-workspace/institution-service";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";

type InstitutionTeamPageProps = {
  params: Promise<{ institutionSlug: string }>;
};

export default async function InstitutionTeamPage({ params }: InstitutionTeamPageProps) {
  const { institutionSlug } = await params;
  const teamPath = `/institution/${institutionSlug}/team`;

  // Only recruiter-verified accounts can ever own or staff an institution.
  const session = await requireRolePage("recruiter", { callbackPath: teamPath });

  // Member administration and invitation issuance are both owner-or-staff per
  // institution_invitation_step_2_3.issuer_roles.
  const isAdmin = await isInstitutionAdminBySlug(session.user.id, institutionSlug);
  if (!isAdmin) {
    redirect("/");
  }

  const actorIsOwner = await isInstitutionOwnerBySlug(session.user.id, institutionSlug);
  const summary = await loadInstitutionVerificationSummaryBySlug(institutionSlug);
  const logoUrl = await resolveInstitutionMediaUrl(summary?.logoR2Key ?? null);

  return (
    <InstitutionTeamShell
      institutionSlug={institutionSlug}
      actorUserId={session.user.id}
      institutionName={summary?.displayName || institutionSlug}
      logoUrl={logoUrl}
      actorIsOwner={actorIsOwner}
    />
  );
}
