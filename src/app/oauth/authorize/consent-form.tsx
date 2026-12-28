"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, ButtonLink, usePageTransition } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { CONNECTED_APP_WORDS } from "@/lib/language/words/connected-app-words";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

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

type ConsentFormProps = {
  // The query of the authorize request, sent back for the server to check again.
  query: string;
  consentPath: string;
  declineAddress: string;
  expectedUserId: string;
};

export function ConsentForm({
  query,
  consentPath,
  declineAddress,
  expectedUserId,
}: ConsentFormProps) {
  const [isAllowing, setIsAllowing] = useState(false);
  const { begin } = usePageTransition();
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(CONNECTED_APP_WORDS).consent;
  const { requestNotSent } = useWords(SHARED_REFUSAL_WORDS);

  const showRefusal = async (response: Response) => {
    const code = await readErrorCode(response);
    // The shared sentence for forbidden speaks of access to an action, not of the access asked here.
    const surfaceCopy = { forbidden: words.refusedPress };
    const message = errorMessageFor(code, surfaceCopy, words.refusedPress, language);
    addToast({ type: "error", message });
  };

  const allow = async () => {
    setIsAllowing(true);
    try {
      const response = await sessionFetch(expectedUserId, "/api/v1/me/connected-apps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query }),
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
      <p className="consent-switch">
        {words.notYourAccount} <SwitchAccountButton consentPath={consentPath} />
      </p>
    </div>
  );
}
