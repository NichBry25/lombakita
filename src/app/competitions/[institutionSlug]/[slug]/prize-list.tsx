import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import type { PublicPrizeView } from "@/server/reposts/repost-public-read";

export function PrizeList({
  prizes,
  language,
}: {
  prizes: PublicPrizeView[];
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <ul className="detail-prize-list stack-sm">
      {prizes.map((prize, index) => (
        <li
          key={`${prize.title}-${index}`}
          className="detail-prize-item stack-xs"
          data-main={index === 0 ? "true" : undefined}
        >
          {prize.rankLabel ? <p>{prize.rankLabel}</p> : null}
          <div className="cluster">
            <strong>{prize.title}</strong>
            {prize.cashAmount && parseFloat(prize.cashAmount) > 0 ? (
              <span className="status-badge">
                Rp {words.numberText(parseFloat(prize.cashAmount))}
              </span>
            ) : null}
            {prize.isCertificate ? <span className="status-badge">{words.certificate}</span> : null}
          </div>
          {prize.description ? <p className="muted-copy">{prize.description}</p> : null}
        </li>
      ))}
    </ul>
  );
}
