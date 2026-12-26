import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Card, DetailList, PageHeader } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { FromInstagramBadge, WorkerReviewCard } from "@/components/reposts/instagram-worker-review";
import { RepostForm } from "@/components/reposts/repost-form";
import { toRepostFormValues } from "@/components/reposts/repost-form-initial-values";
import { RepostLockedNotice } from "@/components/reposts/repost-locked-notice";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { REPOST_LIST_WORDS } from "@/lib/language/words/repost-list-words";
import { STAFF_REPOST_LIST_WORDS } from "@/lib/language/words/staff-repost-list-words";
import { TAKEDOWN_QUEUE_WORDS } from "@/lib/language/words/takedown-queue-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { readSourcePostLinkOfDraft } from "@/server/instagram-worker/instagram-seen-post-store";
import { readRequestLanguage } from "@/server/language/request-language";
import { RepostError } from "@/server/reposts/repost-error";
import {
  getStaffRepostDetail,
  getTakedownActorName,
  type StaffRepostDetail,
} from "@/server/reposts/repost-staff-service";
import type { RepostEditDetail } from "@/server/reposts/repost-write-steps";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";
import {
  DEIDENTIFIED_REPOST_TAKEDOWN_REASON,
  ORGANIZER_TAKEDOWN_REASON,
  POSTER_TAKEDOWN_REASON,
} from "@/lib/reposts/repost-takedown-reasons";

const REPOST_API_PATH = "/api/platform-ops/reposts";
const LIST_HREF = "/admin/reposts";

type TakenDownRepost = RepostEditDetail["repost"] & { takenDownAt: Date };

// A reason the server wrote is shown in the language of the reader. A typed one is shown as stored.
const shownReasonOf = (storedReason: string, language: AppLanguage): string => {
  const words = wordsIn(REPOST_LIST_WORDS, language).takedownReasons;
  if (storedReason === ORGANIZER_TAKEDOWN_REASON) return words.organizerRequest;
  if (storedReason === POSTER_TAKEDOWN_REASON) return words.byPoster;
  if (storedReason === DEIDENTIFIED_REPOST_TAKEDOWN_REASON) return words.ownerAccountDeleted;
  return storedReason;
};

const takedownRowsOf = async (
  repost: TakenDownRepost,
  language: AppLanguage,
): Promise<{ label: string; value: ReactNode }[]> => {
  const words = wordsIn(STAFF_REPOST_LIST_WORDS, language).takenDown;
  const { kindLines } = wordsIn(TAKEDOWN_QUEUE_WORDS, language);
  const reason =
    repost.takenDownReason === null
      ? words.noStoredReason
      : shownReasonOf(repost.takenDownReason, language);
  const actorName =
    repost.takenDownByUserId === null ? null : await getTakedownActorName(repost.takenDownByUserId);
  return [
    {
      label: words.basis,
      value: repost.takenDownKind === null ? words.notRecorded : kindLines[repost.takenDownKind],
    },
    { label: words.reason, value: reason },
    { label: words.date, value: <LocalDate value={repost.takenDownAt} format="shortDateTime" /> },
    { label: words.actor, value: actorName ?? words.notRecorded },
  ];
};

const loadDetailOrNotFound = async (competitionId: string): Promise<StaffRepostDetail> => {
  if (!isRepostIdShaped(competitionId)) notFound();
  try {
    return await getStaffRepostDetail(competitionId);
  } catch (error) {
    if (error instanceof RepostError && error.code === "repost_not_found") notFound();
    throw error;
  }
};

export default async function EditRepostPage({
  params,
}: {
  params: Promise<{ competitionId: string }>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/reposts" });
  const { competitionId } = await params;

  const detail = await loadDetailOrNotFound(competitionId);
  const { repost } = detail;
  const language = await readRequestLanguage();
  const formWords = wordsIn(REPOST_FORM_WORDS, language).page;
  const workerMark =
    detail.workerReview === null ? undefined : <FromInstagramBadge language={language} />;
  const workerReviewPart =
    detail.workerReview !== null && repost.status === "draft" ? (
      <WorkerReviewCard
        review={detail.workerReview}
        language={language}
        sourcePostLink={await readSourcePostLinkOfDraft(repost.id)}
      />
    ) : undefined;
  const lockedMessage =
    repost.claimedAt !== null
      ? formWords.claimedNotice
      : repost.takenDownAt !== null
        ? formWords.takenDownNotice
        : null;
  const takedownRows =
    repost.takenDownAt === null
      ? []
      : await takedownRowsOf({ ...repost, takenDownAt: repost.takenDownAt }, language);

  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      {lockedMessage !== null ? (
        <>
          <PageHeader
            title={repost.title === "" ? formWords.untitledTitle : repost.title}
            backHref={LIST_HREF}
            backName={wordsIn(STAFF_REPOST_LIST_WORDS, language).title}
            language={language}
            titleMark={workerMark}
          />
          <RepostLockedNotice message={lockedMessage} listHref={LIST_HREF} language={language} />
          {repost.takenDownAt === null ? null : (
            <Card>
              <DetailList rows={takedownRows} />
            </Card>
          )}
        </>
      ) : (
        <RepostForm
          heading={repost.title}
          competitionId={repost.id}
          status={repost.status === "draft" ? "draft" : "published"}
          initialValues={toRepostFormValues(detail)}
          initialImages={detail.images}
          apiBasePath={REPOST_API_PATH}
          listHref={LIST_HREF}
          editHrefBase={LIST_HREF}
          titleMark={workerMark}
          reviewPart={workerReviewPart}
        />
      )}
    </main>
  );
}
