import type { Metadata } from "next";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ButtonLink, Icon } from "@/components/ui";

export const metadata: Metadata = { title: "Verifikasi email · Lombakita" };

export default function VerifyEmailPage() {
  return (
    <AuthPageFrame>
      <div className="auth-state auth-state-centered stack-md">
        <span className="auth-state-icon" aria-hidden="true">
          <Icon name="info" size="lg" />
        </span>
        <div className="stack-xs">
          <h1>Tautan ini sudah tidak dipakai</h1>
          <p>
            Lombakita sekarang memverifikasi email dengan kode. Masuk dengan email dan password
            Anda, lalu minta kode verifikasi.
          </p>
        </div>
        <ButtonLink href="/auth/login" variant="primary">
          Ke halaman masuk
        </ButtonLink>
      </div>
    </AuthPageFrame>
  );
}
