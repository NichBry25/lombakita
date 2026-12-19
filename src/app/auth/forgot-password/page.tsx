import type { Metadata } from "next";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Atur ulang password · Lombakita" };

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
