import { HostCheckQueue } from "@/components/admin/host-check-queue";
import { HostTrustWatchList } from "@/components/admin/host-trust-watch-list";
import { ReportQueue } from "@/components/admin/report-queue";
import { RepostClaimQueue } from "@/components/admin/repost-claim-queue";
import { RepostTakedownQueue } from "@/components/admin/repost-takedown-queue";
import { TickQueue } from "@/components/admin/tick-queue";
import { PageHeader, Tabs } from "@/components/ui";
import { requireRolePage } from "@/server/auth/page-guard";

const QUEUE_TITLE = "Antrean pemeriksaan";
const QUEUE_DESCRIPTION = "Periksa penyelenggara baru, centang ruang kerja, dan laporan kompetisi.";

export const metadata = {
  title: QUEUE_TITLE,
  description: QUEUE_DESCRIPTION,
};

const TAB_IDS = ["pemeriksaan", "centang", "laporan", "penurunan", "klaim"] as const;
const DEFAULT_TAB_ID = "pemeriksaan";

const selectedTabIdOf = (tab: string | string[] | undefined): string =>
  TAB_IDS.find((id) => id === tab) ?? DEFAULT_TAB_ID;

// Each queue and the domain watch are read in the browser through their own routes, whose role
// gates guard the data.
export default async function AdminHostChecksPage(props: {
  searchParams?: Promise<{ tab?: string | string[] }>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/host-checks" });

  const searchParams = await props.searchParams;
  const tabs = [
    {
      id: "pemeriksaan",
      label: "Pemeriksaan penyelenggara",
      panel: (
        <div className="stack-lg">
          <HostCheckQueue />
          <HostTrustWatchList />
        </div>
      ),
    },
    { id: "centang", label: "Centang", panel: <TickQueue /> },
    {
      id: "laporan",
      label: "Laporan",
      panel: <ReportQueue />,
    },
    { id: "penurunan", label: "Penurunan", panel: <RepostTakedownQueue /> },
    { id: "klaim", label: "Klaim", panel: <RepostClaimQueue /> },
  ];

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader title={QUEUE_TITLE} description={QUEUE_DESCRIPTION} />
      <Tabs
        label={QUEUE_TITLE}
        queryKey="tab"
        selectedId={selectedTabIdOf(searchParams?.tab)}
        tabs={tabs}
      />
    </main>
  );
}
