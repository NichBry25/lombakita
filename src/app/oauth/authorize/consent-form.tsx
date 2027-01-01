"use client";

import { type ReactNode, useState } from "react";
import { signOut } from "next-auth/react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, ButtonLink, CheckboxField, FormError, usePageTransition } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  addNeededScopes,
  dropScopesLeftWithoutNeed,
  READING_CONNECTED_APP_SCOPES,
} from "@/lib/connected-apps/connected-app-scope-needs";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { CONNECTED_APP_WORDS } from "@/lib/language/words/connected-app-words";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import type { ConnectedAppScope } from "@/server/connected-apps/connected-app-authorize-request";

/** Signs out and comes back to the same address, where the next account signs in. */
export function SwitchAccountButton({ consentPath }: { consentPath: string }) {
  const { begin } = usePageTransition();
  const words = useWords(CONNECTED_APP_WORDS).consent;

  const switchAccount = () => {
    begin();
    void signOut({ callbackUrl: consentPath });
  };

  return (
    <Button type="button" variant="link" size="sm" onClick={switchAccount}>
      {words.switchAccount}
    </Button>
  );
}

export function SwitchAccountLine({ consentPath }: { consentPath: string }) {
  const words = useWords(CONNECTED_APP_WORDS).consent;
  return (
    <p className="consent-switch">
      {words.notYourAccount} <SwitchAccountButton consentPath={consentPath} />
    </p>
  );
}

type ConsentFormProps = {
  // The query of the authorize request, sent back for the server to check again.
  query: string;
  consentPath: string;
  declineAddress: string;
  expectedUserId: string;
  // The permissions this account can be offered.
  scopes: readonly ConnectedAppScope[];
  // What stands between the permissions and the press.
  children: ReactNode;
};

const CHOICE_HEADING_ID = "consent-choice-heading";
const CHOICE_ERROR_ID = "consent-choice-error";
const DRAFT_NOTE_ID = "consent-draft-note";
const SAVES_NOTE_ID = "consent-saves-note";

// The permissions whose box is described by a note below the list.
const NOTE_ID_OF: Partial<Record<ConnectedAppScope, string>> = {
  competitions_draft: DRAFT_NOTE_ID,
  candidate_saves: SAVES_NOTE_ID,
};

export function ConsentForm({
  query,
  consentPath,
  declineAddress,
  expectedUserId,
  scopes,
  children,
}: ConsentFormProps) {
  const [isAllowing, setIsAllowing] = useState(false);
  // A permission that writes starts empty, so that only the person ticks it.
  const [tickedScopes, setTickedScopes] = useState(() =>
    scopes.filter((scope) => READING_CONNECTED_APP_SCOPES.includes(scope)),
  );
  const [isChoiceMissing, setIsChoiceMissing] = useState(false);
  const { begin } = usePageTransition();
  const { addToast } = useToast();
  const language = useLanguage();
  const allWords = useWords(CONNECTED_APP_WORDS);
  const words = allWords.consent;
  const { requestNotSent } = useWords(SHARED_REFUSAL_WORDS);

  const tick = (scope: ConnectedAppScope, isTicked: boolean) => {
    const others = tickedScopes.filter((ticked) => ticked !== scope);
    const chosen = isTicked
      ? addNeededScopes([...others, scope])
      : dropScopesLeftWithoutNeed(others);
    setTickedScopes(chosen);
    setIsChoiceMissing(false);
  };

  const offersDrafting = scopes.includes("competitions_draft");
  const offersSaving = scopes.includes("candidate_saves");
  const descriptionIdsOf = (scope: ConnectedAppScope): string | undefined => {
    const noteId = NOTE_ID_OF[scope] ?? null;
    const errorId = isChoiceMissing ? CHOICE_ERROR_ID : null;
    const ids = [noteId, errorId].filter((id) => id !== null);
    return ids.length === 0 ? undefined : ids.join(" ");
  };

  const showRefusal = async (response: Response) => {
    const code = await readErrorCode(response);
    // The shared sentence for forbidden speaks of access to an action, not of the access asked here.
    const surfaceCopy = { forbidden: words.refusedPress };
    const message = errorMessageFor(code, surfaceCopy, words.refusedPress, language);
    addToast({ type: "error", message });
  };

  const allow = async () => {
    if (tickedScopes.length === 0) {
      setIsChoiceMissing(true);
      return;
    }
    setIsAllowing(true);
    try {
      const response = await sessionFetch(expectedUserId, "/api/v1/me/connected-apps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, scopes: tickedScopes }),
      });

      if (response.ok) {
        const { redirectTo } = (await response.json()) as { redirectTo: string };
        begin();
        window.location.assign(redirectTo);
        return;
      }

      // The page itself sends a session that has ended to sign in again.
      if (response.status === 401) {
        window.location.reload();
        return;
      }
      await showRefusal(response);
    } catch {
      addToast({ type: "error", message: requestNotSent });
    }
    setIsAllowing(false);
  };

  return (
    <div className="stack-md">
      <section className="stack-xs" role="group" aria-labelledby={CHOICE_HEADING_ID}>
        <h2 id={CHOICE_HEADING_ID} className="consent-list-heading">
          {words.canHeading}
        </h2>
        <div className="stack-xs consent-choices">
          {scopes.map((scope) => (
            <CheckboxField
              key={scope}
              id={`consent-${scope}`}
              checked={tickedScopes.includes(scope)}
              onChange={(event) => tick(scope, event.target.checked)}
              aria-describedby={descriptionIdsOf(scope)}
              aria-invalid={isChoiceMissing || undefined}
            >
              {allWords.permissions[scope]}
            </CheckboxField>
          ))}
        </div>
        {offersDrafting ? (
          <p id={DRAFT_NOTE_ID} className="consent-note">
            {words.draftStartsEmpty} {words.needsView}
          </p>
        ) : null}
        {offersSaving ? (
          <p id={SAVES_NOTE_ID} className="consent-note">
            {words.savesNote}
          </p>
        ) : null}
        <div className="form-message-row">
          {isChoiceMissing ? <FormError id={CHOICE_ERROR_ID}>{words.chooseOne}</FormError> : null}
        </div>
      </section>
      {children}
      <div className="stack-sm">
        <p className="consent-note">{words.confirmLine}</p>
        <div className="auth-form-actions" data-layout="together">
          <ButtonLink href={declineAddress} variant="outline">
            {words.declineButton}
          </ButtonLink>
          <Button type="button" variant="primary" loading={isAllowing} onClick={() => void allow()}>
            {words.allowButton}
          </Button>
        </div>
        <SwitchAccountLine consentPath={consentPath} />
      </div>
    </div>
  );
}
