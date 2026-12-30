"use client";

import { useRouter } from "next/navigation";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, Card, EmptyState } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { type ModalOutcome, useModal, useToast } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { CONNECTED_APP_WORDS } from "@/lib/language/words/connected-app-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import type { ConnectedApp } from "@/server/connected-apps/connected-app-list-service";

type ConnectedAppsListProps = {
  apps: ConnectedApp[];
  expectedUserId: string;
};

export function ConnectedAppsList({ apps, expectedUserId }: ConnectedAppsListProps) {
  const router = useRouter();
  const { openModal } = useModal();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(CONNECTED_APP_WORDS);

  const disconnect = async (appKey: string): Promise<ModalOutcome> => {
    const response = await sessionFetch(expectedUserId, `/api/v1/me/connected-apps/${appKey}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      const code = await readErrorCode(response);
      const message = errorMessageFor(code, {}, words.list.notDisconnected, language);
      return { ok: false, message };
    }

    addToast({ type: "success", message: words.list.disconnectedToast });
    router.refresh();
    return { ok: true };
  };

  const confirmDisconnect = (appKey: string) =>
    openModal({
      title: words.list.disconnectDialogTitle,
      body: words.list.disconnectDialogText,
      alert: true,
      actions: [
        { label: words.list.cancelButton },
        {
          label: words.list.disconnectButton,
          variant: "primary",
          tone: "danger",
          onClick: () => disconnect(appKey),
        },
      ],
    });

  if (apps.length === 0) {
    return (
      <EmptyState
        kind="nothing-yet"
        title={words.list.emptyTitle}
        description={words.list.emptyText}
      />
    );
  }

  return (
    <div className="connected-apps">
      <ul className="connected-apps-rows">
        {apps.map((app) => (
          <Card as="li" key={app.key} className="connected-app-card">
            <div className="stack-xs">
              <h2 className="connected-app-name">{app.name}</h2>
              <p className="connected-app-fact">{app.host}</p>
              <p className="connected-app-fact">
                {words.list.connectedSince} <LocalDate value={app.connectedAt} format="shortDate" />
              </p>
              <p className="connected-app-fact">
                {app.lastUsedAt ? (
                  <>
                    {words.list.lastUsed} <LocalDate value={app.lastUsedAt} format="shortDate" />
                  </>
                ) : (
                  words.list.notUsedYet
                )}
              </p>
              <h3 className="consent-list-heading">{words.consent.canHeading}</h3>
              <ul className="consent-list">
                {app.scopes.map((scope) => (
                  <li key={scope}>{words.permissions[scope]}</li>
                ))}
              </ul>
              {app.scopes.includes("competitions_view") ? (
                <p className="connected-app-fact">{words.consent.ownersSeeConnection}</p>
              ) : null}
            </div>
            <Button
              type="button"
              variant="outline"
              tone="danger"
              onClick={() => confirmDisconnect(app.key)}
            >
              {words.list.disconnectButton}
            </Button>
          </Card>
        ))}
      </ul>
      <p className="connected-app-fact">{words.list.lapseNote}</p>
    </div>
  );
}
