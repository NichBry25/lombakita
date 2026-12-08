import Link from "next/link";
import { SecondRoleBanner } from "@/components/auth/second-role-banner";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import {
  ButtonLink,
  Card,
  EmptyState,
  IconButtonLink,
  PageHeader,
  PageSection,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { requireRolePage } from "@/server/auth/page-guard";
import { getCandidateProfile } from "@/server/candidate/candidate-profile-service";
import { getUnverifiedRoles } from "@/server/auth/role-verification";
import {
  listCandidateIndividualRegistrations,
  listCandidateTeamRegistrations,
  type IndividualRegistrationSummary,
  type TeamRegistrationSummary,
} from "@/server/candidate-registrations/candidate-registration-service";
import {
  deriveUpcomingDeadlines,
  type UpcomingDeadline,
} from "@/server/candidate-registrations/deadline-utils";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";
import {
  listSavedCompetitions,
  type SavedCompetitionItem,
} from "@/server/saved-competitions/saved-competition-service";
import { isSubmissionWindowOpen } from "@/server/submissions/submission-core";
import {
  countdownLabelOf,
  daysFromToday,
  isNearDeadline,
  relativeDayPhraseOf,
} from "./dashboard-dates";
import { DeadlineTimeline, type TimelineDeadline } from "./deadline-timeline";
import { RegistrationTable, type DashboardRegistrationRow } from "./registration-table";

// The summary sentence counts the deadlines of the next two weeks.
const SUMMARY_WINDOW_DAYS = 14;
// The dashboard shows this many saved competitions, the ones whose registration closes soonest.
const SAVED_CARD_COUNT = 4;
// Saved competitions read to find the soonest; the full list is one link away.
const SAVED_READ_LIMIT = 50;

const getNextUpcomingDate = (reg: IndividualRegistrationSummary, now: Date): Date | null => {
  if (reg.registrationEndAt && reg.registrationEndAt > now) return reg.registrationEndAt;
  if (reg.eventStartAt && reg.eventStartAt > now) return reg.eventStartAt;
  return null;
};

// A cancelled registration blocks every submission operation on the server, so it is never open.
const isSubmissionOpenFor = (reg: IndividualRegistrationSummary): boolean =>
  reg.registrationStatus !== "cancelled" && isSubmissionWindowOpen(reg);

const registrationHrefOf = (reg: IndividualRegistrationSummary): string => {
  const registrationPath = `/competitions/${reg.institutionSlug}/${reg.competitionSlug}/registration/`;
  return reg.cabangTitle !== null
    ? `${registrationPath}?cabang=${reg.categoryId}`
    : registrationPath;
};

// Each institution's logo key becomes one signed address, shared by every row that shows it.
const resolveLogoUrls = async (keys: (string | null)[]): Promise<Map<string, string | null>> => {
  const uniqueKeys = [...new Set(keys.filter((key): key is string => key !== null))];
  const urls = await Promise.all(uniqueKeys.map((key) => resolveInstitutionMediaUrl(key)));
  return new Map(uniqueKeys.map((key, index) => [key, urls[index] ?? null]));
};

const logoUrlOf = (logoUrls: Map<string, string | null>, key: string | null): string | null =>
  key === null ? null : (logoUrls.get(key) ?? null);

const individualRowOf = (
  reg: IndividualRegistrationSummary,
  now: Date,
  logoUrls: Map<string, string | null>,
): DashboardRegistrationRow => ({
  id: reg.id,
  kind: "individual",
  competitionTitle: reg.competitionTitle,
  subtitle: reg.cabangTitle,
  teamRole: null,
  cancelled: reg.registrationStatus === "cancelled",
  nextDate: getNextUpcomingDate(reg, now)?.toISOString() ?? null,
  registrationHref: registrationHrefOf(reg),
  detailHref: `/candidate-dashboard/registrations/${reg.id}`,
  submissionOpen: isSubmissionOpenFor(reg),
  logoUrl: logoUrlOf(logoUrls, reg.institutionLogoR2Key),
});

const teamRowOf = (
  reg: TeamRegistrationSummary,
  now: Date,
  logoUrls: Map<string, string | null>,
): DashboardRegistrationRow => ({
  ...individualRowOf(reg, now, logoUrls),
  kind: "team",
  subtitle: reg.cabangTitle !== null ? `${reg.cabangTitle} · ${reg.teamName}` : reg.teamName,
  teamRole: reg.isCaptain ? "Kapten" : "Anggota",
});

const deadlineTitleOf = (deadline: UpcomingDeadline): string =>
  deadline.cabangTitle !== null
    ? `${deadline.competitionTitle} · ${deadline.cabangTitle}`
    : deadline.competitionTitle;

function DeadlineSummary({ deadlines, now }: { deadlines: UpcomingDeadline[]; now: Date }) {
  const soon = deadlines.filter(
    (deadline) => daysFromToday(deadline.date, now) <= SUMMARY_WINDOW_DAYS,
  );
  const nearest = soon[0];
  if (!nearest) {
    return <p className="dashboard-summary">Tidak ada tenggat dalam dua minggu ke depan.</p>;
  }
  const what =
    nearest.label === "registration_closes"
      ? `pendaftaran ${deadlineTitleOf(nearest)} tutup`
      : `acara ${deadlineTitleOf(nearest)} dimulai`;
  const phrase = relativeDayPhraseOf(nearest.date, now);
  return (
    <p className="dashboard-summary">
      Ada <strong>{`${soon.length} tenggat`}</strong> dalam dua minggu ke depan. Yang paling dekat:{" "}
      {what}{" "}
      {phrase ? (
        <>
          <mark className="dashboard-summary-when">{phrase}</mark> (
          <LocalDate value={nearest.date} format="dayMonthShort" />)
        </>
      ) : (
        <LocalDate value={nearest.date} format="dayMonthShort" />
      )}
      .
    </p>
  );
}

const hasActiveDeadline = (item: SavedCompetitionItem, now: Date): boolean =>
  item.registrationEndAt !== null && item.registrationEndAt > now;

// Soonest registration close first; a saved competition with no active deadline goes last.
const savedBySoonestClose =
  (now: Date) =>
  (first: SavedCompetitionItem, second: SavedCompetitionItem): number => {
    const firstActive = hasActiveDeadline(first, now);
    const secondActive = hasActiveDeadline(second, now);
    if (!firstActive && !secondActive) return 0;
    if (!firstActive) return 1;
    if (!secondActive) return -1;
    return (
      (first.registrationEndAt as Date).getTime() - (second.registrationEndAt as Date).getTime()
    );
  };

function SavedCloseLine({ item, now }: { item: SavedCompetitionItem; now: Date }) {
  if (!hasActiveDeadline(item, now)) {
    return <span className="record-meta">Tanpa tenggat aktif</span>;
  }
  const closesAt = item.registrationEndAt as Date;
  const days = daysFromToday(closesAt, now);
  return (
    <span className="record-meta">
      Tutup <LocalDate value={closesAt} format="dayMonthShort" />
      {" · "}
      <strong className="saved-card-countdown" data-near={isNearDeadline(days) || undefined}>
        {countdownLabelOf(days)}
      </strong>
    </span>
  );
}

function SavedCard({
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
          <SavedCloseLine item={item} now={now} />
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

const firstNameOf = (name: string | null | undefined): string | null => {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
};

export default async function CandidateDashboardPage() {
  const session = await requireRolePage("candidate", {
    callbackPath: "/candidate-dashboard",
    missingRoleRedirect: "/auth/verify-role?as=candidate",
  });
  const now = new Date();

  // Onboarding state, not authorization: drives whether the second-role banner is offered.
  const unverified = await getUnverifiedRoles(session.user.id);
  const showRecruiterBanner = unverified.includes("recruiter");

  const [individualRegs, teamRegs, savedResult, profile] = await Promise.all([
    listCandidateIndividualRegistrations(session.user.id),
    listCandidateTeamRegistrations(session.user.id),
    listSavedCompetitions(session.user.id, { limit: SAVED_READ_LIMIT }),
    getCandidateProfile(session.user.id),
  ]);

  const upcomingDeadlines = deriveUpcomingDeadlines(
    [...individualRegs, ...teamRegs],
    now,
    Number.POSITIVE_INFINITY,
  );
  const savedCards = [...savedResult.data]
    .sort(savedBySoonestClose(now))
    .slice(0, SAVED_CARD_COUNT);

  const logoUrls = await resolveLogoUrls([
    ...individualRegs.map((reg) => reg.institutionLogoR2Key),
    ...teamRegs.map((reg) => reg.institutionLogoR2Key),
    ...savedCards.map((item) => item.institutionLogoR2Key),
  ]);

  const registrationRows = [
    ...individualRegs.map((reg) => individualRowOf(reg, now, logoUrls)),
    ...teamRegs.map((reg) => teamRowOf(reg, now, logoUrls)),
  ];
  const timelineDeadlines: TimelineDeadline[] = upcomingDeadlines.map((deadline) => ({
    kind: deadline.label,
    date: deadline.date.toISOString(),
    title: deadlineTitleOf(deadline),
  }));
  const firstName = firstNameOf(profile?.fullName ?? session.user.name);

  // The link to the competitions list appears once, under the first section that is empty.
  const emptySectionsFromTop = [
    upcomingDeadlines.length === 0 ? "deadlines" : null,
    registrationRows.length === 0 ? "registrations" : null,
    savedResult.data.length === 0 ? "saved" : null,
  ].filter((section) => section !== null);
  const sectionWithExploreLink = emptySectionsFromTop[0];
  const exploreAction = { label: "Jelajahi kompetisi", href: "/competitions" };

  return (
    <main className="page-shell app-page candidate-dashboard">
      <PageHeader
        title={firstName ? `Halo, ${firstName}.` : "Halo."}
        className="dashboard-greeting"
        action={{
          kind: "icon",
          control: (
            <IconButtonLink
              href="/candidate-dashboard/profile"
              icon="settings"
              variant="outline"
              label="Pengaturan"
            />
          ),
        }}
      />
      <DeadlineSummary deadlines={upcomingDeadlines} now={now} />

      {showRecruiterBanner ? (
        <SecondRoleBanner unverifiedRole="recruiter" userId={session.user.id} />
      ) : null}

      {upcomingDeadlines.length === 0 ? (
        <PageSection title="Tenggat mendatang">
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Tidak ada tenggat mendatang"
            description="Daftar kompetisi untuk melihat tenggatnya di sini."
            action={sectionWithExploreLink === "deadlines" ? exploreAction : undefined}
          />
        </PageSection>
      ) : (
        <DeadlineTimeline deadlines={timelineDeadlines} nowIso={now.toISOString()} />
      )}

      <RegistrationTable
        rows={registrationRows}
        nowIso={now.toISOString()}
        showsExploreLink={sectionWithExploreLink === "registrations"}
      />

      <PageSection
        title="Tersimpan"
        action={
          savedResult.data.length > 0 ? (
            <ButtonLink href="/saved" variant="link" size="sm">
              Lihat semua
            </ButtonLink>
          ) : null
        }
      >
        {savedResult.data.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Belum ada kompetisi yang disimpan"
            description="Simpan peluang dari halaman detail untuk membacanya kembali di sini."
            action={sectionWithExploreLink === "saved" ? exploreAction : undefined}
          />
        ) : (
          <>
            <p className="record-meta">{`${savedResult.meta.total} kompetisi`}</p>
            <ul className="saved-card-grid">
              {savedCards.map((item) => (
                <SavedCard
                  key={item.competitionId}
                  item={item}
                  logoUrl={logoUrlOf(logoUrls, item.institutionLogoR2Key)}
                  now={now}
                />
              ))}
            </ul>
          </>
        )}
      </PageSection>
    </main>
  );
}
