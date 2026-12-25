import type { Metadata } from "next";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { wordsIn } from "@/lib/language/words";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { ResetLinkErrorState } from "./reset-link-error-state";
import { ResetPasswordForm } from "./reset-password-form";

// The reset token is in this page's URL, so the browser must not hand it on in a Referer header.
export const metadata: Metadata = { title: "Password baru · Lombakita", referrer: "no-referrer" };

// Does not look the token up on load: a page view must not spend or reveal a link. The server
// judges it when the new password is submitted.
export default async function ResetPasswordPage(props: {
  searchParams?: Promise<{ token?: string }>;
}) {
  const searchParams = await props.searchParams;
  const token = typeof searchParams?.token === "string" ? searchParams.token : "";
  const language = await readRequestLanguage();
  const words = wordsIn(PASSWORD_WORDS, language);

  return (
    <AuthPageFrame>
      {token ? (
        <ResetPasswordForm token={token} />
      ) : (
        <ResetLinkErrorState
          title={words.invalidResetLinkHeading}
          description={words.incompleteResetLinkNotice}
        />
      )}
    </AuthPageFrame>
  );
}
