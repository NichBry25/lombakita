"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, DetailList, EmptyState, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";

// One removal row as the staff route answers it. JSON carries the dates as ISO strings.
export type ParticipantRemovalLogItem = {
  id: string;
  competitionId: string;
  competitionTitle: string;
  institutionSlug: string;
  competitionSlug: string;
  scope: "participant" | "team_member" | "team";
  teamName: string | null;
  participantName: string;
  hostName: string | null;
  reason: string;
  removedAt: string;
  undoneAt: string | null;
};

type LogState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; items: ParticipantRemovalLogItem[] };

const LOG_URL = "/api/platform-ops/participant-removals";
const LOAD_FALLBACK = "Gagal memuat log penghapusan peserta.";
const LOAD_NETWORK_MESSAGE = "Gagal memuat log karena gangguan koneksi.";
const EMPTY_MESSAGE = "Belum ada penghapusan peserta.";
const DELETED_ACCOUNT_NAME = "Akun dihapus";

const SCOPE_LABELS: Record<ParticipantRemovalLogItem["scope"], string> = {
  participant: "Peserta",
  team_member: "Anggota tim",
  team: "Seluruh tim",
};

function RemovalCard({ item }: { item: ParticipantRemovalLogItem }) {
  const factRows = [
    { label: "Penyelenggara", value: item.hostName ?? DELETED_ACCOUNT_NAME },
    { label: "Dihapus", value: SCOPE_LABELS[item.scope] },
    ...(item.teamName === null ? [] : [{ label: "Tim", value: item.teamName }]),
    { label: "Alasan", value: item.reason },
    { label: "Waktu", value: <LocalDate value={item.removedAt} format="longDateTime" /> },
    ...(item.undoneAt === null
      ? []
      : [
          {
            label: "Dibatalkan",
            value: <LocalDate value={item.undoneAt} format="longDateTime" />,
          },
        ]),
  ];

  return (
    <Card as="li" className="content-section stack-md">
      <div className="section-heading">
        <div>
          <h3>{item.participantName}</h3>
          <p className="muted-copy">{item.competitionTitle}</p>
        </div>
        {item.undoneAt === null ? null : (
          <span className="status-badge" data-status="closed">
            Dibatalkan
          </span>
        )}
      </div>
      <DetailList rows={factRows} />
    </Card>
  );
}

// The staff Penghapusan tab: every host removal of a participant, newest first, with the host, the
// reason and the undo time. It only reads.
export function ParticipantRemovalQueue() {
  const { addToast } = useToast();
  const [log, setLog] = useState<LogState>({ status: "loading" });

  const fetchLog = useCallback(async (): Promise<ParticipantRemovalLogItem[] | null> => {
    try {
      const response = await fetch(LOG_URL);
      if (!response.ok) {
        addToast({ type: "error", message: LOAD_FALLBACK });
        return null;
      }
      const payload = (await response.json()) as { removals: ParticipantRemovalLogItem[] };
      return payload.removals;
    } catch {
      addToast({ type: "error", message: LOAD_NETWORK_MESSAGE });
      return null;
    }
  }, [addToast]);

  const stateOf = (items: ParticipantRemovalLogItem[] | null): LogState =>
    items === null ? { status: "failed" } : { status: "ready", items };

  const reload = useCallback(async () => {
    setLog({ status: "loading" });
    setLog(stateOf(await fetchLog()));
  }, [fetchLog]);

  useEffect(() => {
    let active = true;
    void fetchLog().then((items) => {
      if (active) setLog(stateOf(items));
    });
    return () => {
      active = false;
    };
  }, [fetchLog]);

  if (log.status === "loading") {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label="Memuat log penghapusan"
      >
        <Skeleton variant="media" />
        <Skeleton variant="media" />
      </div>
    );
  }

  if (log.status === "failed") {
    return (
      <EmptyState
        kind="not-found"
        title="Log belum dapat dimuat"
        description="Muat ulang untuk mencoba lagi."
        action={{ label: "Muat ulang", onSelect: () => void reload() }}
      />
    );
  }

  if (log.items.length === 0) {
    return (
      <EmptyState
        kind="queue-clear"
        size="compact"
        title="Belum ada penghapusan"
        description={EMPTY_MESSAGE}
      />
    );
  }

  return (
    <section className="stack-md" aria-label="Penghapusan peserta">
      <ul className="stack-md">
        {log.items.map((item) => (
          <RemovalCard key={item.id} item={item} />
        ))}
      </ul>
    </section>
  );
}
