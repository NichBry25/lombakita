import { ReportCompetitionButton } from "@/components/competitions/report-competition-dialog";
import { RepostTakedownRequestButton } from "@/components/competitions/repost-takedown-request-dialog";
import { ButtonLink, Feedback, Icon } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicRepostDetail, RepostCabangView } from "@/server/reposts/repost-public-read";
import { DetailHeroBand } from "./detail-hero-band";
import { DetailHeroPoster } from "./detail-hero-poster";
import { DetailLinimasa } from "./detail-linimasa";
import {
  CabangTabsSection,
  DetailFacts,
  KetentuanSection,
  PrizesSection,
  SideCardDate,
} from "./detail-hosted-parts";
import { RegisterStickyBar } from "./register-sticky-bar";
import { cabangCloseBadgeOf } from "./repost-category-section";
import {
  bandLogoUrlOf,
  bandTagsOf,
  bandTopicOf,
  signedInCabangTabRowsOf,
  signedInFactCellsOf,
  signedInHeroPostersOf,
  signedInKetentuanRowsOf,
  signedInLinimasaNodesOf,
  signedInSideDateOf,
} from "./repost-hosted-inputs";
import {
  ClaimLink,
  OrganizerValue,
  RegistrationUnavailable,
  RepostCabangPanel,
} from "./repost-page-parts";
import {
  isGuidebookShared,
  isRegistrationOpenIn,
  sharedRegistrationUrlOf,
} from "./repost-shared-values";
import { SaveButton } from "./save-button";

export type RepostDetailViewer = {
  userId: string;
  canSave: boolean;
  initialSaved: boolean;
  viewerHasReported: boolean;
  isHost: boolean;
};

// The one button for the sign-up link that every cabang shares.
function SharedRegistrationButton({
  registrationUrl,
  language,
}: {
  registrationUrl: string;
  language: AppLanguage;
}) {
  return (
    <ButtonLink
      href={registrationUrl}
      target="_blank"
      rel="noopener noreferrer"
      variant="primary"
      size="lg"
      fullWidth
    >
      {wordsIn(COMPETITION_REPOST_WORDS, language).registerWithOrganizer}
      <Icon name="arrow-right" size="sm" />
    </ButtonLink>
  );
}

// The action at the top of the page: the shared sign-up link, else the way to the cabang that hold
// their own.
function RegistrationAction({
  cabang,
  isLombaClosed,
  now,
  language,
}: {
  cabang: RepostCabangView[];
  isLombaClosed: boolean;
  now: Date;
  language: AppLanguage;
}) {
  if (isLombaClosed) return <RegistrationUnavailable isLombaClosed language={language} />;

  const sharedUrl = sharedRegistrationUrlOf(cabang);
  if (sharedUrl !== null) {
    return <SharedRegistrationButton registrationUrl={sharedUrl} language={language} />;
  }

  const hasCabangToChoose = cabang.some(
    (entry) => entry.registrationUrl !== null && isRegistrationOpenIn(entry, now),
  );
  if (!hasCabangToChoose) {
    return <RegistrationUnavailable isLombaClosed={false} language={language} />;
  }
  return (
    <ButtonLink href="#cabang-heading" variant="primary" size="lg" fullWidth>
      {wordsIn(COMPETITION_REPOST_WORDS, language).chooseCabang}
    </ButtonLink>
  );
}

// The action inside one cabang tab. A closed cabang gets none, because its badge says it is closed.
function CabangRegistrationAction({
  cabang,
  now,
  language,
}: {
  cabang: RepostCabangView;
  now: Date;
  language: AppLanguage;
}) {
  if (!isRegistrationOpenIn(cabang, now)) return null;

  const words = wordsIn(COMPETITION_REPOST_WORDS, language);
  if (cabang.registrationUrl === null) {
    return <p className="detail-rail-note">{words.noRegistrationLink}</p>;
  }
  return (
    <ButtonLink
      href={cabang.registrationUrl}
      target="_blank"
      rel="noopener noreferrer"
      variant="outline"
    >
      {words.registerWithOrganizer}
      <Icon name="arrow-right" size="sm" />
    </ButtonLink>
  );
}

// One tab per cabang. A cabang has its own action only where the cabang do not share one link, and
// its own guidebook only where they do not share one guidebook.
const signedInCabangTabsOf = (
  competitionId: string,
  cabang: RepostCabangView[],
  { isLombaClosed, now }: { isLombaClosed: boolean; now: Date },
  language: AppLanguage,
) => {
  const hasOwnLinks =
    sharedRegistrationUrlOf(cabang) === null &&
    cabang.some((entry) => entry.registrationUrl !== null);
  const showsActions = !isLombaClosed && hasOwnLinks;
  const showsGuidebook = !isGuidebookShared(cabang);
  return cabang.map((entry) => {
    const closeBadge = cabangCloseBadgeOf(entry, isLombaClosed, now, language);
    const options = { competitionId, closeBadge, showsGuidebook };
    const action = showsActions ? (
      <CabangRegistrationAction cabang={entry} now={now} language={language} />
    ) : null;
    return {
      id: entry.id,
      label: entry.title,
      panel: (
        <RepostCabangPanel
          rows={signedInCabangTabRowsOf(entry, options, language)}
          prizes={entry.prizes}
          action={action}
          language={language}
        />
      ),
    };
  });
};

