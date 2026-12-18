"use client";

import { Button } from "@/components/ui";
import { useModal } from "@/components/ui/primitives";

export function TakenDownReasonButton({ title, reason }: { title: string; reason: string }) {
  const { openModal } = useModal();

  const openReason = () => {
    openModal({
      title: "Alasan repost diturunkan",
      body: reason,
      actions: [{ label: "Tutup", variant: "primary" }],
    });
  };

  return (
    <Button variant="link" size="sm" onClick={openReason} aria-label={`Lihat alasan ${title}`}>
      Lihat alasan
    </Button>
  );
}
