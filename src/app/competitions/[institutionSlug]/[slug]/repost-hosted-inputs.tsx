import type { ReactNode } from "react";
import { REPOST_SOURCE_PLATFORM_OPTIONS } from "@/components/reposts/repost-form-options";
import { competitionCardFeeText } from "@/components/competitions/competition-card-fee";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import { isPhysicalLocation } from "@/server/competitions/edit-classification";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type {
  PublicRepostDetail,
  PublicRepostTeaser,
  RepostCategoryView,
  RepostTeaserCategoryView,
} from "@/server/reposts/repost-public-read";
import { END_OF_DAY_WIB, wibInstant } from "@/server/reposts/repost-wib";
import type { HeroPoster } from "./detail-hero-poster";
import { posterViewPathOf } from "./poster-view-path";
import {
  detailLinimasaNodes,
  getCompetitionPhaseDate,
  holdsCabangWithDifferentCloses,
  sideDateOf,
  singleCabangKetentuanRows,
  type FactCell,
} from "./detail-hosted-parts";
import { LINIMASA_LABELS, fixedDateLinimasaNodes, type LinimasaNode } from "./linimasa-nodes";
import {
  DateOrNotStated,
  FEE_BASIS_TEXT,
  FeeValue,
  NOT_STATED_TEXT,
  PAYMENT_OUTSIDE_NOTE,
  formatCalendarDate,
  moneyOrNotStated,
} from "./repost-category-section";
import { ExternalLink, REPOST_LABEL, lombaCloseHasTime } from "./repost-page-parts";
import type { RepostTeaserCompetition } from "./repost-teaser";
import { SignInPlaceholder } from "./sign-in-placeholder";
import { formatTeamSizeText } from "./team-size-utils";

type Row = { label: string; value: ReactNode };
type Detail = PublicCompetitionDetail;
type PosterSet = { posters: HeroPoster[]; tintSourcePath: string | null };
type SideDate = ReturnType<typeof sideDateOf>;
type CabangCloses = readonly Pick<
  RepostTeaserCategoryView,
  "registrationEndAt" | "registrationEndHasTime"
>[];

const CLOSE_LABELS = [LINIMASA_LABELS.registrationClose, "Cabang terdekat ditutup"];

const GRATIS_TEXT = "Gratis";
const HEADLINES_WITHOUT_PAYMENT = [GRATIS_TEXT, NOT_STATED_TEXT, "Biaya tidak disebut"];

const onlyCabangOf = <Category,>(categories: readonly Category[]): Category | null =>
  categories.length === 1 ? (categories[0] ?? null) : null;

const isTeamMode = (category: { mode: RepostTeaserCategoryView["mode"] }): boolean =>
  category.mode === "team" || category.mode === "both";

/** The topics of a cabang as one line of labels, or Tidak disebut when it names none. */
const topicsTextOf = (topics: RepostTeaserCategoryView["topics"]): string =>
  topics.map((topic) => getCompetitionTopicLabel(topic)).join(", ") || NOT_STATED_TEXT;

const AWARDING_NODE_KEY = "awarding";

// The awards date is stored at the start of its WIB day, the event end and the close at its last
// minute. So the awards point is ordered by the last minute of its WIB day, and the stable sort
// keeps it after a point of that same minute, because it is appended last.
const orderInstantOf = (node: LinimasaNode, at: string): number => {
  if (node.key !== AWARDING_NODE_KEY) return Date.parse(at);
  const day = formatWibDateStamp(new Date(at));
  return wibInstant(day, END_OF_DAY_WIB).getTime();
};

// The order of the shared Linimasa, with a point that has no date last.
const byNodeDate = (first: LinimasaNode, second: LinimasaNode): number => {
  if (first.at === null || second.at === null) return first.at === null ? 1 : -1;
  return orderInstantOf(first, first.at) - orderInstantOf(second, second.at);
};

