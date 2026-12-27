"use client";

import { useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { IconButton } from "@/components/ui";
import { errorMessageFor } from "@/lib/errors/error-copy";
import {
  COMPETITION_ACTION_WORDS,
  type SaveWords,
} from "@/lib/language/words/competition-action-words";
import { sessionFetch } from "@/lib/session/session-fetch";
import { useToast } from "@/components/ui/primitives";

const saveErrorCopyOf = (words: SaveWords): Partial<Record<string, string>> => ({
  competition_not_found: words.competitionNotFound,
  competition_not_saveable: words.competitionNotSaveable,
  forbidden: words.notCandidate,
});

type Props = {
  competitionId: string;
  initialSaved: boolean;
  expectedUserId: string;
};

export function SaveButton({ competitionId, initialSaved, expectedUserId }: Props) {
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(COMPETITION_ACTION_WORDS).save;
  const [saved, setSaved] = useState(initialSaved);
  const [loading, setLoading] = useState(false);

  const handleToggle = async () => {
    setLoading(true);
    const method = saved ? "DELETE" : "POST";
    try {
      const res = await sessionFetch(expectedUserId, `/api/v1/competitions/${competitionId}/save`, {
        method,
      });
      if (!res.ok) {
        const body = (await res.json()) as { error?: { code?: string } };
        const fallback = saved ? words.removeFailed : words.saveFailed;
        addToast({
          type: "error",
          message: errorMessageFor(body.error?.code, saveErrorCopyOf(words), fallback, language),
        });
      } else {
        setSaved(!saved);
        addToast({ type: "success", message: saved ? words.removed : words.saved });
      }
    } catch {
      addToast({ type: "error", message: words.connectionFailed });
    } finally {
      setLoading(false);
    }
  };

  return (
    <IconButton
      type="button"
      variant="outline"
      size="lg"
      className="detail-save-action"
      icon="bookmark"
      label={words.saveAction}
      tooltip={saved ? words.removeAction : words.saveAction}
      aria-pressed={saved}
      data-saved={saved ? "true" : "false"}
      onClick={handleToggle}
      loading={loading}
    />
  );
}
