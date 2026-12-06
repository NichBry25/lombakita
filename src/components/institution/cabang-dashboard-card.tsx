import { ButtonLink, Panel } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import {
  getCompetitionCancellationReasonLabel,
  getCompetitionParticipationStateLabel,
  INSUFFICIENT_PARTICIPANTS_REASON,
} from "@/lib/competitions/competition-participation";
import type { CabangDashboardCard as CabangDashboardCardData } from "@/server/competitions/cabang-dashboard-service";

export type CabangDashboardCardView = Omit<CabangDashboardCardData, "registrationEndAt"> & {
  registrationEndAt: string | null;
};

const ONLY_CABANG_LABEL = "Peserta";

const formatCount = (count: number): string => count.toLocaleString("id-ID");

function CountRow({ term, count }: { term: string; count: number }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd className="data-text">{formatCount(count)}</dd>
    </div>
  );
}

export function CabangDashboardCard({
  card,
  href,
  showsTitle,
}: {
  card: CabangDashboardCardView;
  href: string;
  showsTitle: boolean;
}) {
  const isCancelled = card.participationState === "cancelled";

  return (
    <Panel
      as="article"
      className="stack-sm"
      aria-label={showsTitle ? card.title : ONLY_CABANG_LABEL}
    >
      {showsTitle ? <h3>{card.title}</h3> : null}
      <p className="data-text">{getCompetitionParticipationStateLabel(card.participationState)}</p>
      {isCancelled ? (
        <p className="form-help">
          {getCompetitionCancellationReasonLabel(INSUFFICIENT_PARTICIPANTS_REASON)}
        </p>
      ) : null}
      <dl className="management-detail-grid">
        <div>
          <dt>Pendaftaran ditutup</dt>
          <dd className="data-text">
            {card.registrationEndAt ? (
              <LocalDate value={card.registrationEndAt} format="longDateTime" />
            ) : (
              "—"
            )}
          </dd>
        </div>
        <CountRow term="Pendaftar" count={card.entrantCount} />
        {card.isPaid && card.unpaidCount !== null ? (
          <CountRow term="Belum bayar" count={card.unpaidCount} />
        ) : null}
        <CountRow term="Dokumen kurang" count={card.missingDocumentCount} />
        <CountRow term="Hasil terbit" count={card.resultPublishedCount} />
      </dl>
      <div className="record-actions">
        <ButtonLink href={href} variant="outline" size="sm">
          {showsTitle ? "Kelola cabang" : "Kelola peserta"}
        </ButtonLink>
      </div>
    </Panel>
  );
}
