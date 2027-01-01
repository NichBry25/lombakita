import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { HostCheckQueue } from "@/components/admin/host-check-queue";
import { HostTrustWatchList } from "@/components/admin/host-trust-watch-list";
import { ReportQueue } from "@/components/admin/report-queue";
import { RepostClaimQueue } from "@/components/admin/repost-claim-queue";
import { RepostTakedownQueue } from "@/components/admin/repost-takedown-queue";
import { TickQueue } from "@/components/admin/tick-queue";
import { PageHeader, TabLinks } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { isInstitutionSlugShaped } from "@/server/competitions/public-listing-query";
import { readRequestLanguage } from "@/server/language/request-language";
import { queueTabsIn, sectionHrefOf } from "../../queue-sections";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(PAGE_TITLE_WORDS, language).staffQueue;
  return { title, description };
}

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

// A repeated parameter arrives as an array.
type InstitusiParam = string | string[] | undefined;

const readInstitutionSlugOrNotFound = (institusi: string | string[]): string => {
  if (typeof institusi !== "string" || !isInstitutionSlugShaped(institusi)) notFound();
  return institusi;
};

// The staff directory of institutions links one institution's waiting request with ?institusi=.
const waitingRequestViewOf = (
  tabId: string,
  sectionId: string,
  institusi: InstitusiParam,
): ReactNode | undefined => {
  if (tabId !== "centang" || sectionId !== "permintaan" || institusi === undefined) {
    return undefined;
  }
  const institutionSlug = readInstitutionSlugOrNotFound(institusi);
  return <TickQueue section="requests" institutionSlug={institutionSlug} />;
};

// The moderation page links one institution's frozen competitions with ?institusi=.
const frozenCompetitionsViewOf = (
  tabId: string,
  sectionId: string,
  institusi: InstitusiParam,
): ReactNode | undefined => {
  if (tabId !== "laporan" || sectionId !== "dibekukan" || institusi === undefined) {
    return undefined;
  }
  const institutionSlug = readInstitutionSlugOrNotFound(institusi);
  return <ReportQueue section="frozen" institutionSlug={institutionSlug} />;
};

export default async function AdminHostChecksSectionPage(props: {
  params: Promise<{ tab: string; section: string }>;
  searchParams?: Promise<{ institusi?: string | string[] }>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/host-checks" });
  const { tab: tabId, section: sectionId } = await props.params;
  const language = await readRequestLanguage();
  const words = wordsIn(STAFF_FRAME_WORDS, language).queue;
  const tabs = queueTabsIn(language);
  const tab = tabs.find((entry) => entry.id === tabId);
  const section = tab?.sections.find((entry) => entry.id === sectionId);
  const searchParams = await props.searchParams;
  const institusi = searchParams?.institusi;
  const view =
    waitingRequestViewOf(tabId, sectionId, institusi) ??
    frozenCompetitionsViewOf(tabId, sectionId, institusi) ??
    SECTION_VIEWS[tabId]?.[sectionId];
  if (!tab || !section || view === undefined) notFound();

  return (
    <main className="page-shell app-page admin-page host-check-page">
      <PageHeader title={words.title} description={words.description} />
      <div className="stack-md">
        <TabLinks
          label={words.title}
          links={tabs.map((entry) => ({
            href: sectionHrefOf(entry),
            label: entry.label,
            isCurrent: entry.id === tab.id,
          }))}
        />
        <TabLinks
          label={words.sectionRowName(tab.label)}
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
