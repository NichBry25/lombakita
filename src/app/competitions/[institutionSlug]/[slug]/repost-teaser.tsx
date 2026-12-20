import Link from "next/link";
import { RepostTakedownRequestButton } from "@/components/competitions/repost-takedown-request-dialog";
import { ButtonLink, DetailList, Feedback, Icon } from "@/components/ui";
import { REPOST_NOTICE_WITHOUT_LINK_REMINDER } from "@/lib/reposts/repost-notice";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicRepostTeaser } from "@/server/reposts/repost-public-read";
import { DetailHeroBand } from "./detail-hero-band";
import { DetailHeroPoster } from "./detail-hero-poster";
import { DetailLinimasa } from "./detail-linimasa";
import {
  CabangTabsSection,
  DetailFacts,
  KetentuanSection,
  SideCardDate,
} from "./detail-hosted-parts";
import { cabangCloseBadgeOf } from "./repost-category-section";
import {
  bandLogoUrlOf,
  bandTagsOf,
  bandTopicOf,
  signedOutCabangTabRowsOf,
  signedOutFactCellsOf,
  signedOutHeroPostersOf,
  signedOutKetentuanRowsOf,
  signedOutLinimasaNodesOf,
  signedOutSideDateOf,
} from "./repost-hosted-inputs";
import { ClaimLink, RegistrationUnavailable } from "./repost-page-parts";
import { SignInPlaceholder } from "./sign-in-placeholder";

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
  | "phase"
  | "underReview"
  | "cabangFeeFacts"
> & {
  organizer: Pick<PublicCompetitionDetail["organizer"], "slug" | "isHouseWorkspace" | "logoUrl">;
};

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
    ? "tautan pendaftaran, kontak, buku panduan, dan detail lengkap lomba ini."
    : "kontak, buku panduan, dan detail lengkap lomba ini.";

function PrizesPlaceholderSection() {
  return (
    <section className="stack-md" aria-labelledby="prizes-heading">
      <h2 id="prizes-heading" className="section-title">
        Hadiah
      </h2>
      <SignInPlaceholder />
    </section>
  );
}

function TeaserSideStack({
  competition,
  teaser,
  signInPath,
  now,
  isLombaClosed,
  isRegistrationOpen,
}: {
  competition: RepostTeaserCompetition;
  teaser: PublicRepostTeaser;
  signInPath: string;
  now: Date;
  isLombaClosed: boolean;
  isRegistrationOpen: boolean;
}) {
  return (
    <div className="detail-side-stack">
      <aside className="detail-side" aria-label="Ringkasan pendaftaran">
        <div className="detail-side-body">
          <SideCardDate
            date={signedOutSideDateOf(competition, teaser, now)}
            now={now}
            isLate={competition.phase === "results_overdue"}
          />
          <div className="detail-primary-actions" id="register-actions">
            <SignInAction
              signInPath={signInPath}
              isLombaClosed={isLombaClosed}
              isRegistrationOpen={isRegistrationOpen}
            />
          </div>
          <p className="detail-rail-note">
            <Link href={signInPath}>Masuk</Link> untuk menyimpan lomba ini.
          </p>
        </div>
      </aside>
      <div className="detail-side-links">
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
      </div>
    </div>
  );
}

/**
 * The body of the page of a published repost for a visitor who is not signed in. It has the layout
 * of the signed-in page, and every place DEC-0348 keeps from this visitor is a blurred placeholder.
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
  const hasSeveralCabang = teaser.categories.length > 1;
  const singleCabang = teaser.categories.length === 1 ? teaser.categories[0] : undefined;
  const facts = signedOutFactCellsOf(competition, teaser);
  const linimasaNodes = signedOutLinimasaNodesOf(competition, teaser, now);
  const { posters, tintSourcePath } = signedOutHeroPostersOf(competition, teaser);
  const cabangTabs = teaser.categories.map((category) => ({
    id: category.id,
    label: category.title,
    panel: (
      <div className="stack-md">
        <DetailList
          rows={signedOutCabangTabRowsOf(
            category,
            cabangCloseBadgeOf(category, isLombaClosed, now),
          )}
        />
      </div>
    ),
  }));

  return (
    <>
      <DetailHeroBand
        topicForColour={bandTopicOf(teaser.categories)}
        phase={competition.phase}
        underReview={competition.underReview}
        title={competition.title}
        description={<SignInPlaceholder />}
        tags={bandTagsOf(teaser.categories)}
        organizerLogoUrl={bandLogoUrlOf(competition.organizer)}
        organizerName={teaser.organizerLine}
        organizerMark={null}
        poster={
          <DetailHeroPoster
            title={competition.title}
            posters={posters}
            tintSourcePath={tintSourcePath}
            blurredPosterAlt={`Poster ${competition.title}, disamarkan sampai Anda masuk`}
          />
        }
      />

      <div className="page-shell detail-layout detail-layout-hosted">
        <article className="detail-main detail-main-hosted">
          <Feedback tone="info">
            <p>
              <Link href={signInPath}>Masuk untuk melihat</Link>{" "}
              {signInNoticeOf(isRegistrationOpen)}
            </p>
          </Feedback>
          <DetailFacts main={facts.main} more={facts.more} />
          {linimasaNodes.length > 0 ? (
            <DetailLinimasa nodes={linimasaNodes} nowIso={now.toISOString()} />
          ) : null}
          {singleCabang && singleCabang.prizeTotalAmount !== null ? (
            <PrizesPlaceholderSection />
          ) : null}
          {hasSeveralCabang ? <CabangTabsSection tabs={cabangTabs} /> : null}
          <KetentuanSection rows={signedOutKetentuanRowsOf(teaser, competition.title)} />
          <Feedback tone="info">
            <p>{REPOST_NOTICE_WITHOUT_LINK_REMINDER}</p>
          </Feedback>
        </article>

        <TeaserSideStack
          competition={competition}
          teaser={teaser}
          signInPath={signInPath}
          now={now}
          isLombaClosed={isLombaClosed}
          isRegistrationOpen={isRegistrationOpen}
        />
      </div>
    </>
  );
}