const awardingNodesOf = (awardingAt: Date | null): LinimasaNode[] => {
  if (awardingAt === null) return [];
  return [
    {
      key: AWARDING_NODE_KEY,
      label: LINIMASA_LABELS.awarding,
      at: awardingAt.toISOString(),
      endsAt: null,
      hasTime: false,
      badge: null,
      note: null,
      isKeyDate: false,
      isLate: false,
    },
  ];
};

// ------------------------------------------------------------------------------------ Shared

const sharedModeOf = (categories: readonly Pick<RepostTeaserCategoryView, "mode">[]) => {
  const modes = new Set(categories.flatMap((category) => (category.mode ? [category.mode] : [])));
  if (modes.size !== 1) return null;
  return Array.from(modes)[0] ?? null;
};

/** The topic that colours the band: the first topic of the first cabang that has one. */
export const bandTopicOf = (
  categories: readonly Pick<RepostTeaserCategoryView, "topics">[],
): RepostTeaserCategoryView["topics"][number] | undefined =>
  categories.flatMap((category) => category.topics)[0];

/** The band tags of a repost: Repost, each topic of its cabang once, and the mode they all share. */
export const bandTagsOf = (
  categories: readonly Pick<RepostTeaserCategoryView, "topics" | "mode">[],
): string[] => {
  const topics = Array.from(new Set(categories.flatMap((category) => category.topics)));
  const topicTags = topics.map((topic) => getCompetitionTopicLabel(topic));
  const sharedMode = sharedModeOf(categories);
  const modeTags = sharedMode ? [getCompetitionModeLabel(sharedMode)] : [];
  return [REPOST_LABEL, ...topicTags, ...modeTags];
};

/** The organiser logo for the band, none for the house workspace, which names no organiser. */
export const bandLogoUrlOf = (
  organizer: Pick<Detail["organizer"], "isHouseWorkspace" | "logoUrl">,
) => (organizer.isHouseWorkspace ? null : organizer.logoUrl);

const prizeTotalOf = (
  categories: readonly Pick<RepostTeaserCategoryView, "prizeTotalAmount">[],
): number | null => {
  const stated = categories.flatMap((category) =>
    category.prizeTotalAmount === null ? [] : [category.prizeTotalAmount],
  );
  if (stated.length === 0) return null;
  return stated.reduce((sum, amount) => sum + amount, 0);
};

const feeHeadlineOf = (
  facts: Detail["cabangFeeFacts"],
  onlyCabang: Pick<RepostTeaserCategoryView, "feeBasis"> | null,
): string => {
  if (facts === null) return NOT_STATED_TEXT;
  const headline = competitionCardFeeText({ kind: "cabang", ...facts });
  if (!onlyCabang?.feeBasis) return headline;
  return `${headline} ${FEE_BASIS_TEXT[onlyCabang.feeBasis]}`;
};

function FeeCell({ headline, waves }: { headline: string; waves: ReactNode }) {
  const className = headline === GRATIS_TEXT ? "detail-fee-free" : "detail-fee-amount";
  const isPaid = !HEADLINES_WITHOUT_PAYMENT.includes(headline);
  return (
    <div className="stack-xs">
      <p className={className}>{headline}</p>
      {waves}
      {isPaid ? <p className="detail-rail-note">{PAYMENT_OUTSIDE_NOTE}</p> : null}
    </div>
  );
}

type FactParts = {
  feeCell: ReactNode;
  prizeTotal: number | null;
  location: Detail["location"];
  locationCity: string | null;
  teamSizeValue: ReactNode | null;
};

const factCellsOf = (parts: FactParts): { main: FactCell[]; more: FactCell[] } => {
  const main: FactCell[] = [
    { label: "Biaya pendaftaran", value: parts.feeCell },
    { label: "Total hadiah", value: moneyOrNotStated(parts.prizeTotal) },
    { label: "Lokasi", value: getCompetitionLocationLabel(parts.location) || NOT_STATED_TEXT },
  ];
  const more: FactCell[] = [];
  if (parts.teamSizeValue !== null) more.push({ label: "Ukuran tim", value: parts.teamSizeValue });
  if (isPhysicalLocation(parts.location)) {
    more.push({ label: "Kota", value: parts.locationCity || NOT_STATED_TEXT });
  }
  return { main, more };
};

