import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Feedback, PageHeader } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { wordsIn } from "@/lib/language/words";
import { CONNECTED_APP_WORDS } from "@/lib/language/words/connected-app-words";
import { assertAuthenticatedSession } from "@/server/auth/access-core";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { CONNECTED_APP_CLIENTS } from "@/server/connected-apps/connected-app-clients";
import {
  type ConnectedApp,
  listConnectedApps,
  readConnectionEndedByReuse,
} from "@/server/connected-apps/connected-app-list-service";
import { isConnectableRole } from "@/server/connected-apps/connected-app-live-check";
import { readRequestLanguage } from "@/server/language/request-language";
import { ConnectedAppsList } from "./connected-apps-list";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  return { title: wordsIn(CONNECTED_APP_WORDS, language).list.title };
}

const CONNECTED_APPS_PATH = "/connected-apps";

// The apps whose connection we ended, each with the time we ended it. An app that the list shows
// still has access through another connection, so it is left out.
const readEndedByReuse = async (userId: string, listedApps: ConnectedApp[]) => {
  const listedKeys = new Set(listedApps.map(({ key }) => key));
  const unlistedClients = CONNECTED_APP_CLIENTS.filter(({ key }) => !listedKeys.has(key));
  const readings = await Promise.all(
    unlistedClients.map(async ({ key, clientId }) => {
      const endedAt = await readConnectionEndedByReuse(userId, clientId);
      return { key, endedAt };
    }),
  );
  return readings.flatMap(({ key, endedAt }) => (endedAt === null ? [] : [{ key, endedAt }]));
};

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
  const endedByReuse = apps === null ? [] : await readEndedByReuse(userId, apps);

  return (
    <main className="page-shell app-page">
      <PageHeader title={words.list.title} />
      {endedByReuse.map(({ key, endedAt }) => (
        <div key={key} className="connected-apps">
          <Feedback tone="warning">
            {words.list.endedByReuse.beforeDate}
            <LocalDate value={endedAt} format="shortDate" />
            {words.list.endedByReuse.afterDate}
          </Feedback>
        </div>
      ))}
      {apps === null ? (
        <p>{words.staffText}</p>
      ) : (
        <ConnectedAppsList apps={apps} expectedUserId={userId} />
      )}
    </main>
  );
}
