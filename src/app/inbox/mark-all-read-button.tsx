"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { sessionFetch } from "@/lib/session/session-fetch";
import { useToast } from "@/components/ui/primitives";

const MARK_ALL_READ_FALLBACK = "Gagal menandai semua notifikasi sebagai dibaca. Coba lagi.";

export function MarkAllReadButton({ expectedUserId }: { expectedUserId: string }) {
  const router = useRouter();
  const { addToast } = useToast();
  const [pending, setPending] = useState(false);

  const onClick = async () => {
    setPending(true);
    try {
      const res = await sessionFetch(expectedUserId, "/api/v1/me/notifications/read-all", {
        method: "POST",
      });
      if (!res.ok) {
        addToast({ type: "error", message: MARK_ALL_READ_FALLBACK });
        setPending(false);
        return;
      }
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Terjadi kesalahan jaringan. Coba lagi." });
    }
    setPending(false);
  };

  return (
    <Button type="button" onClick={onClick} loading={pending} variant="link" size="sm">
      Tandai semua dibaca
    </Button>
  );
}
