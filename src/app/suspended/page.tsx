import { ButtonLink } from "@/components/ui";
import { COMPANY } from "@/config/company";

const SUPPORT_EMAIL = COMPANY.supportEmail;

export default function SuspendedPage() {
  return (
    <main>
      <div className="page-shell suspension-content">
        <div className="suspension-notice">
          <span className="suspension-mark" aria-hidden="true">
            !
          </span>
          <h1>Akun Anda ditangguhkan</h1>
        </div>

        <section className="stack-md">
          <div className="stack-sm">
            <h2 className="section-title">Hubungi dukungan</h2>
            <p className="muted-copy">
              Jika Anda merasa penangguhan ini keliru atau ingin mengajukan banding, hubungi tim
              dukungan Lombakita melalui email berikut:
            </p>
            <a className="support-email data-text" href={`mailto:${SUPPORT_EMAIL}`}>
              {SUPPORT_EMAIL}
            </a>
          </div>
          <div className="stack-sm">
            <h3 className="appeal-title">Cara mengajukan banding</h3>
            <ol className="appeal-steps">
              <li>1. Kirim email ke alamat dukungan di atas dari alamat email akun Anda.</li>
              <li>2. Tuliskan nama akun dan jelaskan secara singkat keberatan Anda.</li>
              <li>
                3. Tim Lombakita akan meninjau permintaan banding Anda dan membalas melalui email.
              </li>
            </ol>
          </div>
        </section>

        <ButtonLink href="/" variant="outline">
          Kembali
        </ButtonLink>
      </div>
    </main>
  );
}
