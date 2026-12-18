import type { ReactNode } from "react";
import Link from "next/link";
import { RepostTakedownRequestButton } from "@/components/competitions/repost-takedown-request-dialog";
import { ButtonLink, DetailList, Feedback, Icon } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatRupiah } from "@/lib/finance/payment-display";
import { REPOST_NOTICE_WITHOUT_LINK_REMINDER } from "@/lib/reposts/repost-notice";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type {
  PublicRepostTeaser,
  RepostTeaserCategoryView,
} from "@/server/reposts/repost-public-read";
import {
  DateOrNotStated,
  FEE_BASIS_TEXT,
  NOT_STATED_TEXT,
  cabangCloseBadgeOf,
  moneyOrNotStated,
} from "./repost-category-section";
import {
  ClaimLink,
  EventDatesValue,
  LombaCloseValue,
  REPOST_LABEL,
  RegistrationUnavailable,
  RepostPageFrame,
} from "./repost-page-parts";

// The competition values a visitor who is not signed in may see. The description, the guidebook and
// the organiser's own links are left out of the type, so this body cannot show them.
export type RepostTeaserCompetition = Pick<
  PublicCompetitionDetail,
  | "id"
  | "title"
  | "registrationStartAt"
  | "registrationEndAt"
  | "eventStartAt"
  | "eventEndAt"
  | "location"
> & { organizer: Pick<PublicCompetitionDetail["organizer"], "slug" | "isHouseWorkspace"> };

const blurredPosterPathOf = (competitionId: string, posterId: string): string =>
  `/api/v1/competitions/${competitionId}/blurred-poster/${posterId}`;

function BlurredPoster({
  competitionId,
  posterId,
  title,
}: {
  competitionId: string;
  posterId: string | null;
  title: string;
}) {
  if (posterId === null) return <p className="muted-copy">{`Gambar: ${NOT_STATED_TEXT}`}</p>;
  return (
    <section className="stack-md">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={blurredPosterPathOf(competitionId, posterId)}
        alt={`Poster ${title}, disamarkan sampai Anda masuk`}
      />
    </section>
  );
}

function TeaserLombaRows({
  competition,
  teaser,
}: {
  competition: RepostTeaserCompetition;
  teaser: PublicRepostTeaser;
}) {
  const showsCity = competition.location === "offline" || competition.location === "hybrid";
  const rows: { label: string; value: ReactNode }[] = [
    {
      label: "Penyelenggara",
      // Plain text: the institution page lists the organiser's website, email and social links.
      value: teaser.organizerLine,
    },
    {
      label: "Pendaftaran dibuka",
      value: competition.registrationStartAt ? (
        <LocalDate value={competition.registrationStartAt} format="longDate" />
      ) : (
        NOT_STATED_TEXT
      ),
    },
    {
      label: "Pelaksanaan",
      value: <EventDatesValue startAt={competition.eventStartAt} endAt={competition.eventEndAt} />,
    },
    {
      label: "Lokasi",
      value: getCompetitionLocationLabel(competition.location) || NOT_STATED_TEXT,
    },
  ];
  if (showsCity) rows.push({ label: "Kota", value: teaser.locationCity || NOT_STATED_TEXT });
  return <DetailList rows={rows} />;
}

const todayFeeText = (category: RepostTeaserCategoryView): string => {
  if (category.feeState === "free") return "Gratis";
  if (category.feeState !== "stated" || category.todayPrice === null) return NOT_STATED_TEXT;
  const priceText = formatRupiah(category.todayPrice, "IDR");
  return category.feeBasis ? `${priceText} ${FEE_BASIS_TEXT[category.feeBasis]}` : priceText;
};

const teaserCategoryRowsOf = (
  category: RepostTeaserCategoryView,
  closeBadge: ReactNode,
): { label: string; value: ReactNode }[] => {
  const topicText = category.topics.map((topic) => getCompetitionTopicLabel(topic)).join(", ");
  return [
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
    { label: "Peserta", value: formatAudienceLabels(category.audience) || NOT_STATED_TEXT },
    {
      label: "Jenis",
      value: category.mode ? getCompetitionModeLabel(category.mode) : NOT_STATED_TEXT,
    },
    { label: "Biaya", value: todayFeeText(category) },
    { label: "Total hadiah", value: moneyOrNotStated(category.prizeTotalAmount) },
    { label: "Topik", value: topicText || NOT_STATED_TEXT },
  ];
};

