import Link from "next/link";
import { RepostTakedownRequestButton } from "@/components/competitions/repost-takedown-request-dialog";
import { ButtonLink, DetailList, Feedback, Icon } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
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
  language,
}: {
  signInPath: string;
  isLombaClosed: boolean;
  isRegistrationOpen: boolean;
  language: AppLanguage;
}) {
  if (!isRegistrationOpen) {
    return <RegistrationUnavailable isLombaClosed={isLombaClosed} language={language} />;
  }
  return (
    <ButtonLink href={signInPath} variant="primary" size="lg" fullWidth>
      {wordsIn(COMPETITION_REPOST_WORDS, language).signInToRegister}
      <Icon name="arrow-right" size="sm" />
    </ButtonLink>
  );
}

// A closed Lomba, or one with no register link, shows none after sign in either, so the notice
// does not promise one.
const signInNoticeOf = (isRegistrationOpen: boolean, language: AppLanguage): string => {
  const words = wordsIn(COMPETITION_REPOST_WORDS, language);
  return isRegistrationOpen
    ? words.seenAfterSignInWithRegistrationLink
    : words.seenAfterSignInWithoutRegistrationLink;
};

function PrizesPlaceholderSection({ language }: { language: AppLanguage }) {
  return (
    <section className="stack-md" aria-labelledby="prizes-heading">
      <h2 id="prizes-heading" className="section-title">
        {wordsIn(COMPETITION_PAGE_WORDS, language).prizes}
      </h2>
      <SignInPlaceholder language={language} />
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
  language,
}: {
  competition: RepostTeaserCompetition;
  teaser: PublicRepostTeaser;
  signInPath: string;
  now: Date;
  isLombaClosed: boolean;
  isRegistrationOpen: boolean;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const repostWords = wordsIn(COMPETITION_REPOST_WORDS, language);
  return (
    <div className="detail-side-stack">
      <aside className="detail-side" aria-label={words.registrationSummaryName}>
        <div className="detail-side-body">
          <SideCardDate
            date={signedOutSideDateOf(competition, teaser, now, language)}
            now={now}
            isLate={competition.phase === "results_overdue"}
            language={language}
          />
          <div className="detail-primary-actions" id="register-actions">
            <SignInAction
              signInPath={signInPath}
              isLombaClosed={isLombaClosed}
              isRegistrationOpen={isRegistrationOpen}
              language={language}
            />
          </div>
          <p className="detail-rail-note">
            <Link href={signInPath}>{words.signInLink}</Link>
            {repostWords.afterSignInToSave}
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
          {words.report}
        </ButtonLink>
        <RepostTakedownRequestButton
          competitionId={competition.id}
          contacts={teaser.takedownContacts}
        />
        <ClaimLink
          competitionId={competition.id}
          organizer={competition.organizer}
          claimedAt={teaser.claimedAt}
          language={language}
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
  language,
}: {
  competition: RepostTeaserCompetition;
  teaser: PublicRepostTeaser;
  signInPath: string;
  now: Date;
  language: AppLanguage;
}) {
  const repostWords = wordsIn(COMPETITION_REPOST_WORDS, language);
  const closeAt = competition.registrationEndAt;
  const isLombaClosed = closeAt !== null && closeAt.getTime() < now.getTime();
  const isRegistrationOpen = !isLombaClosed && teaser.hasRegistrationLink;
  const hasSeveralCabang = teaser.categories.length > 1;
  const singleCabang = teaser.categories.length === 1 ? teaser.categories[0] : undefined;
  const facts = signedOutFactCellsOf(competition, teaser, language);
  const linimasaNodes = signedOutLinimasaNodesOf(competition, teaser, now, language);
  const { posters, tintSourcePath } = signedOutHeroPostersOf(competition, teaser);
  const cabangTabs = teaser.categories.map((category) => ({
    id: category.id,
    label: category.title,
    panel: (
      <div className="stack-md">
        <DetailList
          rows={signedOutCabangTabRowsOf(
            category,
            cabangCloseBadgeOf(category, isLombaClosed, now, language),
            language,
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
        description={<SignInPlaceholder language={language} />}
        tags={bandTagsOf(teaser.categories, language)}
        organizerLogoUrl={bandLogoUrlOf(competition.organizer)}
        organizerName={teaser.organizerLine}
        organizerMark={null}
        poster={
          <DetailHeroPoster
            title={competition.title}
            posters={posters}
            tintSourcePath={tintSourcePath}
            blurredPosterAlt={repostWords.blurredPosterName(competition.title)}
          />
        }
        language={language}
      />

      <div className="page-shell detail-layout detail-layout-hosted">
        <article className="detail-main detail-main-hosted">
          <Feedback tone="info">
            <p>
              <Link href={signInPath}>{repostWords.signInToSeeLink}</Link>{" "}
              {signInNoticeOf(isRegistrationOpen, language)}
            </p>
          </Feedback>
          <DetailFacts main={facts.main} more={facts.more} language={language} />
          {linimasaNodes.length > 0 ? (
            <DetailLinimasa nodes={linimasaNodes} nowIso={now.toISOString()} />
          ) : null}
          {singleCabang && singleCabang.prizeTotalAmount !== null ? (
            <PrizesPlaceholderSection language={language} />
          ) : null}
          {hasSeveralCabang ? <CabangTabsSection tabs={cabangTabs} language={language} /> : null}
          <KetentuanSection rows={signedOutKetentuanRowsOf(teaser, language)} language={language} />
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
          language={language}
        />
      </div>
    </>
  );
}
