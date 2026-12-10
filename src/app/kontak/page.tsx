import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui";
import { COMPANY } from "@/config/company";
import { INDEXABLE_ROBOTS } from "@/config/indexable-routes";

const TITLE = "Kontak · Lombakita";
const DESCRIPTION =
  "Cara menghubungi tim Lombakita melalui email dukungan untuk pertanyaan, keluhan, atau sengketa terkait layanan.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: INDEXABLE_ROBOTS,
  alternates: { canonical: "/kontak" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/kontak", type: "website" },
};

/**
 * How to reach Lombakita: the support email, named in the first sentence where a visitor looks for
 * it, and what the competition organisers handle instead.
 */
export default function ContactPage() {
  return (
    <main>
      <section className="brand-band document-hero">
        <div className="content-shell document-hero-inner">
          <h1>Kontak</h1>
          <p>
            Gunakan email <a href={`mailto:${COMPANY.supportEmail}`}>{COMPANY.supportEmail}</a>{" "}
            untuk pertanyaan, keluhan, atau sengketa terkait layanan.
          </p>
        </div>
      </section>

      <div className="page-shell document-page">
        <section className="stack-md">
          <div className="stack-xs">
            <h2 className="section-title">Hal yang diurus penyelenggara kompetisi</h2>
          </div>
          <div className="document-clause stack-sm">
            <p>
              Biaya pendaftaran ditetapkan dan diterima langsung oleh institusi penyelenggara
              kompetisi, bukan oleh Lombakita. Pertanyaan tentang jumlah biaya, verifikasi bukti
              transfer, jadwal, penilaian, dan hasil lomba dijawab oleh penyelenggara kompetisi yang
              bersangkutan.
            </p>
            <p>
              Hubungi kami untuk hal yang berkaitan dengan akun, penangguhan akun, data pribadi
              Anda, atau jika penyelenggara kompetisi tidak dapat dihubungi.
            </p>
          </div>
        </section>

        <ButtonLink href="/" variant="outline">
          Kembali
        </ButtonLink>
      </div>
    </main>
  );
}
