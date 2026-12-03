import type { Metadata } from "next";
import { ButtonLink, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Tambah lomba · Lombakita" };

export default function AddCompetitionPage() {
  return (
    <main className="page-shell app-page">
      <PageHeader title="Mau menambahkan lomba?" />

      <section className="content-section stack-md" aria-labelledby="manage-choice-heading">
        <h2 id="manage-choice-heading">Kelola di Lombakita</h2>
        <p>Pendaftaran, tim dan pembayaran berjalan di Lombakita.</p>
        <div>
          <ButtonLink href="/recruiter-dashboard" variant="primary">
            Kelola di Lombakita
          </ButtonLink>
        </div>
      </section>

      <section className="content-section stack-md" aria-labelledby="showcase-choice-heading">
        <h2 id="showcase-choice-heading">Hanya tampilkan di Lombakita</h2>
        <p>Kamu bagikan info lomba dari luar. Pendaftaran tetap di situs penyelenggara.</p>
        <div>
          <ButtonLink href="/repost/baru" variant="outline">
            Hanya tampilkan di Lombakita
          </ButtonLink>
        </div>
      </section>
    </main>
  );
}
