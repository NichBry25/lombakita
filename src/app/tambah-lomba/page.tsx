import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink, Icon, PageHeader } from "@/components/ui";
import { isSelfServiceRole } from "@/lib/access/roles";
import { getCurrentSession } from "@/server/auth/session";

export const metadata: Metadata = { title: "Tambah lomba · Lombakita" };

// Each choice is one panel, and the whole panel is the link. Kelola is the filled one because it
// is the main way to add a competition. A staff account hosts nothing and keeps its reposts under
// /admin, so it sees neither Kelola nor the link to its own reposts.
export default async function AddCompetitionPage() {
  const session = await getCurrentSession();
  const isStaffAccount = session?.user !== undefined && !isSelfServiceRole(session.user.role);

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
        {isStaffAccount ? null : <OwnRepostsLink />}
        {isStaffAccount ? null : <ManageChoice />}
      </div>
    </main>
  );
}

function OwnRepostsLink() {
  return (
    <div className="add-competition-own-reposts">
      <ButtonLink href="/repost" variant="link" size="sm">
        Lihat repost saya
      </ButtonLink>
    </div>
  );
}

function ManageChoice() {
  return (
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
      <h2 id="manage-choice-heading">Buat dan Kelola</h2>
      <p id="manage-choice-line">Pendaftaran, tim dan pembayaran berjalan di Lombakita.</p>
    </Link>
  );
}
