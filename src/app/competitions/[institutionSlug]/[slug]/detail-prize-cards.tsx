import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import type { PublicPrizeView } from "@/server/reposts/repost-public-read";

const cashOf = (prize: PublicPrizeView): number | null => {
  const amount = prize.cashAmount === null ? 0 : parseFloat(prize.cashAmount);
  return amount > 0 ? amount : null;
};

// The large line is the cash when the prize has some, and the prize's name when it has none. The
// small line carries the certificate, or the name of a cash prize without one, and the description.
const firstNoteOf = (
  prize: PublicPrizeView,
  cash: number | null,
  language: AppLanguage,
): string | null => {
  const { plusCertificate } = wordsIn(COMPETITION_PAGE_WORDS, language);
  if (cash !== null) return prize.isCertificate ? plusCertificate : prize.title;
  // "Sertifikat" is a stored prize title here, not a label, so it is the same in every language.
  return prize.isCertificate && prize.title !== "Sertifikat" ? plusCertificate : null;
};

const smallLineOf = (
  prize: PublicPrizeView,
  cash: number | null,
  language: AppLanguage,
): string | null => {
  const parts = [firstNoteOf(prize, cash, language), prize.description].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? parts.join(" · ") : null;
};

/** The prizes in the organiser's rank order, one card each. The first is the top prize. */
export function DetailPrizeCards({
  prizes,
  language,
}: {
  prizes: PublicPrizeView[];
  language: AppLanguage;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  return (
    <ul className="detail-prize-cards">
      {prizes.map((prize, index) => {
        const cash = cashOf(prize);
        const smallLine = smallLineOf(prize, cash, language);
        return (
          <li
            key={`${prize.title}-${index}`}
            className="detail-prize-card"
            data-main={index === 0 ? "true" : undefined}
          >
            <p className="detail-prize-rank">
              <span className="detail-prize-rank-number data-text" aria-hidden="true">
                {index + 1}
              </span>
              {prize.rankLabel}
            </p>
            <strong className="detail-prize-value">
              {cash !== null ? `Rp ${words.numberText(cash)}` : prize.title}
            </strong>
            {smallLine ? <p className="detail-prize-note">{smallLine}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
