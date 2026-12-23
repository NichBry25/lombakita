import { InstitutionSettingsShell } from "@/components/institution/institution-settings-shell";
import { requireRolePage } from "@/server/auth/page-guard";
import { isInstitutionOwnerBySlug } from "@/server/institution-members/member-service";
import { loadInstitutionVerificationSummaryBySlug } from "@/server/institution-workspace/institution-service";
import { resolveInstitutionLogoUrl } from "@/server/institution-workspace/institution-media-urls";
import { redirect } from "next/navigation";

type InstitutionSettingsPageProps = {
  params: Promise<{
    institutionSlug: string;
  }>;
};

export default async function InstitutionSettingsPage({ params }: InstitutionSettingsPageProps) {
  const { institutionSlug } = await params;
  const settingsPath = `/institution/${institutionSlug}/settings`;

  // Only recruiter-verified accounts can ever own or staff an institution.
  const session = await requireRolePage("recruiter", { callbackPath: settingsPath });

  // Settings is owner-only per institution_workspace_shell_step_2_2.settings_authorization_rule.
  // Redirect non-owners (including staff and recruiters from other institutions) before render.
  const isOwner = await isInstitutionOwnerBySlug(session.user.id, institutionSlug);
  if (!isOwner) {
    redirect("/");
  }

  const summary = await loadInstitutionVerificationSummaryBySlug(institutionSlug);
  const logoUrl = summary ? await resolveInstitutionLogoUrl(summary.institutionId) : null;

  return (
    <InstitutionSettingsShell
      institutionSlug={institutionSlug}
      expectedUserId={session.user.id}
      tickPath={summary?.tickPath ?? null}
      institutionName={summary?.displayName || institutionSlug}
      logoUrl={logoUrl}
    />
  );
}