function ReportAction({
  competitionId,
  viewer,
}: {
  competitionId: string;
  viewer: RepostDetailViewer;
}) {
  if (viewer.isHost) return null;
  return (
    <ReportCompetitionButton
      competitionId={competitionId}
      expectedUserId={viewer.userId}
      initialReported={viewer.viewerHasReported}
    />
  );
}

// The request form lists contacts by name and role only. The numbers stay out of the client props.
const contactsOfRequestFormOf = (contacts: PublicRepostDetail["contacts"]) =>
  contacts.map(({ id, name, roleLabel }) => ({ id, name, roleLabel }));

function RepostSideStack({
  competition,
  repost,
  viewer,
  now,
  isLombaClosed,
  language,
}: {
  competition: PublicCompetitionDetail;
  repost: PublicRepostDetail;
  viewer: RepostDetailViewer;
  now: Date;
  isLombaClosed: boolean;
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <div className="detail-side-stack">
      <aside className="detail-side" aria-label={words.registrationSummaryName}>
        <div className="detail-side-body">
          <SideCardDate
            date={signedInSideDateOf(competition, repost, now, language)}
            now={now}
            isLate={competition.phase === "results_overdue"}
            language={language}
          />
          <div className="detail-primary-actions" id="register-actions">
            <RegistrationAction
              cabang={repost.categories}
              isLombaClosed={isLombaClosed}
              now={now}
              language={language}
            />
            {viewer.canSave ? (
              <SaveButton
                competitionId={competition.id}
                initialSaved={viewer.initialSaved}
                expectedUserId={viewer.userId}
              />
            ) : null}
          </div>
        </div>
      </aside>
      <div className="detail-side-links">
        <ReportAction competitionId={competition.id} viewer={viewer} />
        <RepostTakedownRequestButton
          competitionId={competition.id}
          contacts={contactsOfRequestFormOf(repost.contacts)}
        />
        <ClaimLink
          competitionId={competition.id}
          organizer={competition.organizer}
          claimedAt={repost.claimedAt}
          language={language}
        />
      </div>
    </div>
  );
}

/**
 * The body of the page of a published repost for a signed-in viewer, laid out as a hosted
 * competition: the band, the facts, the Linimasa, the prizes, the cabang lomba and Ketentuan, then
 * the notice that Lombakita does not run it and the way to register, which leaves for the
 * organiser. It never shows the account that posted it.
 */
export function RepostDetail({
  competition,
  repost,
  viewer,
  now,
  language,
}: {
  competition: PublicCompetitionDetail;
  repost: PublicRepostDetail;
  viewer: RepostDetailViewer;
  now: Date;
  language: AppLanguage;
}) {
  const closeAt = competition.registrationEndAt;
  const isLombaClosed = closeAt !== null && closeAt.getTime() < now.getTime();
  const hasSeveralCabang = repost.categories.length > 1;
  const singleCabang = repost.categories.length === 1 ? repost.categories[0] : undefined;
  const facts = signedInFactCellsOf(competition, repost, language);
  const linimasaNodes = signedInLinimasaNodesOf(competition, repost, now, language);
  const { posters, tintSourcePath } = signedInHeroPostersOf(competition, repost);
  const sharedUrl = sharedRegistrationUrlOf(repost.categories);
  const stickyBarUrl = isLombaClosed ? null : sharedUrl;
  const cabangTabs = signedInCabangTabsOf(
    competition.id,
    repost.categories,
    { isLombaClosed, now },
    language,
  );

  return (
    <>
      <DetailHeroBand
        topicForColour={bandTopicOf(repost.categories)}
        phase={competition.phase}
        underReview={competition.underReview}
        title={competition.title}
        description={singleCabang?.description || null}
        tags={bandTagsOf(repost.categories, language)}
        organizerLogoUrl={bandLogoUrlOf(competition.organizer)}
        organizerName={
          <OrganizerValue
            organizerLine={repost.organizerLine}
            organizer={competition.organizer}
            language={language}
          />
        }
        organizerMark={null}
        poster={
          <DetailHeroPoster
            title={competition.title}
            posters={posters}
            tintSourcePath={tintSourcePath}
          />
        }
        language={language}
      />

      <div className="page-shell detail-layout detail-layout-hosted">
        <article className="detail-main detail-main-hosted">
          <DetailFacts main={facts.main} more={facts.more} language={language} />
          {linimasaNodes.length > 0 ? (
            <DetailLinimasa nodes={linimasaNodes} nowIso={now.toISOString()} />
          ) : null}
          {singleCabang && singleCabang.prizes.length > 0 ? (
            <PrizesSection prizes={singleCabang.prizes} language={language} />
          ) : null}
          {hasSeveralCabang ? <CabangTabsSection tabs={cabangTabs} language={language} /> : null}
          <KetentuanSection
            rows={signedInKetentuanRowsOf(competition.id, repost, language)}
            language={language}
          />
          <Feedback tone="info">
            <p>{wordsIn(COMPETITION_REPOST_WORDS, language).publicNotice}</p>
          </Feedback>
        </article>

        <RepostSideStack
          competition={competition}
          repost={repost}
          viewer={viewer}
          now={now}
          isLombaClosed={isLombaClosed}
          language={language}
        />
        {stickyBarUrl !== null ? (
          <RegisterStickyBar targetId="register-actions">
            <SharedRegistrationButton registrationUrl={stickyBarUrl} language={language} />
          </RegisterStickyBar>
        ) : null}
      </div>
    </>
  );
}
