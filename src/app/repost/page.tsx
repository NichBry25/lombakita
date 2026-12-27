import {
  EmptyState,
  PageHeader,
  Table,
  TableNameLink,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { repostListStatusOf } from "@/components/reposts/repost-list-status";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REPOST_LIST_WORDS } from "@/lib/language/words/repost-list-words";
import {
  DEIDENTIFIED_REPOST_TAKEDOWN_REASON,
  ORGANIZER_TAKEDOWN_REASON,
  POSTER_TAKEDOWN_REASON,
} from "@/lib/reposts/repost-takedown-reasons";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import {
  listMyManualReposts,
  type ManualRepostListItem,
} from "@/server/reposts/repost-manual-service";
import { readRequestLanguage } from "@/server/language/request-language";
import { TakenDownReasonButton } from "./taken-down-reason-button";

const repostColumnsOf = (language: AppLanguage): readonly TableColumn[] => {
  const words = wordsIn(REPOST_LIST_WORDS, language).list;
  return [
    { key: "title", header: words.titleColumn, kind: "name" },
    { key: "status", header: words.statusColumn, kind: "text" },
    { key: "reason", header: words.reasonColumn, kind: "control" },
    { key: "close", header: words.closeColumn, kind: "text" },
    { key: "updated", header: words.updatedColumn, kind: "text" },
  ];
};

const titleOf = (repost: ManualRepostListItem, language: AppLanguage): string =>
  repost.title === "" ? wordsIn(REPOST_LIST_WORDS, language).list.untitled : repost.title;

// A taken-down repost has no edit page to open, so its title is plain text.
const titleCellOf = (repost: ManualRepostListItem, language: AppLanguage) => {
  const title = titleOf(repost, language);
  if (repost.takenDownAt !== null) return title;
  return <TableNameLink href={`/repost/${repost.id}`}>{title}</TableNameLink>;
};

// A reason the server wrote is shown in the language of the reader. A typed one is shown as stored.
const shownReasonOf = (storedReason: string, language: AppLanguage): string => {
  const words = wordsIn(REPOST_LIST_WORDS, language).takedownReasons;
  if (storedReason === ORGANIZER_TAKEDOWN_REASON) return words.organizerRequest;
  if (storedReason === POSTER_TAKEDOWN_REASON) return words.byPoster;
  if (storedReason === DEIDENTIFIED_REPOST_TAKEDOWN_REASON) return words.ownerAccountDeleted;
  return storedReason;
};

// Only a taken-down repost with a non-blank stored reason has anything to read.
const reasonCellOf = (repost: ManualRepostListItem, language: AppLanguage) => {
  if (repost.takenDownAt === null) return null;
  if (repost.takenDownReason === null || repost.takenDownReason.trim() === "") return null;
  const title = titleOf(repost, language);
  const reason = shownReasonOf(repost.takenDownReason, language);
  return <TakenDownReasonButton title={title} reason={reason} />;
};

export default async function MyRepostsPage() {
  const session = await requireActiveSessionPage({ callbackPath: "/repost" });

  const reposts = await listMyManualReposts(session.user.id);
  const now = new Date();
  const language = await readRequestLanguage();
  const words = wordsIn(REPOST_LIST_WORDS, language).list;

  const rows: TableRowData[] = reposts.map((repost) => {
    const status = repostListStatusOf(repost, now, language);
    return {
      key: repost.id,
      cells: {
        title: titleCellOf(repost, language),
        status: (
          <span className="status-badge" data-status={status.tone}>
            {status.label}
          </span>
        ),
        reason: reasonCellOf(repost, language),
        close: repost.registrationEndAt ? (
          <time dateTime={repost.registrationEndAt.toISOString()}>
            {formatWib(repost.registrationEndAt, "shortDate", language)}
          </time>
        ) : (
          ""
        ),
        updated: (
          <time dateTime={repost.updatedAt.toISOString()}>
            {formatWib(repost.updatedAt, "shortDateTime", language)}
          </time>
        ),
      },
    };
  });

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title={words.title}
        action={{
          kind: "text",
          href: "/repost/baru?dari=daftar",
          label: words.newRepost,
          icon: "plus",
          phoneIcon: true,
        }}
      />

      {reposts.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      ) : (
        <Table label={words.title} columns={repostColumnsOf(language)} rows={rows} stacked />
      )}
    </main>
  );
}
