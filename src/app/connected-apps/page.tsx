import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { wordsIn } from "@/lib/language/words";
import { CONNECTED_APP_WORDS } from "@/lib/language/words/connected-app-words";
import { assertAuthenticatedSession } from "@/server/auth/access-core";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { listConnectedApps } from "@/server/connected-apps/connected-app-list-service";
import { isConnectableRole } from "@/server/connected-apps/connected-app-live-check";
import { readRequestLanguage } from "@/server/language/request-language";
import { ConnectedAppsList } from "./connected-apps-list";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  return { title: wordsIn(CONNECTED_APP_WORDS, language).list.title };
}

const CONNECTED_APPS_PATH = "/connected-apps";

export default async function ConnectedAppsPage() {
  const session = await requireActiveSessionPage({ callbackPath: CONNECTED_APPS_PATH });
  // Throws, so that the failure page shows. An account that could not be read has no role here, and
  // signing in again would not give it one.
  if (session.user.accountStateUnavailable) assertAuthenticatedSession(session);
  const { id: userId, role } = session.user;
  if (!role) redirect(`/auth/login?callbackUrl=${encodeURIComponent(CONNECTED_APPS_PATH)}`);

  const language = await readRequestLanguage();
  const words = wordsIn(CONNECTED_APP_WORDS, language);
  const apps = isConnectableRole(role) ? await listConnectedApps(userId) : null;

  return (
    <main className="page-shell app-page">
      <PageHeader title={words.list.title} />
      {apps === null ? (
        <p>{words.staffText}</p>
      ) : (
        <ConnectedAppsList apps={apps} expectedUserId={userId} />
      )}
    </main>
  );
}
