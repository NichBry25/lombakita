import Link from "next/link";
import { Icon, PageHeader } from "@/components/ui";
import { requireRolePage } from "@/server/auth/page-guard";

const ADMIN_LINKS = [
  {
    href: "/admin/institutions",
    label: "Institusi",
    description: "Lihat institusi terdaftar, centangnya, dan riwayat statusnya.",
    icon: "building" as const,
  },
  {
    href: "/admin/moderation",
    label: "Moderasi",
    description: "Cari akun, institusi, atau lomba dan tangani dukungan internal.",
    icon: "users" as const,
  },
  {
    href: "/admin/host-checks",
    label: "Antrean pemeriksaan",
    description: "Periksa penyelenggara baru, centang institusi, dan laporan lomba.",
    icon: "check-circle" as const,
  },
  {
    href: "/admin/featured",
    label: "Lomba unggulan",
    description: "Kurasi urutan lomba yang ditonjolkan ke publik.",
    icon: "trophy" as const,
  },
  {
    href: "/admin/reposts",
    label: "Repost lomba",
    description: "Tayangkan lomba dari postingan platform lain atas nama Info Lomba.",
    icon: "link" as const,
  },
  {
    href: "/admin/payments",
    label: "Pembayaran tertahan",
    description: "Batalkan bukti transfer yang menahan lomba atau menghalangi pengiriman ulang.",
    // No money glyph exists in the canonical set and inventing one is a defect, so the icon says
    // what the queue is (an exception state waiting on an operator) instead of what it is about.
    icon: "alert-triangle" as const,
  },
  {
    href: "/admin/fee-rules",
    label: "Aturan biaya platform",
    description: "Tetapkan tarif komisi yang berlaku sejak tanggal tertentu.",
    icon: "settings" as const,
  },
];

export default async function AdminHubPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin" });

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title="Panel Platform Operations"
        description="Kelola verifikasi, moderasi, dan lomba unggulan."
      />
      <nav>
        <ul className="hub-grid admin-hub-grid">
          {ADMIN_LINKS.map(({ href, label, description, icon }) => (
            <li key={href}>
              <Link href={href} className="hub-card">
                <span className="hub-card-icon">
                  <Icon name={icon} size="lg" />
                </span>
                <div className="stack-xs">
                  <h2>{label}</h2>
                  <p>{description}</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
