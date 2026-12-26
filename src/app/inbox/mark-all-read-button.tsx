"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { useWords } from "@/components/language/use-words";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { INBOX_WORDS } from "@/lib/language/words/inbox-words";
import { sessionFetch } from "@/lib/session/session-fetch";
import { useToast } from "@/components/ui/primitives";

export function MarkAllReadButton({ expectedUserId }: { expectedUserId: string }) {
  const router = useRouter();
  const { addToast } = useToast();
  const words = useWords(INBOX_WORDS).notificationButtons;
  const refusalWords = useWords(COMPETITION_REFUSAL_WORDS);
  const [pending, setPending] = useState(false);

  const onClick = async () => {
    setPending(true);
    try {
      const res = await sessionFetch(expectedUserId, "/api/v1/me/notifications/read-all", {
        method: "POST",
      });
      if (!res.ok) {
        addToast({ type: "error", message: words.markAllReadFailed });
        setPending(false);
        return;
      }
      router.refresh();
    } catch {
      addToast({ type: "error", message: refusalWords.networkWentWrong });
    }
    setPending(false);
  };

  return (
    <Button type="button" onClick={onClick} loading={pending} variant="link" size="sm">
      {words.markAllReadButton}
    </Button>
  );
}
