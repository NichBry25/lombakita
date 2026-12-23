"use client";

import { useModal } from "@/components/ui/primitives";

const UNSAVED_CHANGES_BODY =
  "Perubahan di halaman ini belum tersimpan dan akan hilang jika Anda keluar.";

// Opens the pop-up that asks whether to drop what was typed. `leave` runs only if the user chooses
// to drop it. `body` replaces the default sentence when the page knows why it cannot save.
export function useConfirmLeavingUnsavedChanges() {
  const { openModal } = useModal();

  return (leave: () => void, body: string = UNSAVED_CHANGES_BODY) => {
    openModal({
      title: "Keluar tanpa menyimpan?",
      body,
      alert: true,
      actions: [
        { label: "Tetap di sini" },
        { label: "Buang perubahan", variant: "primary", tone: "danger", onClick: leave },
      ],
    });
  };
}
