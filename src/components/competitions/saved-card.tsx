import Link from "next/link";
import {
  daysFromToday,
  countdownLabelOf,
  isNearDeadline,
} from "@/app/candidate-dashboard/dashboard-dates";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import { Card } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseLabel,
} from "@/lib/competitions/competition-phase";
import type { SavedCompetitionItem } from "@/server/saved-competitions/saved-competition-service";

function CloseLine({ closesAt, now }: { closesAt: Date | null; now: Date }) {
  if (closesAt === null) {
    return <span className="record-meta">Tanpa tenggat aktif</span>;
  }
  if (closesAt <= now) {
    return (
      <span className="record-meta">
        Tutup <LocalDate value={closesAt} format="shortDate" />{" "}
        <span
          className="status-badge"
          data-status={getCompetitionPhaseBadgeStatus("registration_closed")}
        >
          {getCompetitionPhaseLabel("registration_closed")}
        </span>
      </span>
    );
  }
  const days = daysFromToday(closesAt, now);
  return (
    <span className="record-meta">
      Tutup <LocalDate value={closesAt} format="shortDate" />
      {" · "}
      <strong className="saved-card-countdown" data-near={isNearDeadline(days) || undefined}>
        {countdownLabelOf(days)}
      </strong>
    </span>
  );
}

/** A saved competition: logo, title, organizer and when registration closes. The whole card is one link. */
export function SavedCard({
  item,
  logoUrl,
  now,
}: {
  item: SavedCompetitionItem;
  logoUrl: string | null;
  now: Date;
}) {
  const body = (
    <>
      <InstitutionLogoTile logoUrl={logoUrl} />
      <span className="saved-card-text">
        <span className="saved-card-title">{item.title}</span>
        <span className="record-meta">{item.institutionName}</span>
        {item.savedStatus === "available" ? (
          <CloseLine closesAt={item.registrationEndAt} now={now} />
        ) : (
          <span className="status-badge" data-status="closed">
            Tidak tersedia
          </span>
        )}
      </span>
    </>
  );
  if (item.savedStatus !== "available") {
    return (
      <Card as="li" className="saved-card">
        {body}
      </Card>
    );
  }
  return (
    <li>
      <Link
        className="ui-card saved-card saved-card-link"
        href={`/competitions/${item.institutionSlug}/${item.slug}`}
      >
        {body}
      </Link>
    </li>
  );
}
