"use client";

import { useWords } from "@/components/language/use-words";
import { Button } from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
import { REPOST_LIST_WORDS } from "@/lib/language/words/repost-list-words";

export function TakenDownReasonButton({ title, reason }: { title: string; reason: string }) {
  const { openModal } = useModal();
  const words = useWords(REPOST_LIST_WORDS).reason;

  const openReason = () => {
    openModal({
      title: words.popUpTitle,
      body: reason,
      actions: [{ label: words.close, variant: "primary" }],
    });
  };

  return (
    <Button variant="link" size="sm" onClick={openReason} aria-label={words.buttonName(title)}>
      {words.button}
    </Button>
  );
}
