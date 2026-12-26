import type { Metadata } from "next";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { wordsIn } from "@/lib/language/words";
import { AUTH_PAGE_TITLE_WORDS } from "@/lib/language/words/auth-page-title-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { ForgotPasswordForm } from "./forgot-password-form";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(AUTH_PAGE_TITLE_WORDS, language);
  return { title: words.forgotPassword };
}

export default async function ForgotPasswordPage(props: {
  searchParams?: Promise<{ email?: string }>;
}) {
  const searchParams = await props.searchParams;
  const initialEmail = typeof searchParams?.email === "string" ? searchParams.email : "";

  return (
    <AuthPageFrame>
      <ForgotPasswordForm initialEmail={initialEmail} />
    </AuthPageFrame>
  );
}
