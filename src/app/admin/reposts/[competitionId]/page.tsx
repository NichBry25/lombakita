import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Card, DetailList, PageHeader } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { FromInstagramBadge, WorkerReviewCard } from "@/components/reposts/instagram-worker-review";
import { RepostForm } from "@/components/reposts/repost-form";
import { toRepostFormValues } from "@/components/reposts/repost-form-initial-values";
import { RepostLockedNotice } from "@/components/reposts/repost-locked-notice";
import { requireRolePage } from "@/server/auth/page-guard";
import { readSourcePostLinkOfDraft } from "@/server/instagram-worker/instagram-seen-post-store";
import { RepostError } from "@/server/reposts/repost-error";
import {
  getStaffRepostDetail,
  getTakedownActorName,
  type StaffRepostDetail,
} from "@/server/reposts/repost-staff-service";
import type { RepostEditDetail } from "@/server/reposts/repost-write-steps";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";
import { TAKEDOWN_KIND_LINES } from "@/lib/reposts/takedown-kind-lines";

const REPOST_API_PATH = "/api/platform-ops/reposts";
const LIST_HREF = "/admin/reposts";
const NOT_RECORDED_LINE = "Tidak tercatat";
const NO_STORED_REASON_LINE = "Tidak ada alasan yang tersimpan.";

type TakenDownRepost = RepostEditDetail["repost"] & { takenDownAt: Date };

const takedownRowsOf = async (
  repost: TakenDownRepost,
): Promise<{ label: string; value: ReactNode }[]> => {
  const actorName =
    repost.takenDownByUserId === null ? null : await getTakedownActorName(repost.takenDownByUserId);
  return [
    {
      label: "Dasar",
      value:
        repost.takenDownKind === null
          ? NOT_RECORDED_LINE
          : TAKEDOWN_KIND_LINES[repost.takenDownKind],
    },
    { label: "Alasan", value: repost.takenDownReason ?? NO_STORED_REASON_LINE },
    { label: "Tanggal", value: <LocalDate value={repost.takenDownAt} format="shortDateTime" /> },
    { label: "Oleh", value: actorName ?? NOT_RECORDED_LINE },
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
  const workerMark =
    detail.workerReview === null ? undefined : <FromInstagramBadge language="id" />;
  const workerReviewPart =
    detail.workerReview !== null && repost.status === "draft" ? (
      <WorkerReviewCard
        review={detail.workerReview}
        language="id"
        sourcePostLink={await readSourcePostLinkOfDraft(repost.id)}
      />
    ) : undefined;
  const lockedMessage =
    repost.claimedAt !== null
      ? "Repost ini sudah diklaim penyelenggara dan tidak bisa diubah dari sini."
      : repost.takenDownAt !== null
        ? "Repost ini sudah diturunkan dan tidak bisa diubah."
        : null;
  const takedownRows =
    repost.takenDownAt === null
      ? []
      : await takedownRowsOf({ ...repost, takenDownAt: repost.takenDownAt });

  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      {lockedMessage !== null ? (
        <>
          <PageHeader
            title={repost.title === "" ? "Repost tanpa judul" : repost.title}
            backHref={LIST_HREF}
            backName="Repost lomba"
            titleMark={workerMark}
          />
          <RepostLockedNotice message={lockedMessage} listHref={LIST_HREF} language="id" />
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
