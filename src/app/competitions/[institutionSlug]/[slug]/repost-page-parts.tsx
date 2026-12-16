import type { ReactNode } from "react";
import Link from "next/link";
import { Button, ButtonLink, Icon, IconButtonLink, LinkPendingSlot } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";
import { NOT_STATED_TEXT } from "./repost-category-section";

export const REPOST_LABEL = "Dikelola di luar Lombakita";

type RepostOrganizer = Pick<PublicCompetitionDetail["organizer"], "slug" | "isHouseWorkspace">;

type CabangClose = Pick<RepostCategoryView, "registrationEndAt" | "registrationEndHasTime">;

export function OrganizerValue({
  organizerLine,
  organizer,
}: {
  organizerLine: string;
  organizer: RepostOrganizer;
}) {
  if (organizer.isHouseWorkspace) return <>{organizerLine}</>;
  return (
    <Link href={`/institution/${organizer.slug}`} className="detail-organizer-link">
      {organizerLine}
      <LinkPendingSlot />
    </Link>
  );
}

export function EventDatesValue({ startAt, endAt }: { startAt: Date | null; endAt: Date | null }) {
  if (!startAt && !endAt) return <>{NOT_STATED_TEXT}</>;
  return (
    <>
      {startAt ? <LocalDate value={startAt} format="longDate" /> : NOT_STATED_TEXT}
      {endAt ? (
        <>
          {" "}
          – <LocalDate value={endAt} format="longDate" />
        </>
      ) : null}
    </>
  );
}

// The Lomba close equals the latest cabang close, so the cabang that holds it says whether the
// close carries a clock time.
const lombaCloseHasTime = (closeAt: Date, categories: readonly CabangClose[]): boolean => {
  const holder = categories.find(
    (category) => category.registrationEndAt?.getTime() === closeAt.getTime(),
  );
  return holder?.registrationEndHasTime === true;
};

export function LombaCloseValue({
  closeAt,
  categories,
}: {
  closeAt: Date | null;
  categories: readonly CabangClose[];
}) {
  if (closeAt === null) return <>{NOT_STATED_TEXT}</>;
  return (
    <LocalDate
      value={closeAt}
      format={lombaCloseHasTime(closeAt, categories) ? "longDateTime" : "longDate"}
    />
  );
}

/**
 * What stands where a repost's register button would be when there is no button: "Pendaftaran
 * ditutup" once the close has passed, else a line that the organiser gave no register link.
 */
export function RegistrationUnavailable({ isLombaClosed }: { isLombaClosed: boolean }) {
  if (isLombaClosed) {
    return (
      <Button disabled size="lg" fullWidth>
        Pendaftaran ditutup
      </Button>
    );
  }
  return (
    <p className="detail-rail-note">
      Tautan pendaftaran tidak tersedia. Cari cara mendaftar langsung dari penyelenggara.
    </p>
  );
}

// A repost a trusted workspace posted under its own name is already run by its organiser, so it has
// no claim to make. A claimed one stays claimable, because a second claim is stored as disputed.
export function ClaimLink({
  competitionId,
  organizer,
  claimedAt,
}: {
  competitionId: string;
  organizer: RepostOrganizer;
  claimedAt: Date | null;
}) {
  const isClaimable = organizer.isHouseWorkspace || claimedAt !== null;
  if (!isClaimable) return null;
  return (
    <ButtonLink
      href={`/klaim/${competitionId}`}
      variant="link"
      size="sm"
      leadingIcon={<Icon name="check-circle" size="sm" />}
    >
      Ini lomba saya
    </ButtonLink>
  );
}

/** The frame every page of a published repost shares: the title band, the body and the side rail. */
export function RepostPageFrame({
  title,
  firstTopic,
  children,
  deadline,
  primaryActions,
  railNote,
  secondaryActions,
}: {
  title: string;
  firstTopic: string | undefined;
  children: ReactNode;
  deadline: ReactNode;
  primaryActions: ReactNode;
  railNote: ReactNode;
  secondaryActions: ReactNode;
}) {
  return (
    <>
      <section className="brand-band competition-detail-hero" data-topic={firstTopic ?? "other"}>
        <div className="content-shell competition-detail-hero-inner">
          <IconButtonLink
            href="/competitions"
            icon="arrow-left"
            variant="plain"
            size="back"
            label="Kembali ke Lomba"
          />
          <div className="detail-hero-content stack-md">
            <h1>{title}</h1>
          </div>
        </div>
      </section>

      <div className="page-shell detail-layout">
        <article className="detail-main stack-lg">{children}</article>

        <aside className="glass-focus detail-cta-rail" aria-label="Ringkasan pendaftaran">
          <div className="detail-rail-summary">
            <div className="stack-xs">
              <p>Batas pendaftaran</p>
              <p className="detail-deadline data-text">{deadline}</p>
            </div>
          </div>
          <div className="detail-rail-divider" />
          <div className="detail-rail-actions">
            <div className="detail-primary-actions">{primaryActions}</div>
            {railNote}
            <div className="cluster">{secondaryActions}</div>
          </div>
        </aside>
      </div>
    </>
  );
}
