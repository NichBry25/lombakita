import { ButtonLink, Card } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { getCompetitionParticipationStateLabel } from "@/lib/competitions/competition-participation";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";
import { NOT_STATED_TEXT } from "../repost-category-section";

const CLOSED_BADGE_TEXT = "Pendaftaran ditutup";

const closedBadgeTextOf = (cabang: RepostCategoryView, now: Date): string | null => {
  if (cabang.cancelledAt !== null) return getCompetitionParticipationStateLabel("cancelled");
  const close = cabang.registrationEndAt;
  if (close !== null && close.getTime() < now.getTime()) return CLOSED_BADGE_TEXT;
  return null;
};

function CabangChoiceCard({
  cabang,
  registrationPath,
  now,
}: {
  cabang: RepostCategoryView;
  registrationPath: string;
  now: Date;
}) {
  const modeText = cabang.mode ? getCompetitionModeLabel(cabang.mode) : NOT_STATED_TEXT;
  const badgeText = closedBadgeTextOf(cabang, now);
  return (
    <Card as="li" className="content-section stack-md">
      <div className="ui-link-card-main">
        <span className="record-row-title">{cabang.title}</span>
        <span className="record-meta">
          {`${modeText} · Pendaftaran ditutup `}
          {cabang.registrationEndAt ? (
            <LocalDate value={cabang.registrationEndAt} format="longDateTime" />
          ) : (
            NOT_STATED_TEXT
          )}
        </span>
      </div>
      <div className="cluster">
        {badgeText ? (
          <span className="status-badge" data-status="closed">
            {badgeText}
          </span>
        ) : null}
        <ButtonLink
          href={`${registrationPath}?cabang=${encodeURIComponent(cabang.id)}`}
          variant="outline"
          size="sm"
          aria-label={`Pilih cabang ${cabang.title}`}
        >
          Pilih cabang
        </ButtonLink>
      </div>
    </Card>
  );
}

// Each cabang is entered on its own page of the same address, so a candidate can come back and
// enter another.
export function CabangChoiceList({
  cabang,
  registrationPath,
  now,
}: {
  cabang: RepostCategoryView[];
  registrationPath: string;
  now: Date;
}) {
  return (
    <ul className="record-list">
      {cabang.map((entry) => (
        <CabangChoiceCard
          key={entry.id}
          cabang={entry}
          registrationPath={registrationPath}
          now={now}
        />
      ))}
    </ul>
  );
}
