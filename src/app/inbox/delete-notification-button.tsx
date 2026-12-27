"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IconButton } from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { COMPETITION_REFUSAL_WORDS } from "@/lib/language/words/competition-refusal-words";
import { INBOX_WORDS } from "@/lib/language/words/inbox-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { useToast } from "@/components/ui/primitives";

const deleteNotificationErrorCopyOf = (
  refusals: (typeof INBOX_WORDS)[AppLanguage]["refusals"],
): Partial<Record<string, string>> => ({
  notification_not_found: refusals.notification_not_found,
});

export function DeleteNotificationButton({
  notificationId,
  expectedUserId,
}: {
  notificationId: string;
  expectedUserId: string;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const language = useLanguage();
  const inboxWords = useWords(INBOX_WORDS);
  const refusalWords = useWords(COMPETITION_REFUSAL_WORDS);
  const words = inboxWords.notificationButtons;
  const [pending, setPending] = useState(false);

  const onClick = async () => {
    setPending(true);
    try {
      const res = await sessionFetch(expectedUserId, `/api/v1/me/notifications/${notificationId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const code = await readErrorCode(res);
        addToast({
          type: "error",
          message: errorMessageFor(
            code,
            deleteNotificationErrorCopyOf(inboxWords.refusals),
            words.deleteFailed,
            language,
          ),
        });
        setPending(false);
        return;
      }
      router.refresh();
    } catch {
      addToast({ type: "error", message: refusalWords.networkWentWrong });
      setPending(false);
    }
  };

  return (
    <IconButton
      icon="trash"
      label={words.deleteButtonName}
      variant="outline"
      onClick={onClick}
      loading={pending}
    />
  );
}
