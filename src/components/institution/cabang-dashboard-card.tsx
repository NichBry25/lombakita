import { ButtonLink } from "@/components/ui";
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
const PAYMENTS_LINK_LABEL = "Verifikasi pembayaran";

const formatCount = (count: number): string => count.toLocaleString("id-ID");

function CountRow({ term, count }: { term: string; count: number }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{formatCount(count)}</dd>
    </div>
  );
}

/**
 * One cabang's figures on the organizer's manage page. The only cabang is the Peserta card, whose
 * close is already on the Linimasa above it; with several cabang each card names its cabang and
 * carries that cabang's own close, which can differ from the others'.
 */
export function CabangDashboardCard({
  card,
  href,
  paymentsHref,
  showsTitle,
}: {
  card: CabangDashboardCardView;
  href: string;
  paymentsHref: string;
  showsTitle: boolean;
}) {
  const isCancelled = card.participationState === "cancelled";

  return (
    <article className="page-card" aria-label={showsTitle ? card.title : ONLY_CABANG_LABEL}>
      <div className="page-card-head">
        <h2>{showsTitle ? card.title : ONLY_CABANG_LABEL}</h2>
        <p className="page-card-head-note">
          {getCompetitionParticipationStateLabel(card.participationState)}
        </p>
        <div className="page-card-head-action">
          <ButtonLink href={href} variant="outline">
            {showsTitle ? "Kelola cabang" : "Kelola"}
          </ButtonLink>
        </div>
      </div>
      {isCancelled ? (
        <p className="form-help">
          {getCompetitionCancellationReasonLabel(INSUFFICIENT_PARTICIPANTS_REASON)}
        </p>
      ) : null}
      <dl className="stat-columns">
        {showsTitle ? (
          <div>
            <dt>Pendaftaran ditutup</dt>
            <dd className="stat-columns-date">
              {card.registrationEndAt ? (
                <LocalDate value={card.registrationEndAt} format="shortDate" />
              ) : (
                "—"
              )}
            </dd>
          </div>
        ) : null}
        <CountRow term="Pendaftar" count={card.entrantCount} />
        {card.isPaid && card.unpaidCount !== null ? (
          <div>
            <dt>Belum bayar</dt>
            <dd>
              <span>{formatCount(card.unpaidCount)}</span>
              <ButtonLink
                href={paymentsHref}
                variant="link"
                size="sm"
                aria-label={showsTitle ? `${PAYMENTS_LINK_LABEL} ${card.title}` : undefined}
              >
                {PAYMENTS_LINK_LABEL}
              </ButtonLink>
            </dd>
          </div>
        ) : null}
        <CountRow term="Dokumen kurang" count={card.missingDocumentCount} />
        <CountRow term="Hasil terbit" count={card.resultPublishedCount} />
      </dl>
    </article>
  );
}
