import type { Metadata } from "next";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ButtonLink, Icon } from "@/components/ui";

export const metadata: Metadata = { title: "Verifikasi email · Lombakita" };

export default function VerifyRequestPage() {
  return (
    <AuthPageFrame>
      <div className="auth-state auth-state-centered stack-md">
        <span className="auth-state-icon" aria-hidden="true">
          <Icon name="inbox" size="lg" />
        </span>
        <div className="stack-xs">
          <h1>Periksa email Anda</h1>
          <p>
            Jika Anda baru mendaftar, kami telah mengirim email verifikasi akun. Periksa juga folder
            spam bila pesan belum terlihat.
          </p>
        </div>
        <ButtonLink href="/auth/login" variant="outline">
          Kembali ke halaman masuk
        </ButtonLink>
      </div>
    </AuthPageFrame>
  );
}
