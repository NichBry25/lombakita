import type { ReactNode } from "react";
import { ReportCompetitionButton } from "@/components/competitions/report-competition-dialog";
import { RepostTakedownRequestButton } from "@/components/competitions/repost-takedown-request-dialog";
import { Button, ButtonLink, DetailList, Feedback, Icon } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { REPOST_SOURCE_PLATFORM_OPTIONS } from "@/components/reposts/repost-form-options";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { REPOST_PUBLIC_NOTICE } from "@/lib/reposts/repost-notice";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicRepostDetail } from "@/server/reposts/repost-public-read";
import { ImagesSection } from "./competition-images-section";
import { CategoriesPart, NOT_STATED_TEXT, formatCalendarDate } from "./repost-category-section";
import {
  ClaimLink,
  EventDatesValue,
  LombaCloseValue,
  OrganizerValue,
  REPOST_LABEL,
  RepostPageFrame,
} from "./repost-page-parts";
import { SaveButton } from "./save-button";

export type RepostDetailViewer = {
  userId: string;
  canSave: boolean;
  initialSaved: boolean;
  viewerHasReported: boolean;
  isHost: boolean;
};

export function ExternalLink({ href, children }: { href: string | null; children: string }) {
  if (!href) return <>{NOT_STATED_TEXT}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

const sourceLineOf = (repost: PublicRepostDetail): string => {
  const platformOption = REPOST_SOURCE_PLATFORM_OPTIONS.find(
    (option) => option.value === repost.sourcePlatform,
  );
  const platformLabel =
    repost.sourcePlatform === "other" ? repost.sourcePlatformOther : platformOption?.label;
  if (!platformLabel || !repost.sourceAccount || !repost.sourceTakenOn) return NOT_STATED_TEXT;
  return `Info dari ${platformLabel} ${repost.sourceAccount}, diambil ${formatCalendarDate(repost.sourceTakenOn)}`;
};

function ContactsValue({ contacts }: { contacts: PublicRepostDetail["contacts"] }) {
  if (contacts.length === 0) return <>{NOT_STATED_TEXT}</>;
  return (
    <ul className="stack-xs">
      {contacts.map((contact, index) => (
        <li key={index}>
          <strong>{contact.name}</strong>
          {contact.roleLabel ? ` · ${contact.roleLabel}` : null}
          {contact.phone ? ` · ${contact.phone}` : null}
        </li>
      ))}
    </ul>
  );
}

function LombaRows({
  competition,
  repost,
}: {
  competition: PublicCompetitionDetail;
  repost: PublicRepostDetail;
}) {
  const showsCity = competition.location === "offline" || competition.location === "hybrid";
  const rows: { label: string; value: ReactNode }[] = [
    {
      label: "Penyelenggara",
      value: (
        <OrganizerValue organizerLine={repost.organizerLine} organizer={competition.organizer} />
      ),
    },
    {
      label: "Situs penyelenggara",
      value: (
        <ExternalLink href={repost.organizerWebsiteUrl}>Buka situs penyelenggara</ExternalLink>
      ),
    },
    { label: "Sumber info", value: sourceLineOf(repost) },
    {
      label: "Tautan unggahan asli",
      value: <ExternalLink href={repost.originalPostUrl}>Buka unggahan asli</ExternalLink>,
    },
    {
      label: "Pendaftaran dibuka",
      value: competition.registrationStartAt ? (
        <LocalDate value={competition.registrationStartAt} format="longDate" />
      ) : (
        NOT_STATED_TEXT
      ),
    },
    {
      label: "Pelaksanaan",
      value: <EventDatesValue startAt={competition.eventStartAt} endAt={competition.eventEndAt} />,
    },
    {
      label: "Lokasi",
      value: getCompetitionLocationLabel(competition.location) || NOT_STATED_TEXT,
    },
  ];
  if (showsCity) rows.push({ label: "Kota", value: repost.locationCity || NOT_STATED_TEXT });
  rows.push(
    {
      label: "Buku panduan",
      value: <ExternalLink href={repost.guidebookUrl}>Buka buku panduan</ExternalLink>,
    },
    { label: "Deskripsi", value: competition.description || NOT_STATED_TEXT },
    { label: "Kontak", value: <ContactsValue contacts={repost.contacts} /> },
  );
  return <DetailList rows={rows} />;
}

function RegistrationAction({
  registrationUrl,
  isLombaClosed,
}: {
  registrationUrl: string | null;
  isLombaClosed: boolean;
}) {
  if (isLombaClosed || !registrationUrl) {
    return (
      <Button disabled size="lg" fullWidth>
        Pendaftaran ditutup
      </Button>
    );
  }
  return (
    <ButtonLink
      href={registrationUrl}
      target="_blank"
      rel="noopener noreferrer"
      variant="primary"
      size="lg"
      fullWidth
    >
      Daftar di situs penyelenggara
      <Icon name="arrow-right" size="md" />
    </ButtonLink>
  );
}

function ReportAction({
  competitionId,
  viewer,
}: {
  competitionId: string;
  viewer: RepostDetailViewer;
}) {
  if (viewer.isHost) return null;
  return (
    <ReportCompetitionButton
      competitionId={competitionId}
      expectedUserId={viewer.userId}
      initialReported={viewer.viewerHasReported}
    />
  );
}

// The request form lists contacts by name and role only. The numbers stay out of the client props.
const contactsOfRequestFormOf = (contacts: PublicRepostDetail["contacts"]) =>
  contacts.map(({ id, name, roleLabel }) => ({ id, name, roleLabel }));

/**
 * The body of the page of a published repost for a signed-in viewer: the Lomba, each cabang lomba,
 * the notice that Lombakita does not run it, and the one way to register, which leaves for the
 * organiser. It never shows the account that posted it.
 */
export function RepostDetail({
  competition,
  repost,
  viewer,
  now,
}: {
  competition: PublicCompetitionDetail;
  repost: PublicRepostDetail;
  viewer: RepostDetailViewer;
  now: Date;
}) {
  const closeAt = competition.registrationEndAt;
  const isLombaClosed = closeAt !== null && closeAt.getTime() < now.getTime();
  return (
    <RepostPageFrame
      title={competition.title}
      firstTopic={repost.categories[0]?.topics[0]}
      deadline={<LombaCloseValue closeAt={closeAt} categories={repost.categories} />}
      primaryActions={
        <>
          <RegistrationAction
            registrationUrl={repost.registrationUrl}
            isLombaClosed={isLombaClosed}
          />
          {viewer.canSave ? (
            <SaveButton
              competitionId={competition.id}
              initialSaved={viewer.initialSaved}
              expectedUserId={viewer.userId}
            />
          ) : null}
        </>
      }
      railNote={null}
      secondaryActions={
        <>
          <ReportAction competitionId={competition.id} viewer={viewer} />
          <RepostTakedownRequestButton
            competitionId={competition.id}
            contacts={contactsOfRequestFormOf(repost.contacts)}
          />
          <ClaimLink
            competitionId={competition.id}
            organizer={competition.organizer}
            claimedAt={repost.claimedAt}
          />
        </>
      }
    >
      <ImagesSection
        images={repost.images}
        title={competition.title}
        whenNoneShown={<p className="muted-copy">{`Gambar: ${NOT_STATED_TEXT}`}</p>}
      />
      <div className="cluster">
        <span className="status-badge">{REPOST_LABEL}</span>
      </div>
      <section className="stack-md">
        <LombaRows competition={competition} repost={repost} />
      </section>
      <CategoriesPart categories={repost.categories} isLombaClosed={isLombaClosed} now={now} />
      <section className="stack-md">
        <Feedback tone="info">
          <p>{REPOST_PUBLIC_NOTICE}</p>
        </Feedback>
      </section>
    </RepostPageFrame>
  );
}
