import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ButtonLink, Icon } from "@/components/ui";
import { isOperationalRole } from "@/lib/access/roles";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { accountHasPassword } from "@/server/auth/password-reset";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "Ubah password · Lombakita" };

const CHANGE_PASSWORD_PATH = "/auth/change-password";

// Does not go through requireRolePage: any signed-in account may change its own password, and the
// MFA gate for operational roles is applied here by hand so the challenge can send them back.
export default async function ChangePasswordPage() {
  const session = await requireActiveSessionPage({ callbackPath: CHANGE_PASSWORD_PATH });

  if (isOperationalRole(session.user.role) && session.user.mfaStatus !== "satisfied") {
    redirect(`/auth/mfa/challenge?callbackUrl=${encodeURIComponent(CHANGE_PASSWORD_PATH)}`);
  }

  const hasPassword = await accountHasPassword(session.user.id);

  return (
    <AuthPageFrame>
      {hasPassword ? (
        <ChangePasswordForm expectedUserId={session.user.id} />
      ) : (
        <div className="auth-state auth-state-centered stack-md">
          <span className="auth-state-icon" aria-hidden="true">
            <Icon name="info" size="lg" />
          </span>
          <div className="stack-xs">
            <h1>Akun Anda masuk dengan Google</h1>
            <p>
              Akun ini tidak memiliki password, jadi tidak ada yang bisa diubah. Masuk lewat tombol
              &apos;Lanjut dengan Google&apos;.
            </p>
          </div>
          <ButtonLink href="/" variant="outline">
            Kembali
          </ButtonLink>
        </div>
      )}
    </AuthPageFrame>
  );
}
