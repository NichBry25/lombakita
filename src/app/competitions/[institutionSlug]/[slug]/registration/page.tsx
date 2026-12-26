import { notFound, redirect } from "next/navigation";
import { isSelfServiceRole, sessionHasRole } from "@/lib/access/roles";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_ACTION_WORDS } from "@/lib/language/words/competition-action-words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { REGISTRATION_PAGE_WORDS } from "@/lib/language/words/registration-page-words";
import { readRequestLanguage } from "@/server/language/request-language";
import { removedByHostNotice } from "@/server/participants/participant-removal-core";
import { CabangChoiceList } from "./cabang-choice";
import {
  loadRegistrationCardsState,
  RegistrationAdvisories,
  RegistrationSections,
  RegistrationSummary,
  RegistrationWindowNotice,
} from "./registration-cards";
import { Feedback, PageHeader, TileHeader } from "@/components/ui";
import { CompetitionTopicTile } from "@/components/institution/competition-edit-frame";

type CabangSelection =
  | { kind: "no_cabang" }
  | { kind: "choice_needed" }
  | { kind: "chosen"; cabang: RepostCategoryView };

const firstQueryValue = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

// A parameter that names no cabang of the competition is a missing page, never the choice list.
const selectCabang = (
  cabang: RepostCategoryView[],
  requestedCabangId: string | undefined,
): CabangSelection => {
  if (cabang.length === 0) return { kind: "no_cabang" };
  if (requestedCabangId !== undefined) {
    const named = cabang.find((entry) => entry.id === requestedCabangId);
    if (!named) return notFound();
    return { kind: "chosen", cabang: named };
  }
  const [only] = cabang;
  if (cabang.length === 1 && only) return { kind: "chosen", cabang: only };
  return { kind: "choice_needed" };
};

// Dedicated registration surface. The detail page at `..` is read-only; candidates click
// "Daftar" there which navigates here. This separation keeps reading vs. registering distinct
// flows and gives the registration UI a full surface to host both individual and team paths.
export default async function CompetitionRegistrationPage(props: {
  params: Promise<{ institutionSlug: string; slug: string }>;
  searchParams: Promise<{ cabang?: string | string[] }>;
}) {
  const session = await requireActiveSessionPage({
    callbackPath: props.params.then(
      ({ institutionSlug, slug }) => `/competitions/${institutionSlug}/${slug}/registration`,
    ),
  });
  const language = await readRequestLanguage();
  const words = wordsIn(REGISTRATION_PAGE_WORDS, language);
  const { institutionSlug, slug } = await props.params;
  const detailPath = `/competitions/${institutionSlug}/${slug}`;
  const registrationPath = `${detailPath}/registration`;
  const detailAddress = addressInLanguage(language, detailPath);

  // A staff account can never register, so the address has nothing to show it.
  if (!isSelfServiceRole(session.user.role)) redirect(detailAddress);

  if (!sessionHasRole(session.user.role, session.user.verifiedRoles, "candidate")) {
    return (
      <main className="page-shell app-page registration-page">
        <PageHeader
          title={words.onlyCandidatesTitle}
          description={words.candidateAccountNeeded}
          backHref={detailAddress}
          language={language}
        />
        <Feedback tone="warning">{words.notCandidateAccount}</Feedback>
      </main>
    );
  }

  const competition = await getPublicCompetitionDetail(institutionSlug, slug);
  if (!competition) notFound();
  if (competition.channel === "staff_repost" || competition.channel === "manual_repost") {
    notFound();
  }

  const { cabang: requestedCabang } = await props.searchParams;
  const selection = selectCabang(competition.cabang, firstQueryValue(requestedCabang));
  const now = new Date();

  if (selection.kind === "choice_needed") {
    const pageWords = wordsIn(COMPETITION_PAGE_WORDS, language);
    return (
      <main className="page-shell app-page card-stack-page registration-page">
        <TileHeader
          tile={<CompetitionTopicTile topic={competition.topics[0] ?? null} />}
          title={words.chooseBranchTitle}
          subLine={competition.title}
          backHref={detailAddress}
          backName={competition.title}
          language={language}
        />

        {competition.underReview ? (
          <Feedback tone="warning" lead={pageWords.underReviewTitle}>
            {pageWords.underReviewBody}
          </Feedback>
        ) : competition.registrationPaused ? (
          <Feedback tone="info">{pageWords.registrationPausedNote}</Feedback>
        ) : null}

        <CabangChoiceList
          cabang={competition.cabang}
          registrationPath={registrationPath}
          now={now}
          language={language}
        />
      </main>
    );
  }

  const cabang = selection.kind === "chosen" ? selection.cabang : null;
  const headerTopic = cabang?.topics[0] ?? competition.topics[0] ?? null;
  const cards = await loadRegistrationCardsState({
    competition,
    cabang,
    institutionSlug,
    userId: session.user.id,
    now,
  });
  // This address only registers. A registration the candidate holds lives on its own page.
  if (cards.heldRegistrationId !== null) {
    redirect(`/candidate-dashboard/registrations/${cards.heldRegistrationId}`);
  }
  const headerNamesCabang = cabang !== null && competition.cabang.length >= 2;

  return (
    <main className="page-shell app-page card-stack-page registration-page">
      <TileHeader
        tile={<CompetitionTopicTile topic={headerTopic} />}
        title={wordsIn(COMPETITION_ACTION_WORDS, language).register.action}
        subLine={headerNamesCabang ? `${competition.title} · ${cabang.title}` : competition.title}
        backHref={headerNamesCabang ? registrationPath : detailAddress}
        backName={headerNamesCabang ? words.chooseBranchTitle : competition.title}
        language={language}
      />

      <RegistrationWindowNotice state={cards} language={language} />
      <RegistrationAdvisories state={cards} language={language} />

      {/* A removed person is barred from both paths, so neither is offered. */}
      {cards.removedByHostReason !== null && (
        <Feedback tone="warning">
          {removedByHostNotice(cards.removedByHostReason, language)}
        </Feedback>
      )}

      <RegistrationSummary state={cards} now={now} language={language} />
      <RegistrationSections state={cards} language={language} />
    </main>
  );
}
