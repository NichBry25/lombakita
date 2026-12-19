import { notFound, redirect } from "next/navigation";
import { isSelfServiceRole, sessionHasRole } from "@/lib/access/roles";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { getPublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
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

const CABANG_CHOICE_TITLE = "Pilih cabang lomba";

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
  const { institutionSlug, slug } = await props.params;
  const detailPath = `/competitions/${institutionSlug}/${slug}`;
  const registrationPath = `${detailPath}/registration`;

  // A staff account can never register, so the address has nothing to show it.
  if (!isSelfServiceRole(session.user.role)) redirect(detailPath);

  if (!sessionHasRole(session.user.role, session.user.verifiedRoles, "candidate")) {
    return (
      <main className="page-shell app-page registration-page">
        <PageHeader
          title="Hanya kandidat yang dapat mendaftar"
          description="Akun kandidat yang terverifikasi diperlukan untuk memulai pendaftaran lomba."
          backHref={detailPath}
        />
        <p className="feedback" data-tone="warning">
          Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk mendaftar ke lomba ini.
        </p>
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
    return (
      <main className="page-shell app-page card-stack-page registration-page">
        <TileHeader
          tile={<CompetitionTopicTile topic={competition.topics[0] ?? null} />}
          title={CABANG_CHOICE_TITLE}
          subLine={competition.title}
          backHref={detailPath}
          backName={competition.title}
        />

        {competition.underReview ? (
          <Feedback tone="warning" lead={COMPETITION_UNDER_REVIEW_TITLE}>
            {COMPETITION_UNDER_REVIEW_BODY}
          </Feedback>
        ) : competition.registrationPaused ? (
          <Feedback tone="info">{REGISTRATION_PAUSED_NOTE}</Feedback>
        ) : null}

        <CabangChoiceList
          cabang={competition.cabang}
          registrationPath={registrationPath}
          now={now}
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
        title="Daftar"
        subLine={headerNamesCabang ? `${competition.title} · ${cabang.title}` : competition.title}
        backHref={headerNamesCabang ? registrationPath : detailPath}
        backName={headerNamesCabang ? CABANG_CHOICE_TITLE : competition.title}
      />

      <RegistrationWindowNotice state={cards} />
      <RegistrationAdvisories state={cards} />

      {/* A removed person is barred from both paths, so neither is offered. */}
      {cards.removedByHostReason !== null && (
        <Feedback tone="warning">{removedByHostNotice(cards.removedByHostReason)}</Feedback>
      )}

      <RegistrationSummary state={cards} />
      <RegistrationSections state={cards} />
    </main>
  );
}
