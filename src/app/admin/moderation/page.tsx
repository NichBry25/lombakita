import { ModerationConsole } from "./moderation-console";
import { moderationTabIdOf } from "./moderation-tabs";
import { PageHeader } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { MODERATION_WORDS } from "@/lib/language/words/moderation-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

export default async function AdminModerationPage(props: {
  searchParams?: Promise<{ email?: string; cari?: string; slug?: string }>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/moderation" });

  const searchParams = await props.searchParams;
  const language = await readRequestLanguage();
  const words = wordsIn(MODERATION_WORDS, language).page;
  return (
    <main className="page-shell app-page admin-page admin-moderation-page">
      <PageHeader title={words.title} description={words.description} />
      <ModerationConsole
        initialEmail={searchParams?.email}
        initialInstitutionSlug={searchParams?.slug}
        initialTabId={moderationTabIdOf(searchParams?.cari)}
      />
    </main>
  );
}
