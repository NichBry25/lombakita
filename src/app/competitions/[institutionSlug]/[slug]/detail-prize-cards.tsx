import type { PublicPrizeView } from "@/server/reposts/repost-public-read";

const cashOf = (prize: PublicPrizeView): number | null => {
  const amount = prize.cashAmount === null ? 0 : parseFloat(prize.cashAmount);
  return amount > 0 ? amount : null;
};

// The large line is the cash when the prize has some, and the prize's name when it has none. The
// small line carries the certificate, or the name of a cash prize without one, and the description.
const firstNoteOf = (prize: PublicPrizeView, cash: number | null): string | null => {
  if (cash !== null) return prize.isCertificate ? "+ sertifikat" : prize.title;
  return prize.isCertificate && prize.title !== "Sertifikat" ? "+ sertifikat" : null;
};

const smallLineOf = (prize: PublicPrizeView, cash: number | null): string | null => {
  const parts = [firstNoteOf(prize, cash), prize.description].filter((part): part is string =>
    Boolean(part),
  );
  return parts.length > 0 ? parts.join(" · ") : null;
};

/** The prizes in the organiser's rank order, one card each. The first is the top prize. */
export function DetailPrizeCards({ prizes }: { prizes: PublicPrizeView[] }) {
  return (
    <ul className="detail-prize-cards">
      {prizes.map((prize, index) => {
        const cash = cashOf(prize);
        const smallLine = smallLineOf(prize, cash);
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
              {cash !== null ? `Rp ${cash.toLocaleString("id-ID")}` : prize.title}
            </strong>
            {smallLine ? <p className="detail-prize-note">{smallLine}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
