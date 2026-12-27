"use client";

import { useWords } from "@/components/language/use-words";
import { useModal } from "@/components/ui/primitives";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";

// Opens the pop-up that asks whether to drop what was typed. `leave` runs only if the user chooses
// to drop it. `body` replaces the default sentence when the page knows why it cannot save.
export function useConfirmLeavingUnsavedChanges() {
  const { openModal } = useModal();
  const words = useWords(COMPETITION_EDITOR_WORDS).leaveDialog;

  return (leave: () => void, body: string = words.body) => {
    openModal({
      title: words.title,
      body,
      alert: true,
      actions: [
        { label: words.stay },
        { label: words.discard, variant: "primary", tone: "danger", onClick: leave },
      ],
    });
  };
}
