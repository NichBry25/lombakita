import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { HostCheckQueue } from "@/components/admin/host-check-queue";
import { HostTrustWatchList } from "@/components/admin/host-trust-watch-list";
import { ReportQueue } from "@/components/admin/report-queue";
import { RepostClaimQueue } from "@/components/admin/repost-claim-queue";
import { RepostTakedownQueue } from "@/components/admin/repost-takedown-queue";
import { TickQueue } from "@/components/admin/tick-queue";
import { PageHeader, TabLinks } from "@/components/ui";
import { requireRolePage } from "@/server/auth/page-guard";
import { QUEUE_TABS, queueTabOf, sectionHrefOf } from "../../queue-sections";

const QUEUE_TITLE = "Antrean pemeriksaan";
const QUEUE_DESCRIPTION = "Periksa penyelenggara baru, centang institusi, dan laporan lomba.";

export const metadata = {
  title: QUEUE_TITLE,
  description: QUEUE_DESCRIPTION,
};

// Each queue section is read in the browser through its own route, whose role gate guards the data.
const SECTION_VIEWS: Record<string, Record<string, ReactNode>> = {
  pemeriksaan: {
    antrean: <HostCheckQueue />,
    "pantauan-domain": <HostTrustWatchList />,
  },
  centang: {
    permintaan: <TickQueue section="requests" />,
    "pemeriksaan-nama": <TickQueue section="nameChecks" />,
    "bukti-nama": <TickQueue section="runningProofs" />,
  },
  laporan: {
    baru: <ReportQueue section="groups" />,
    dibekukan: <ReportQueue section="frozen" />,
  },
  penurunan: {
    permintaan: <RepostTakedownQueue section="requests" />,
    diturunkan: <RepostTakedownQueue section="takenDown" />,
  },
  klaim: {
    menunggu: <RepostClaimQueue section="pending" />,
    disengketakan: <RepostClaimQueue section="disputed" />,
  },
};

// The staff directory of institutions links one institution's waiting request with ?institusi=.
const waitingRequestViewOf = (
  tabId: string,
  sectionId: string,
  institutionSlug: string | undefined,
): ReactNode | undefined => {
  if (tabId !== "centang" || sectionId !== "permintaan" || !institutionSlug) return undefined;
  return <TickQueue section="requests" institutionSlug={institutionSlug} />;
};

export default async function AdminHostChecksSectionPage(props: {
  params: Promise<{ tab: string; section: string }>;
  searchParams?: Promise<{ institusi?: string }>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/host-checks" });
  const { tab: tabId, section: sectionId } = await props.params;
  const tab = queueTabOf(tabId);
  const section = tab?.sections.find((entry) => entry.id === sectionId);
  const searchParams = await props.searchParams;
  const view =
    waitingRequestViewOf(tabId, sectionId, searchParams?.institusi) ??
    SECTION_VIEWS[tabId]?.[sectionId];
  if (!tab || !section || view === undefined) notFound();

  return (
    <main className="page-shell app-page admin-page host-check-page">
      <PageHeader title={QUEUE_TITLE} description={QUEUE_DESCRIPTION} />
      <div className="stack-md">
        <TabLinks
          label={QUEUE_TITLE}
          links={QUEUE_TABS.map((entry) => ({
            href: sectionHrefOf(entry),
            label: entry.label,
            isCurrent: entry.id === tab.id,
          }))}
        />
        <TabLinks
          label={`Bagian ${tab.label}`}
          level="section"
          links={tab.sections.map((entry) => ({
            href: sectionHrefOf(tab, entry),
            label: entry.label,
            isCurrent: entry.id === section.id,
          }))}
        />
      </div>
      {view}
    </main>
  );
}
