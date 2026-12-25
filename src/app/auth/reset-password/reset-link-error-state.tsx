"use client";

import { useWords } from "@/components/language/use-words";
import { ButtonLink } from "@/components/ui";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";

type ResetLinkErrorStateProps = {
  title: string;
  description?: string;
};

export function ResetLinkErrorState({ title, description }: ResetLinkErrorStateProps) {
  const words = useWords(PASSWORD_WORDS);

  return (
    <div className="auth-state auth-state-centered stack-md">
      <span className="auth-state-icon" data-tone="error" aria-hidden="true">
        !
      </span>
      <div className="stack-xs">
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      <ButtonLink variant="primary" size="md" href="/auth/forgot-password">
        {words.requestNewLinkButton}
      </ButtonLink>
    </div>
  );
}
