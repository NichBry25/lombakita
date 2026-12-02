import type { ReactNode } from "react";
import Link from "next/link";
import { ReportCompetitionButton } from "@/components/competitions/report-competition-dialog";
import { RepostTakedownRequestButton } from "@/components/competitions/repost-takedown-request-dialog";
import {
  Button,
  ButtonLink,
  DetailList,
  Feedback,
  Icon,
  IconButtonLink,
  LinkPendingSlot,
} from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { REPOST_SOURCE_PLATFORM_OPTIONS } from "@/components/reposts/repost-form-options";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { REPOST_PUBLIC_NOTICE } from "@/lib/reposts/repost-notice";
import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import type { PublicRepostDetail, RepostCategoryView } from "@/server/reposts/repost-public-read";
import {
  NOT_STATED_TEXT,
  RepostCategorySection,
  formatCalendarDate,
} from "./repost-category-section";
import { SaveButton } from "./save-button";

const REPOST_LABEL = "Dikelola di luar Lombakita";

export type RepostDetailViewer = {
  userId: string;
  isCandidate: boolean;
  initialSaved: boolean;
  viewerHasReported: boolean;
  isHost: boolean;
};

function ExternalLink({ href, children }: { href: string | null; children: string }) {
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

function OrganizerValue({
  repost,
  organizer,
}: {
  repost: PublicRepostDetail;
  organizer: PublicCompetitionDetail["organizer"];
}) {
  if (organizer.isHouseWorkspace) return <>{repost.organizerLine}</>;
  return (
    <Link href={`/institution/${organizer.slug}`} className="detail-organizer-link">
      {repost.organizerLine}
      <LinkPendingSlot />
    </Link>
  );
}

function EventDatesValue({ startAt, endAt }: { startAt: Date | null; endAt: Date | null }) {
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

function ImagesSection({ images, title }: { images: PublicRepostDetail["images"]; title: string }) {
  const shown = images.flatMap((image) =>
    image.previewUrl ? [{ id: image.id, url: image.previewUrl, number: image.position + 1 }] : [],
  );
  if (shown.length === 0) return <p className="muted-copy">{`Gambar: ${NOT_STATED_TEXT}`}</p>;
  const [first, ...rest] = shown;
  return (
    <section className="stack-md">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={first!.url} alt={`Poster ${title} ${first!.number}`} />
      {rest.length > 0 ? (
        <div className="competition-grid">
          {rest.map((image) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={image.id} src={image.url} alt={`Poster ${title} ${image.number}`} />
          ))}
        </div>
      ) : null}
    </section>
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
      value: <OrganizerValue repost={repost} organizer={competition.organizer} />,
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

function CategoriesPart({
  categories,
  isLombaClosed,
  now,
}: {
  categories: RepostCategoryView[];
  isLombaClosed: boolean;
  now: Date;
}) {
  const [only] = categories;
  if (categories.length === 1 && only) {
    return (
      <section className="stack-md">
        <h2 className="section-title">Detail lomba</h2>
        <RepostCategorySection
          category={only}
          heading={null}
          isLombaClosed={isLombaClosed}
          now={now}
        />
      </section>
    );
  }
  return (
    <section className="stack-md">
      <h2 className="section-title">Cabang lomba</h2>
      {categories.map((category, index) => (
        <RepostCategorySection
          key={index}
          category={category}
          heading={category.title}
          isLombaClosed={isLombaClosed}
          now={now}
        />
      ))}
    </section>
  );
}

// The Lomba close equals the latest cabang close, so the cabang that holds it says whether the
// close carries a clock time.
const lombaCloseHasTime = (
  closeAt: Date | null,
  categories: readonly RepostCategoryView[],
): boolean => {
  if (closeAt === null) return false;
  const holder = categories.find(
    (category) => category.registrationEndAt?.getTime() === closeAt.getTime(),
  );
  return holder?.registrationEndHasTime === true;
};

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
  signInPath,
}: {
  competitionId: string;
  viewer: RepostDetailViewer | null;
  signInPath: string;
}) {
  if (!viewer) {
    return (
      <ButtonLink
        href={signInPath}
        variant="link"
        size="sm"
        leadingIcon={<Icon name="alert-triangle" size="sm" />}
      >
        Laporkan
      </ButtonLink>
    );
  }
  if (viewer.isHost) return null;
  return (
    <ReportCompetitionButton
      competitionId={competitionId}
      expectedUserId={viewer.userId}
      initialReported={viewer.viewerHasReported}
    />
  );
}

// A repost a trusted workspace posted under its own name is already run by its organiser, so it has
// no claim to make. A claimed one stays claimable, because a second claim is stored as disputed.
const isClaimable = (competition: PublicCompetitionDetail, repost: PublicRepostDetail): boolean =>
  competition.organizer.isHouseWorkspace || repost.claimedAt !== null;

// The request form lists contacts by name and role only. The numbers stay out of the client props.
const contactsOfRequestFormOf = (contacts: PublicRepostDetail["contacts"]) =>
  contacts.map(({ id, name, roleLabel }) => ({ id, name, roleLabel }));

/**
 * The body of the page of a published repost: the Lomba, each cabang lomba, the notice that
 * Lombakita does not run it, and the one way to register, which leaves for the organiser. It never
 * shows the account that posted it.
 */
export function RepostDetail({
  competition,
  repost,
  viewer,
  signInPath,
  now,
}: {
  competition: PublicCompetitionDetail;
  repost: PublicRepostDetail;
  viewer: RepostDetailViewer | null;
  signInPath: string;
  now: Date;
}) {
  const closeAt = competition.registrationEndAt;
  const isLombaClosed = closeAt !== null && closeAt.getTime() < now.getTime();
  const firstTopic = repost.categories[0]?.topics[0];
  return (
    <>
      <section className="brand-band competition-detail-hero" data-topic={firstTopic ?? "other"}>
        <div className="content-shell competition-detail-hero-inner">
          <IconButtonLink
            href="/competitions"
            icon="arrow-left"
            variant="plain"
            size="back"
            label="Kembali ke Kompetisi"
          />
          <div className="detail-hero-content stack-md">
            <h1>{competition.title}</h1>
          </div>
        </div>
      </section>

      <div className="page-shell detail-layout">
        <article className="detail-main stack-lg">
          <ImagesSection images={repost.images} title={competition.title} />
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
        </article>

        <aside className="glass-focus detail-cta-rail" aria-label="Ringkasan pendaftaran">
          <div className="detail-rail-summary">
            <div className="stack-xs">
              <p>Batas pendaftaran</p>
              <p className="detail-deadline data-text">
                {closeAt ? (
                  <LocalDate
                    value={closeAt}
                    format={
                      lombaCloseHasTime(closeAt, repost.categories) ? "longDateTime" : "longDate"
                    }
                  />
                ) : (
                  NOT_STATED_TEXT
                )}
              </p>
            </div>
          </div>
          <div className="detail-rail-divider" />
          <div className="detail-rail-actions">
            <div className="detail-primary-actions">
              <RegistrationAction
                registrationUrl={repost.registrationUrl}
                isLombaClosed={isLombaClosed}
              />
              {viewer?.isCandidate ? (
                <SaveButton
                  competitionId={competition.id}
                  initialSaved={viewer.initialSaved}
                  expectedUserId={viewer.userId}
                />
              ) : null}
            </div>
            {!viewer ? (
              <p className="detail-rail-note">
                <Link href={signInPath}>Masuk</Link> untuk menyimpan kompetisi ini.
              </p>
            ) : null}
            <div className="cluster">
              <ReportAction
                competitionId={competition.id}
                viewer={viewer}
                signInPath={signInPath}
              />
              <RepostTakedownRequestButton
                competitionId={competition.id}
                contacts={contactsOfRequestFormOf(repost.contacts)}
              />
              {isClaimable(competition, repost) ? (
                <ButtonLink
                  href={`/klaim/${competition.id}`}
                  variant="link"
                  size="sm"
                  leadingIcon={<Icon name="check-circle" size="sm" />}
                >
                  Ini lomba saya
                </ButtonLink>
              ) : null}
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
