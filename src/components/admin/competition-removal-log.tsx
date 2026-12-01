"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, DetailList, EmptyState, Skeleton } from "@/components/ui";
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
  newCaptainName: string | null;
  reason: string;
  removedAt: string;
  undoneAt: string | null;
};

type LogState =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; items: ParticipantRemovalLogItem[]; hasMore: boolean; page: number };

type LogPage = { removals: ParticipantRemovalLogItem[]; hasMore: boolean; page: number };

const LOG_URL = "/api/platform-ops/participant-removals";
const LOAD_FALLBACK = "Gagal memuat log penghapusan peserta.";
const LOAD_NETWORK_MESSAGE = "Gagal memuat log karena gangguan koneksi.";
const EMPTY_MESSAGE = "Belum ada penghapusan peserta di kompetisi ini.";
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
    ...(item.newCaptainName === null ? [] : [{ label: "Kapten baru", value: item.newCaptainName }]),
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
        <h3>{item.participantName}</h3>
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

// The log of one competition's host removals, newest first, with the host, the reason and the undo
// time. It loads one page at a time and only reads.
export function CompetitionRemovalLog({ competitionId }: { competitionId: string }) {
  const { addToast } = useToast();
  const [log, setLog] = useState<LogState>({ status: "loading" });
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const fetchPage = useCallback(
    async (page: number): Promise<LogPage | null> => {
      try {
        const response = await fetch(
          `${LOG_URL}?competitionId=${encodeURIComponent(competitionId)}&page=${page}`,
        );
        if (!response.ok) {
          addToast({ type: "error", message: LOAD_FALLBACK });
          return null;
        }
        return (await response.json()) as LogPage;
      } catch {
        addToast({ type: "error", message: LOAD_NETWORK_MESSAGE });
        return null;
      }
    },
    [addToast, competitionId],
  );

  const stateOf = (loaded: LogPage | null): LogState =>
    loaded === null
      ? { status: "failed" }
      : {
          status: "ready",
          items: loaded.removals,
          hasMore: loaded.hasMore,
          page: loaded.page,
        };

  const reload = useCallback(async () => {
    setLog({ status: "loading" });
    setLog(stateOf(await fetchPage(1)));
  }, [fetchPage]);

  useEffect(() => {
    let active = true;
    void fetchPage(1).then((loaded) => {
      if (active) setLog(stateOf(loaded));
    });
    return () => {
      active = false;
    };
  }, [fetchPage]);

  const loadMore = async () => {
    if (log.status !== "ready" || isLoadingMore) return;
    setIsLoadingMore(true);
    const next = await fetchPage(log.page + 1);
    setIsLoadingMore(false);
    if (next === null) return;
    setLog({
      status: "ready",
      items: [...log.items, ...next.removals],
      hasMore: next.hasMore,
      page: next.page,
    });
  };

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
      {log.hasMore ? (
        <Button
          variant="outline"
          loading={isLoadingMore}
          keepFocusWhileLoading
          onClick={() => void loadMore()}
        >
          Muat lebih banyak
        </Button>
      ) : null}
    </section>
  );
}
