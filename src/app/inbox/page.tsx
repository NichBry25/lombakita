import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import {
  countUnreadInboxItems,
  listUserInbox,
  type InboxItem,
} from "@/server/notifications/inbox-service";
import { MarkAllReadButton } from "./mark-all-read-button";
import { MarkReadButton } from "./mark-read-button";
import { DeleteNotificationButton } from "./delete-notification-button";
import { InboxInviteActions } from "./invite-actions";
import { EmptyState, InfoHint, PageHeader } from "@/components/ui";
import { getInstitutionRoleLabel } from "@/lib/access/role-labels";
import { LocalDate } from "@/components/ui/local-date";
import { buildCaptainOfferInboxBody } from "@/server/teams/team-captain-offer-core";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { HEADER_WORDS } from "@/lib/language/words/header-words";
import { INBOX_WORDS } from "@/lib/language/words/inbox-words";
import { readRequestLanguage } from "@/server/language/request-language";

type InviteItem = Exclude<InboxItem, { kind: "notification" }>;
type NotificationItem = Extract<InboxItem, { kind: "notification" }>;

const isInvite = (item: InboxItem): item is InviteItem => item.kind !== "notification";
const isNotification = (item: InboxItem): item is NotificationItem => item.kind === "notification";

export default async function InboxPage() {
  const session = await getCurrentSession();
  if (!session?.user?.id) {
    redirect("/auth/login?callbackUrl=/inbox");
  }

  const language = await readRequestLanguage();
  const words = wordsIn(INBOX_WORDS, language).page;
  const db = getDb();
  const [items, unreadCount] = await Promise.all([
    listUserInbox(session.user.id, db),
    countUnreadInboxItems(session.user.id, db),
  ]);
  const invites = items.filter(isInvite);
  const notifications = items.filter(isNotification);

  return (
    <main className="page-shell app-page inbox-page">
      <PageHeader
        title={wordsIn(HEADER_WORDS, language).inboxName}
        titleMark={
          unreadCount > 0 ? (
            <span className="status-badge data-text" data-status="closing">
              {words.unreadCount(unreadCount)}
            </span>
          ) : null
        }
      />

      {items.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      ) : null}

      {invites.length > 0 ? (
        <section
          className="brand-band palm-block inbox-invite-block"
          aria-labelledby="inbox-invites-heading"
        >
          <h2 id="inbox-invites-heading">{words.invitationsHeading}</h2>
          <ul className="inbox-rows">
            {invites.map((item) => (
              <InviteRow
                key={`${item.kind}:${item.id}`}
                item={item}
                userId={session.user.id}
                language={language}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {notifications.length > 0 ? (
        <section
          className="page-card inbox-notification-card"
          aria-labelledby="inbox-notes-heading"
        >
          <div className="page-card-head">
            <h2 id="inbox-notes-heading">{words.notificationsHeading}</h2>
            {notifications.some((item) => item.readAt === null) ? (
              <span className="page-card-head-action">
                <MarkAllReadButton expectedUserId={session.user.id} />
              </span>
            ) : null}
          </div>
          <ul className="inbox-rows">
            {notifications.map((item) => (
              <NotificationRow
                key={item.id}
                item={item}
                userId={session.user.id}
                language={language}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}

// "27 Sep" large, with "2026, 19.03" under it, and an optional caption above.
function InboxDate({
  value,
  caption,
  captionHint,
  isUnread = false,
}: {
  value: Date | string;
  caption?: string;
  captionHint?: string;
  isUnread?: boolean;
}) {
  return (
    <div className="inbox-row-date">
      {caption ? (
        <span className="inbox-row-date-caption">
          {caption}
          {captionHint ? <InfoHint text={captionHint} align="start" /> : null}
        </span>
      ) : null}
      <span className="inbox-row-day">
        {isUnread ? <span className="inbox-row-unread-dot" aria-hidden="true" /> : null}
        <LocalDate value={value} format="dayMonthShortNumeric" />
      </span>
      <span className="inbox-row-year">
        <LocalDate value={value} format="yearOnly" />,{" "}
        <LocalDate value={value} format="clockTime" />
      </span>
    </div>
  );
}

function NotificationRow({
  item,
  userId,
  language,
}: {
  item: NotificationItem;
  userId: string;
  language: AppLanguage;
}) {
  const words = wordsIn(INBOX_WORDS, language).page;
  const isUnread = item.readAt === null;
  const text = (
    <>
      <h3>
        {item.title}
        {isUnread ? <span className="sr-only">{words.unreadName}</span> : null}
      </h3>
      <p>{item.body}</p>
    </>
  );
  return (
    <li className="inbox-row" data-unread={isUnread ? "true" : undefined}>
      <InboxDate value={item.createdAt} isUnread={isUnread} />
      <div className="inbox-row-text">
        {item.linkHref !== null ? <Link href={item.linkHref}>{text}</Link> : text}
      </div>
      <div className="inbox-actions">
        {isUnread ? (
          <>
            <span className="inbox-mark-read-text">
              <MarkReadButton notificationId={item.id} expectedUserId={userId} shape="text" />
            </span>
            <span className="inbox-mark-read-icon">
              <MarkReadButton notificationId={item.id} expectedUserId={userId} shape="icon" />
            </span>
          </>
        ) : null}
        <DeleteNotificationButton notificationId={item.id} expectedUserId={userId} />
      </div>
    </li>
  );
}

function InviteRow({
  item,
  userId,
  language,
}: {
  item: InviteItem;
  userId: string;
  language: AppLanguage;
}) {
  const words = wordsIn(INBOX_WORDS, language).page;
  if (item.kind === "institution_invite") {
    return (
      <li className="inbox-row">
        <InboxDate value={item.expiresAt} caption={words.expiresCaption} />
        <div className="inbox-row-text">
          <h3>{item.institutionName}</h3>
          <p>{words.roleLine(getInstitutionRoleLabel(item.invitedRole, language))}</p>
        </div>
        <InboxInviteActions kind="institution" invitationId={item.id} expectedUserId={userId} />
      </li>
    );
  }
  if (item.kind === "captain_offer") {
    return (
      <li className="inbox-row">
        <InboxDate value={item.createdAt} />
        <div className="inbox-row-text">
          <h3>{item.teamName}</h3>
          <p>
            {buildCaptainOfferInboxBody(
              {
                captainName: item.captainName,
                teamName: item.teamName,
                competitionTitle: item.competitionTitle,
              },
              language,
            )}
          </p>
        </div>
        <InboxInviteActions kind="captain_offer" invitationId={item.id} expectedUserId={userId} />
      </li>
    );
  }
  return (
    <li className="inbox-row">
      <InboxDate
        value={item.expiresAt}
        caption={words.validUntilCaption}
        captionHint={words.openUntilCloseHint}
      />
      <div className="inbox-row-text">
        <h3>{item.teamName}</h3>
        <p>{words.competitionLine(item.competitionTitle)}</p>
        {item.joinsRegisteredTeam ? <p>{words.organizerSeesUsername}</p> : null}
      </div>
      <InboxInviteActions
        kind="team"
        invitationId={item.id}
        expectedUserId={userId}
        joinsRegisteredTeam={item.joinsRegisteredTeam}
      />
    </li>
  );
}
