"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import * as Sentry from "@sentry/nextjs";
import { Button, Icon } from "@/components/ui";
import { useWords } from "@/components/language/use-words";
import { SYSTEM_PAGE_WORDS } from "@/lib/language/words/system-page-words";

type ErrorPageProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  const router = useRouter();
  const words = useWords(SYSTEM_PAGE_WORDS).unexpectedError;

  useEffect(() => {
    console.error(error);
    if (!error.digest) {
      Sentry.captureException(error);
    }
  }, [error]);

  const retry = () => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  return (
    <main className="page-shell app-page system-state-page">
      <section className="system-state-card brand-band">
        <span className="system-state-icon" aria-hidden="true">
          <Icon name="close" size="xl" />
        </span>
        <h1>{words.heading}</h1>
        <p>{words.explanation}</p>
        <Button type="button" onClick={retry} variant="primary">
          {words.retryButton}
        </Button>
      </section>
    </main>
  );
}
