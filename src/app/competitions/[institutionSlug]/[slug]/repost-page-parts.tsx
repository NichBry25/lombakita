import Link from "next/link";
import { Button, ButtonLink, Icon, LinkPendingSlot } from "@/components/ui";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { RepostCategoryView } from "@/server/reposts/repost-public-read";
import { NOT_STATED_TEXT } from "./repost-category-section";

export const REPOST_LABEL = "Repost";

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

export function ExternalLink({ href, children }: { href: string | null; children: string }) {
  if (!href) return <>{NOT_STATED_TEXT}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

// The Lomba close equals the latest cabang close, so the cabang that holds it says whether the
// close carries a clock time.
export const lombaCloseHasTime = (closeAt: Date, categories: readonly CabangClose[]): boolean => {
  const holder = categories.find(
    (category) => category.registrationEndAt?.getTime() === closeAt.getTime(),
  );
  return holder?.registrationEndHasTime === true;
};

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
