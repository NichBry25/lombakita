import type { PublicPrizeView } from "@/server/reposts/repost-public-read";

export function PrizeList({ prizes }: { prizes: PublicPrizeView[] }) {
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
                Rp {parseFloat(prize.cashAmount).toLocaleString("id-ID")}
              </span>
            ) : null}
            {prize.isCertificate ? <span className="status-badge">Sertifikat</span> : null}
          </div>
          {prize.description ? <p className="muted-copy">{prize.description}</p> : null}
        </li>
      ))}
    </ul>
  );
}