function TeaserCategoriesPart({
  categories,
  isLombaClosed,
  now,
}: {
  categories: RepostTeaserCategoryView[];
  isLombaClosed: boolean;
  now: Date;
}) {
  const hasOneCabang = categories.length === 1;
  return (
    <section className="stack-md">
      <h2 className="section-title">{hasOneCabang ? "Detail lomba" : "Cabang lomba"}</h2>
      {categories.map((category) => (
        <div key={category.id} className="stack-md">
          {hasOneCabang ? null : <h3 className="section-title">{category.title}</h3>}
          <DetailList
            rows={teaserCategoryRowsOf(category, cabangCloseBadgeOf(category, isLombaClosed, now))}
          />
        </div>
      ))}
    </section>
  );
}

function SignInAction({
  signInPath,
  isLombaClosed,
  isRegistrationOpen,
}: {
  signInPath: string;
  isLombaClosed: boolean;
  isRegistrationOpen: boolean;
}) {
  if (!isRegistrationOpen) return <RegistrationUnavailable isLombaClosed={isLombaClosed} />;
  return (
    <ButtonLink href={signInPath} variant="primary" size="lg" fullWidth>
      Masuk untuk mendaftar
      <Icon name="arrow-right" size="md" />
    </ButtonLink>
  );
}

// A closed Lomba, or one with no register link, shows none after sign in either, so the notice
// does not promise one.
const signInNoticeOf = (isRegistrationOpen: boolean): string =>
  isRegistrationOpen
    ? "untuk melihat tautan pendaftaran, kontak, buku panduan, dan detail lengkap lomba ini."
    : "untuk melihat kontak, buku panduan, dan detail lengkap lomba ini.";

/**
 * The body of the page of a published repost for a visitor who is not signed in: the first poster
 * blurred, the organiser, the dates, the place and the opening facts of each cabang lomba. Every
 * link that leaves for the organiser, every contact and every description waits behind sign in.
 */
export function RepostTeaser({
  competition,
  teaser,
  signInPath,
  now,
}: {
  competition: RepostTeaserCompetition;
  teaser: PublicRepostTeaser;
  signInPath: string;
  now: Date;
}) {
  const closeAt = competition.registrationEndAt;
  const isLombaClosed = closeAt !== null && closeAt.getTime() < now.getTime();
  const isRegistrationOpen = !isLombaClosed && teaser.hasRegistrationLink;
  return (
    <RepostPageFrame
      title={competition.title}
      firstTopic={teaser.categories[0]?.topics[0]}
      deadline={<LombaCloseValue closeAt={closeAt} categories={teaser.categories} />}
      primaryActions={
        <SignInAction
          signInPath={signInPath}
          isLombaClosed={isLombaClosed}
          isRegistrationOpen={isRegistrationOpen}
        />
      }
      railNote={
        <p className="detail-rail-note">
          <Link href={signInPath}>Masuk</Link> untuk menyimpan lomba ini.
        </p>
      }
      secondaryActions={
        <>
          <ButtonLink
            href={signInPath}
            variant="link"
            size="sm"
            leadingIcon={<Icon name="alert-triangle" size="sm" />}
          >
            Laporkan
          </ButtonLink>
          <RepostTakedownRequestButton
            competitionId={competition.id}
            contacts={teaser.takedownContacts}
          />
          <ClaimLink
            competitionId={competition.id}
            organizer={competition.organizer}
            claimedAt={teaser.claimedAt}
          />
        </>
      }
    >
      <BlurredPoster
        competitionId={competition.id}
        posterId={teaser.firstPosterId}
        title={competition.title}
      />
      <div className="cluster">
        <span className="status-badge">{REPOST_LABEL}</span>
      </div>
      <section className="stack-md">
        <TeaserLombaRows competition={competition} teaser={teaser} />
        <Feedback tone="info">
          <p>
            <Link href={signInPath}>Masuk</Link> {signInNoticeOf(isRegistrationOpen)}
          </p>
        </Feedback>
      </section>
      <TeaserCategoriesPart
        categories={teaser.categories}
        isLombaClosed={isLombaClosed}
        now={now}
      />
      <section className="stack-md">
        <Feedback tone="info">
          <p>{REPOST_NOTICE_WITHOUT_LINK_REMINDER}</p>
        </Feedback>
      </section>
    </RepostPageFrame>
  );
}