const placeholderRow = (label: string): Row => ({ label, value: <SignInPlaceholder /> });

// A repost stores its start and a date-only close as a date at a fixed hour, so the hosted parts
// would print an hour the organiser never gave. Only a close with a stated time keeps its hour.
const nodesWithStatedClockTimesOnly = (
  nodes: LinimasaNode[],
  categories: CabangCloses,
): LinimasaNode[] =>
  nodes.map((node) => {
    if (node.key === "registration-start") return { ...node, hasTime: false };
    if (node.key !== "registration-close" || node.at === null) return node;
    return { ...node, hasTime: lombaCloseHasTime(new Date(node.at), categories) };
  });

const sideDateWithStatedClockTimeOnly = (date: SideDate, categories: CabangCloses): SideDate => {
  if (date.label === LINIMASA_LABELS.registrationStart) return { ...date, hasTime: false };
  const isClose = CLOSE_LABELS.includes(date.label);
  if (!isClose || date.at === null) return date;
  return { ...date, hasTime: lombaCloseHasTime(date.at, categories) };
};

const shareImagePathOf = (competitionId: string, imageId: string): string =>
  `/api/v1/competitions/${competitionId}/share-image/${imageId}`;

const blurredPosterPathOf = (competitionId: string, posterId: string): string =>
  `/api/v1/competitions/${competitionId}/blurred-poster/${posterId}`;

// ------------------------------------------------------------------------------ Signed in

// A cabang with several price waves, or a price per person or per team, lists its waves under the
// price so none of them is lost.
const showsFeeWaves = (cabang: RepostCategoryView): boolean =>
  cabang.feeState === "stated" && (cabang.feeWaves.length > 1 || Boolean(cabang.feeBasis));

export const signedInFactCellsOf = (competition: Detail, repost: PublicRepostDetail) => {
  const onlyCabang = onlyCabangOf(repost.categories);
  const headline = feeHeadlineOf(competition.cabangFeeFacts, onlyCabang);
  const waves =
    onlyCabang && showsFeeWaves(onlyCabang) ? (
      <FeeValue category={onlyCabang} kind="hosted" />
    ) : null;
  const teamSizeText = onlyCabang
    ? formatTeamSizeText(onlyCabang.minTeamSize, onlyCabang.maxTeamSize)
    : "";
  return factCellsOf({
    feeCell: <FeeCell headline={headline} waves={waves} />,
    prizeTotal: prizeTotalOf(repost.categories),
    location: competition.location,
    locationCity: repost.locationCity,
    teamSizeValue: onlyCabang && isTeamMode(onlyCabang) ? teamSizeText || NOT_STATED_TEXT : null,
  });
};

export const signedInLinimasaNodesOf = (
  competition: Detail,
  repost: PublicRepostDetail,
  now: Date,
): LinimasaNode[] => {
  const nodes = detailLinimasaNodes({ ...competition, cabang: repost.categories }, now);
  const withAwarding = [...nodes, ...awardingNodesOf(repost.awardingAt)].sort(byNodeDate);
  return nodesWithStatedClockTimesOnly(withAwarding, repost.categories);
};

export const signedInSideDateOf = (competition: Detail, repost: PublicRepostDetail, now: Date) => {
  const withCabang = { ...competition, cabang: repost.categories };
  const phaseDate = getCompetitionPhaseDate(competition.phase, withCabang, now);
  const hasSeveralCloses = holdsCabangWithDifferentCloses(repost.categories);
  const sideDate = sideDateOf(withCabang, competition.phase, phaseDate, hasSeveralCloses);
  return sideDateWithStatedClockTimeOnly(sideDate, repost.categories);
};

