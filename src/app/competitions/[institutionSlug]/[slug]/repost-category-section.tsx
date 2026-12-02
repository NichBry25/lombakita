import type { ReactNode } from "react";
import { DetailList } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { formatAudienceLabels } from "@/lib/competitions/audiences";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import { formatWib } from "@/lib/dates/date-format";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { RepostCategoryView, RepostFeeWaveView } from "@/server/reposts/repost-public-read";
import { formatTeamSizeText } from "./team-size-utils";

export const NOT_STATED_TEXT = "Tidak disebut";

const PAYMENT_OUTSIDE_NOTE = "Pembayaran dilakukan di luar Lombakita.";

const FEE_BASIS_TEXT = { per_person: "per orang", per_team: "per tim" } as const;

// A calendar day such as a fee wave end or the day a source was read. It is shown as that day in
// WIB for every reader, where LocalDate would move it with the reader's time zone.
export const formatCalendarDate = (dateStamp: string): string =>
  formatWib(new Date(`${dateStamp}T12:00:00+07:00`), "longDate");

const moneyOrNotStated = (amount: number | null): string =>
  amount === null ? NOT_STATED_TEXT : formatRupiah(amount, "IDR");

function DateOrNotStated({ at, hasTime }: { at: Date | null; hasTime: boolean | null }) {
  if (at === null) return <>{NOT_STATED_TEXT}</>;
  return <LocalDate value={at} format={hasTime === true ? "longDateTime" : "longDate"} />;
}

function FeeWaveLine({ wave, basisText }: { wave: RepostFeeWaveView; basisText: string | null }) {
  const untilText = wave.endsOn === null ? "" : ` sampai ${formatCalendarDate(wave.endsOn)}`;
  const line = `${formatRupiah(wave.amount, "IDR")}${untilText}${basisText ? ` ${basisText}` : ""}`;
  return (
    <li className="cluster">
      <span className="data-text">{line}</span>
      {wave.isCurrent ? <span className="status-badge">Harga saat ini</span> : null}
    </li>
  );
}

function FeeValue({ category }: { category: RepostCategoryView }) {
  if (category.feeState === "free") return <>Gratis</>;
  if (category.feeState !== "stated") return <>{NOT_STATED_TEXT}</>;
  const basisText = category.feeBasis ? FEE_BASIS_TEXT[category.feeBasis] : null;
  return (
    <div className="stack-xs">
      <ul className="stack-xs">
        {category.feeWaves.map((wave, index) => (
          <FeeWaveLine key={index} wave={wave} basisText={basisText} />
        ))}
      </ul>
      <p className="detail-rail-note">{PAYMENT_OUTSIDE_NOTE}</p>
    </div>
  );
}

const hasPassed = (at: Date | null, now: Date): boolean =>
  at !== null && at.getTime() < now.getTime();

function buildCategoryRows(
  category: RepostCategoryView,
  closeBadge: ReactNode,
): { label: string; value: ReactNode }[] {
  const showsTeamSize = category.mode === "team" || category.mode === "both";
  const teamSizeText = formatTeamSizeText(category.minTeamSize, category.maxTeamSize);
  const topicText = category.topics.map((topic) => getCompetitionTopicLabel(topic)).join(", ");
  const rows: { label: string; value: ReactNode }[] = [
    {
      label: "Pendaftaran ditutup",
      value: (
        <>
          <DateOrNotStated
            at={category.registrationEndAt}
            hasTime={category.registrationEndHasTime}
          />
          {closeBadge}
        </>
      ),
    },
    {
      label: "Batas pengumpulan karya",
      value: (
        <DateOrNotStated
          at={category.submissionDeadlineAt}
          hasTime={category.submissionDeadlineHasTime}
        />
      ),
    },
    { label: "Peserta", value: formatAudienceLabels(category.audience) || NOT_STATED_TEXT },
    {
      label: "Jenis",
      value: category.mode ? getCompetitionModeLabel(category.mode) : NOT_STATED_TEXT,
    },
  ];
  if (showsTeamSize) {
    rows.push({ label: "Ukuran tim", value: teamSizeText || NOT_STATED_TEXT });
  }
  rows.push(
    { label: "Biaya", value: <FeeValue category={category} /> },
    { label: "Total hadiah", value: moneyOrNotStated(category.prizeTotalAmount) },
    { label: "Hadiah juara 1", value: moneyOrNotStated(category.prizeFirstAmount) },
    { label: "Topik", value: topicText || NOT_STATED_TEXT },
    { label: "Deskripsi", value: category.description || NOT_STATED_TEXT },
  );
  return rows;
}

/**
 * One cabang lomba of a repost. With a heading it is one block of several. Without one, its fields
 * stand alone because the repost has a single cabang.
 */
export function RepostCategorySection({
  category,
  heading,
  isLombaClosed,
  now,
}: {
  category: RepostCategoryView;
  heading: string | null;
  isLombaClosed: boolean;
  now: Date;
}) {
  const closedWhileLombaOpen = hasPassed(category.registrationEndAt, now) && !isLombaClosed;
  const closeBadge = closedWhileLombaOpen ? (
    <span className="status-badge">Pendaftaran ditutup</span>
  ) : null;
  return (
    <div className="stack-md">
      {heading ? <h3 className="section-title">{heading}</h3> : null}
      <DetailList rows={buildCategoryRows(category, closeBadge)} />
    </div>
  );
}
