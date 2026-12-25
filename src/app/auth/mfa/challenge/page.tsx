import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { isOperationalRole } from "@/lib/access/roles";
import { wordsIn } from "@/lib/language/words";
import { AUTH_PAGE_TITLE_WORDS } from "@/lib/language/words/auth-page-title-words";
import { sameSitePathOr } from "@/lib/session/return-path";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";
import { MfaChallengeForm } from "./mfa-challenge-form";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(AUTH_PAGE_TITLE_WORDS, language);
  return { title: words.twoStepChallenge };
}

const defaultDestination = (role: string): string => (role === "platform_ops" ? "/admin" : "/");

// Does NOT go through requireRolePage for the same reason /auth/mfa/enroll does not — this page is
// exactly what an account in "challenge_required" must be able to reach.
export default async function MfaChallengePage(props: {
  searchParams?: Promise<{ callbackUrl?: string }>;
}) {
  const session = await requireActiveSessionPage({ callbackPath: "/auth/mfa/challenge" });

  if (!isOperationalRole(session.user.role)) {
    redirect("/");
  }

  const searchParams = await props.searchParams;
  const callbackUrl = sameSitePathOr(
    searchParams?.callbackUrl,
    defaultDestination(session.user.role),
  );

  if (session.user.mfaStatus === "satisfied") {
    redirect(callbackUrl);
  }
  if (session.user.mfaStatus === "enrolment_required") {
    redirect(`/auth/mfa/enroll?callbackUrl=${encodeURIComponent(callbackUrl)}`);
  }

  return (
    <AuthPageFrame>
      {/* The heading lives in the form, not here: it names the step the operator is on, and the
          form is what knows which step that is. */}
      <MfaChallengeForm callbackUrl={callbackUrl} />
    </AuthPageFrame>
  );
}
