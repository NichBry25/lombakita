import { notFound } from "next/navigation";
import { ButtonLink, Feedback, PageHeader } from "@/components/ui";
import { RepostClaimForm } from "@/components/reposts/repost-claim-form";
import { absoluteSiteUrl } from "@/config/site-url";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { REPOST_REFUSAL_WORDS } from "@/lib/language/words/repost-refusal-words";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { readRequestLanguage } from "@/server/language/request-language";
import {
  CLAIM_DOCUMENT_RULES,
  readClaimPageState,
  type ClaimPageState,
} from "@/server/reposts/repost-claim-service";
import { RepostError } from "@/server/reposts/repost-error";
import { assertAccountMayActOnReposts } from "@/server/reposts/repost-manual-mutation";

const NOT_CLAIMABLE_CODES: readonly string[] = [
  "repost_not_found",
  "repost_not_hosted",
  "repost_not_claimable",
];

const loadAccountRefusalMessage = async (
  userId: string,
  language: AppLanguage,
): Promise<string | null> => {
  try {
    await assertAccountMayActOnReposts(userId, getDb());
    return null;
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    const sentences: Partial<Record<string, string>> = wordsIn(
      REPOST_REFUSAL_WORDS,
      language,
    ).accountRefusals;
    return sentences[error.code] ?? error.message;
  }
};

const loadClaimStateOrNotFound = async (
  userId: string,
  competitionId: string,
): Promise<ClaimPageState> => {
  try {
    return await readClaimPageState(userId, competitionId);
  } catch (error) {
    if (error instanceof RepostError && NOT_CLAIMABLE_CODES.includes(error.code)) notFound();
    throw error;
  }
};

export default async function RepostClaimPage({
  params,
}: {
  params: Promise<{ competitionId: string }>;
}) {
  const { competitionId } = await params;
  const session = await requireActiveSessionPage({ callbackPath: `/klaim/${competitionId}` });
  if (!isRepostIdShaped(competitionId)) notFound();
  const userId = session.user.id;
  const language = await readRequestLanguage();
  const pageTitle = wordsIn(COMPETITION_REPOST_WORDS, language).claim;

  const refusalMessage = await loadAccountRefusalMessage(userId, language);
  if (refusalMessage !== null) {
    const { seeCompetitionList } = wordsIn(REPOST_FORM_WORDS, language).page;
    return (
      <main className="page-shell app-page admin-page">
        <PageHeader title={pageTitle} />
        <Feedback tone="warning">{refusalMessage}</Feedback>
        <div>
          <ButtonLink href={addressInLanguage(language, "/competitions")} variant="outline">
            {seeCompetitionList}
          </ButtonLink>
        </div>
      </main>
    );
  }

  const state = await loadClaimStateOrNotFound(userId, competitionId);
  const targets = state.targets.map((target) => ({
    institutionId: target.institutionId,
    displayName: target.displayName,
    workspaceUrl: absoluteSiteUrl(`/institution/${target.slug}`),
  }));
  const openClaim = state.openClaim
    ? {
        id: state.openClaim.id,
        status: state.openClaim.status,
        documentCount: state.openClaim.documentCount,
      }
    : null;

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader title={pageTitle} description={state.title} />
      <RepostClaimForm
        competitionId={competitionId}
        expectedUserId={userId}
        targets={targets}
        repostPath={state.repostPath}
        repostUrl={absoluteSiteUrl(state.repostPath)}
        offersOrganizationEmail={state.offersOrganizationEmail}
        offersInstagramBio={state.offersInstagramBio}
        openClaim={openClaim}
        documentRules={{ ...CLAIM_DOCUMENT_RULES, mimeTypes: [...CLAIM_DOCUMENT_RULES.mimeTypes] }}
      />
    </main>
  );
}
