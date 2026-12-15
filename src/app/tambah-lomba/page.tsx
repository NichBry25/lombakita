import type { Metadata } from "next";
import Link from "next/link";
import { Icon, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Tambah lomba · Lombakita" };

// Each choice is one panel, and the whole panel is the link. Kelola is the filled one because it
// is the main way to add a competition.
export default function AddCompetitionPage() {
  return (
    <main className="page-shell app-page add-competition-page">
      <PageHeader title="Mau menambahkan lomba?" backHref="/competitions" backName="Jelajahi" />

      <div className="add-competition-choices">
        <Link
          href="/repost/baru"
          className="add-competition-choice"
          aria-labelledby="showcase-choice-heading"
          aria-describedby="showcase-choice-line"
        >
          <span className="add-competition-choice-top">
            <Icon name="repeat" className="add-competition-choice-icon" aria-hidden="true" />
            <span className="add-competition-choice-arrow" aria-hidden="true">
              <Icon name="arrow-right" size="sm" />
            </span>
          </span>
          <h2 id="showcase-choice-heading">Repost</h2>
          <p id="showcase-choice-line">
            Anda bagikan info lomba dari luar. Pendaftaran tetap di situs penyelenggara.
          </p>
        </Link>

        <Link
          href="/recruiter-dashboard"
          className="add-competition-choice"
          data-tone="action"
          aria-labelledby="manage-choice-heading"
          aria-describedby="manage-choice-line"
        >
          <span className="add-competition-choice-top">
            <span className="add-competition-choice-logo" role="img" aria-label="Lombakita" />
            <span className="add-competition-choice-arrow" aria-hidden="true">
              <Icon name="arrow-right" size="sm" />
            </span>
          </span>
          <h2 id="manage-choice-heading">Kelola</h2>
          <p id="manage-choice-line">Pendaftaran, tim dan pembayaran berjalan di Lombakita.</p>
        </Link>
      </div>
    </main>
  );
}
