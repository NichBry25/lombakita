import { ModerationConsole } from "./moderation-console";
import { moderationTabIdOf } from "./moderation-tabs";
import { StillFrozenCompetitions } from "./still-frozen-competitions";
import { PageHeader } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { MODERATION_WORDS } from "@/lib/language/words/moderation-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { requireSessionRole } from "@/server/auth/session";
import { listStillFrozenCompetitions } from "@/server/competitions/competition-report-service";
import { readRequestLanguage } from "@/server/language/request-language";

export default async function AdminModerationPage(props: {
  searchParams?: Promise<{ email?: string; cari?: string; slug?: string }>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/moderation" });
  const session = await requireSessionRole(["platform_ops"]);

  const searchParams = await props.searchParams;
  const language = await readRequestLanguage();
  const words = wordsIn(MODERATION_WORDS, language).page;
  const stillFrozen = await listStillFrozenCompetitions(session.user.id);
  return (
    <main className="page-shell app-page admin-page admin-moderation-page">
      <PageHeader title={words.title} description={words.description} />
      <StillFrozenCompetitions competitions={stillFrozen} language={language} />
      <ModerationConsole
        initialEmail={searchParams?.email}
        initialInstitutionSlug={searchParams?.slug}
        initialTabId={moderationTabIdOf(searchParams?.cari)}
      />
    </main>
  );
}
