import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ButtonLink, Feedback } from "@/components/ui";
import { isSelfServiceRole } from "@/lib/access/roles";
import { wordsIn } from "@/lib/language/words";
import { AUTH_PAGE_TITLE_WORDS } from "@/lib/language/words/auth-page-title-words";
import { ROLE_STEP_WORDS } from "@/lib/language/words/role-step-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";
import { sameSitePathOr } from "@/lib/session/return-path";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { getCandidateProfile } from "@/server/candidate/candidate-profile-service";
import { readRequestLanguage } from "@/server/language/request-language";
import {
  dashboardPathForRole,
  getUnverifiedRoles,
  isVerifiableRole,
} from "@/server/auth/role-verification";
import { VerifyRoleForm, type RegisteredContact } from "./verify-role-form";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(AUTH_PAGE_TITLE_WORDS, language);
  return { title: words.roleVerification };
}

// The host step shows only the name and phone from sign-up, so no other profile field reaches the
// browser.
const readRegisteredContact = async (userId: string): Promise<RegisteredContact | null> => {
  const profile = await getCandidateProfile(userId);
  if (!profile) {
    return null;
  }
  return { fullName: profile.fullName, phoneNumber: profile.phoneNumber };
};

// Adds a participant role to the signed-in account. The participant step collects the four sign-up
// details, and the host step shows the name and phone from sign-up with the optional Email
// organisasi.
export default async function VerifyRolePage(props: {
  searchParams?: Promise<{ as?: string; callbackUrl?: string }>;
}) {
  const session = await requireActiveSessionPage({ callbackPath: "/" });

  // Only a self-service account may acquire a participant role. Operational accounts still carry
  // the candidate or recruiter verification they were created with, but must not collect another
  // — mirrors the role gate on the completion endpoint.
  if (!isSelfServiceRole(session.user.role)) {
    redirect("/");
  }

  const searchParams = await props.searchParams;
  const asParam = searchParams?.as;
  // A competition page sends a host here with its own address, to return to once the role is added.
  const checkedReturnPath = sameSitePathOr(searchParams?.callbackUrl, "");
  const returnPath = checkedReturnPath === "" ? null : checkedReturnPath;
  const backHref = returnPath ?? "/";
  const language = await readRequestLanguage();
  const words = wordsIn(ROLE_STEP_WORDS, language);
  const { backButton } = wordsIn(SIGN_IN_WORDS, language);

  if (!isVerifiableRole(asParam)) {
    return (
      <AuthPageFrame>
        <div className="auth-state auth-state-centered stack-md">
          <span className="auth-state-icon" data-tone="error" aria-hidden="true">
            !
          </span>
          <div className="stack-xs">
            <h1>{words.roleCheckHeading}</h1>
            <Feedback tone="error">
              {words.unknownRole.beforeParameter}
              <code>?as=</code>
              {words.unknownRole.beforeChoices}
              <code>?as=candidate</code>
              {words.unknownRole.betweenChoices}
              <code>?as=recruiter</code>.
            </Feedback>
          </div>
          <ButtonLink href={backHref} variant="outline">
            {backButton}
          </ButtonLink>
        </div>
      </AuthPageFrame>
    );
  }

  const role = asParam;
  const unverified = await getUnverifiedRoles(session.user.id);

  // If the role is already verified for this account, send the user on. Avoids a confusing
  // "complete verification" button that would 409 immediately on submit.
  if (!unverified.includes(role)) {
    redirect(returnPath ?? dashboardPathForRole(role));
  }

  const registeredContact =
    role === "recruiter" ? await readRegisteredContact(session.user.id) : null;

  return (
    <AuthPageFrame>
      <div className="stack-md">
        <header className="auth-entry-header">
          <h1>{words.roleHeadings[role]}</h1>
        </header>

        <VerifyRoleForm
          role={role}
          expectedUserId={session.user.id}
          returnPath={returnPath}
          registeredContact={registeredContact}
        />
        <ButtonLink href={backHref} variant="link" size="sm">
          {backButton}
        </ButtonLink>
      </div>
    </AuthPageFrame>
  );
}