const sourceLineOf = (repost: PublicRepostDetail): string => {
  const platformOption = REPOST_SOURCE_PLATFORM_OPTIONS.find(
    (option) => option.value === repost.sourcePlatform,
  );
  const platformLabel =
    repost.sourcePlatform === "other" ? repost.sourcePlatformOther : platformOption?.label;
  if (!platformLabel || !repost.sourceAccount || !repost.sourceTakenOn) return NOT_STATED_TEXT;
  return `Info dari ${platformLabel} ${repost.sourceAccount}, diambil ${formatCalendarDate(repost.sourceTakenOn)}`;
};

function ContactsValue({ contacts }: { contacts: PublicRepostDetail["contacts"] }) {
  if (contacts.length === 0) return <>{NOT_STATED_TEXT}</>;
  return (
    <ul className="stack-xs">
      {contacts.map((contact, index) => (
        <li key={index}>
          <strong>{contact.name}</strong>
          {contact.roleLabel ? ` · ${contact.roleLabel}` : null}
          {contact.phone ? ` · ${contact.phone}` : null}
        </li>
      ))}
    </ul>
  );
}

export const signedInKetentuanRowsOf = (repost: PublicRepostDetail): Row[] => {
  const onlyCabang = onlyCabangOf(repost.categories);
  const rows: Row[] = [];
  if (onlyCabang) {
    rows.push(...singleCabangKetentuanRows(onlyCabang), {
      label: "Topik",
      value: topicsTextOf(onlyCabang.topics),
    });
    if (onlyCabang.description) {
      rows.push({ label: "Rincian lomba", value: onlyCabang.description });
    }
  }
  rows.push(
    {
      label: "Situs penyelenggara",
      value: (
        <ExternalLink href={repost.organizerWebsiteUrl}>Buka situs penyelenggara</ExternalLink>
      ),
    },
    { label: "Sumber info", value: sourceLineOf(repost) },
    {
      label: "Tautan unggahan asli",
      value: <ExternalLink href={repost.originalPostUrl}>Buka unggahan asli</ExternalLink>,
    },
    {
      label: "Buku panduan",
      value: <ExternalLink href={repost.guidebookUrl}>Buka buku panduan</ExternalLink>,
    },
    { label: "Kontak", value: <ContactsValue contacts={repost.contacts} /> },
  );
  return rows;
};

export const signedInHeroPostersOf = (
  competition: Detail,
  repost: PublicRepostDetail,
): PosterSet => {
  const posters = repost.images.flatMap((image) => {
    if (!image.previewUrl) return [];
    const viewPath = posterViewPathOf(competition.id, image.id);
    return [{ id: image.id, url: image.previewUrl, number: image.position + 1, viewPath }];
  });
  const [first] = posters;
  const tintSourcePath = first ? shareImagePathOf(competition.id, first.id) : null;
  return { posters, tintSourcePath };
};

// ----------------------------------------------------------------------------- Signed out

export const signedOutFactCellsOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
) => {
  const onlyCabang = onlyCabangOf(teaser.categories);
  const headline = feeHeadlineOf(competition.cabangFeeFacts, onlyCabang);
  const waves = onlyCabang?.feeState === "stated" ? <SignInPlaceholder /> : null;
  return factCellsOf({
    feeCell: <FeeCell headline={headline} waves={waves} />,
    prizeTotal: prizeTotalOf(teaser.categories),
    location: competition.location,
    locationCity: teaser.locationCity,
    teamSizeValue: onlyCabang && isTeamMode(onlyCabang) ? <SignInPlaceholder /> : null,
  });
};

const isoOf = (date: Date | null): string | null => (date ? date.toISOString() : null);

export const signedOutLinimasaNodesOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
  now: Date,
): LinimasaNode[] => {
  const nodes = fixedDateLinimasaNodes(
    {
      registrationStartAt: isoOf(competition.registrationStartAt),
      registrationEndAt: isoOf(competition.registrationEndAt),
      eventStartAt: isoOf(competition.eventStartAt),
      eventEndAt: isoOf(competition.eventEndAt),
      resultAnnouncementAt: null,
    },
    now.toISOString(),
  );
  return nodesWithStatedClockTimesOnly(nodes, teaser.categories);
};

export const signedOutSideDateOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
  now: Date,
) => {
  const datesOnly = {
    registrationStartAt: competition.registrationStartAt,
    registrationEndAt: competition.registrationEndAt,
    eventStartAt: competition.eventStartAt,
    eventEndAt: competition.eventEndAt,
    resultAnnouncementAt: null,
    cancelledAt: null,
    cabang: [],
  };
  const phaseDate = getCompetitionPhaseDate(competition.phase, datesOnly, now);
  const sideDate = sideDateOf(datesOnly, competition.phase, phaseDate, false);
  return sideDateWithStatedClockTimeOnly(sideDate, teaser.categories);
};

export const signedOutKetentuanRowsOf = (teaser: PublicRepostTeaser): Row[] => {
  const onlyCabang = onlyCabangOf(teaser.categories);
  const rows: Row[] = [];
  if (onlyCabang) {
    rows.push(
      { label: "Peserta", value: formatAudienceLabels(onlyCabang.audience) || NOT_STATED_TEXT },
      { label: "Topik", value: topicsTextOf(onlyCabang.topics) },
      placeholderRow("Batas pengumpulan karya"),
    );
  }
  rows.push(
    placeholderRow("Situs penyelenggara"),
    placeholderRow("Sumber info"),
    placeholderRow("Tautan unggahan asli"),
    placeholderRow("Buku panduan"),
    placeholderRow("Kontak"),
  );
  return rows;
};

const todayFeeText = (category: RepostTeaserCategoryView): string => {
  if (category.feeState === "free") return GRATIS_TEXT;
  if (category.feeState !== "stated" || category.todayPrice === null) return NOT_STATED_TEXT;
  const priceText = formatRupiah(category.todayPrice, "IDR");
  return category.feeBasis ? `${priceText} ${FEE_BASIS_TEXT[category.feeBasis]}` : priceText;
};

/** The rows of one cabang tab for a visitor who is not signed in, as the repost rows with places blurred. */
export const signedOutCabangTabRowsOf = (
  category: RepostTeaserCategoryView,
  closeBadge: ReactNode,
): Row[] => {
  const rows: Row[] = [
    {
      label: "Pendaftaran ditutup",
      value: (
        <>
          <DateOrNotStated
            at={category.registrationEndAt}
            hasTime={category.registrationEndHasTime}
          />
          {closeBadge}
        </>
      ),
    },
    placeholderRow("Batas pengumpulan karya"),
    { label: "Peserta", value: formatAudienceLabels(category.audience) || NOT_STATED_TEXT },
    {
      label: "Jenis",
      value: category.mode ? getCompetitionModeLabel(category.mode) : NOT_STATED_TEXT,
    },
  ];
  if (isTeamMode(category)) rows.push(placeholderRow("Ukuran tim"));
  rows.push(
    { label: "Biaya", value: todayFeeText(category) },
    { label: "Total hadiah", value: moneyOrNotStated(category.prizeTotalAmount) },
    placeholderRow("Hadiah juara 1"),
    { label: "Topik", value: topicsTextOf(category.topics) },
    placeholderRow("Deskripsi"),
  );
  return rows;
};

export const signedOutHeroPostersOf = (
  competition: RepostTeaserCompetition,
  teaser: PublicRepostTeaser,
): PosterSet => {
  if (teaser.firstPosterId === null) return { posters: [], tintSourcePath: null };
  const url = blurredPosterPathOf(competition.id, teaser.firstPosterId);
  const posters = [{ id: teaser.firstPosterId, url, number: 1, viewPath: null }];
  return { posters, tintSourcePath: url };
};
