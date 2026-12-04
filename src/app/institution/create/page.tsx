import { InstitutionWorkspaceShell } from "@/components/institution/institution-workspace-shell";
import { sameSitePathOr } from "@/lib/session/return-path";
import { requireRolePage } from "@/server/auth/page-guard";

const INSTITUTION_CREATE_PATH = "/institution/create";
const VERIFY_RECRUITER_ROLE_PATH = "/auth/verify-role?as=recruiter";

type InstitutionCreatePageProps = {
  searchParams?: Promise<{ callbackUrl?: string }>;
};

// A caller such as the claim page sends the host here with its own address, so the host lands back
// on it after the workspace exists. The sign-in and role-verification hops carry this page's
// address with that return path.
export default async function InstitutionCreatePage(props: InstitutionCreatePageProps) {
  const searchParams = await props.searchParams;
  const returnPath = sameSitePathOr(searchParams?.callbackUrl, "");
  const createPath = returnPath
    ? `${INSTITUTION_CREATE_PATH}?callbackUrl=${encodeURIComponent(returnPath)}`
    : INSTITUTION_CREATE_PATH;
  const missingRoleRedirect = returnPath
    ? `${VERIFY_RECRUITER_ROLE_PATH}&callbackUrl=${encodeURIComponent(createPath)}`
    : VERIFY_RECRUITER_ROLE_PATH;

  const session = await requireRolePage("recruiter", {
    callbackPath: createPath,
    missingRoleRedirect,
  });

  return (
    <InstitutionWorkspaceShell
      expectedUserId={session.user.id}
      returnPath={returnPath === "" ? null : returnPath}
    />
  );
}
