import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { ButtonLink } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import {
  getCompetitionCancellationReasonLabel,
  getCompetitionParticipationStateLabel,
  INSUFFICIENT_PARTICIPANTS_REASON,
} from "@/lib/competitions/competition-participation";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";
import type { CabangDashboardCard as CabangDashboardCardData } from "@/server/competitions/cabang-dashboard-service";

export type CabangDashboardCardView = Omit<CabangDashboardCardData, "registrationEndAt"> & {
  registrationEndAt: string | null;
};

function CountRow({ term, count }: { term: string; count: number }) {
  const words = useWords(ORGANIZER_COMPETITION_PAGE_WORDS).entries;
  return (
    <div>
      <dt>{term}</dt>
      <dd>{words.count(count)}</dd>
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
  const language = useLanguage();
  const words = useWords(ORGANIZER_COMPETITION_PAGE_WORDS).branchCard;

  return (
    <article className="page-card" aria-label={showsTitle ? card.title : words.onlyBranchName}>
      <div className="page-card-head">
        <h2>{showsTitle ? card.title : words.onlyBranchName}</h2>
        <p className="page-card-head-note">
          {getCompetitionParticipationStateLabel(card.participationState, language)}
        </p>
        <div className="page-card-head-action">
          <ButtonLink href={href} variant="outline" className="cabang-manage-link">
            {showsTitle ? words.manageBranchLink : words.manageLink}
          </ButtonLink>
        </div>
      </div>
      {isCancelled ? (
        <p className="form-help">
          {getCompetitionCancellationReasonLabel(
            INSUFFICIENT_PARTICIPANTS_REASON,
            undefined,
            language,
          )}
        </p>
      ) : null}
      <dl className="stat-columns">
        {showsTitle ? (
          <div>
            <dt>{words.closeTerm}</dt>
            <dd className="stat-columns-date">
              {card.registrationEndAt ? (
                <LocalDate value={card.registrationEndAt} format="shortDate" />
              ) : (
                "—"
              )}
            </dd>
          </div>
        ) : null}
        <CountRow term={words.entrantsTerm} count={card.entrantCount} />
        {card.isPaid && card.unpaidCount !== null ? (
          <CountRow term={words.unpaidTerm} count={card.unpaidCount} />
        ) : null}
        <CountRow term={words.missingDocumentsTerm} count={card.missingDocumentCount} />
        <CountRow term={words.publishedResultsTerm} count={card.resultPublishedCount} />
      </dl>
      {card.isPaid && card.unpaidCount !== null ? (
        <ButtonLink
          href={paymentsHref}
          variant="link"
          size="sm"
          aria-label={showsTitle ? words.paymentsName(card.title) : undefined}
        >
          {words.paymentsLink}
        </ButtonLink>
      ) : null}
    </article>
  );
}
