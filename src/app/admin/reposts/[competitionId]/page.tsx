import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { RepostForm } from "@/components/reposts/repost-form";
import { toRepostFormValues } from "@/components/reposts/repost-form-initial-values";
import { RepostLockedNotice } from "@/components/reposts/repost-locked-notice";
import { requireRolePage } from "@/server/auth/page-guard";
import { RepostError } from "@/server/reposts/repost-error";
import { getStaffRepostDetail } from "@/server/reposts/repost-staff-service";
import type { RepostEditDetail } from "@/server/reposts/repost-write-steps";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";

const REPOST_API_PATH = "/api/platform-ops/reposts";
const LIST_HREF = "/admin/reposts";

const loadDetailOrNotFound = async (competitionId: string): Promise<RepostEditDetail> => {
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
  const lockedMessage =
    repost.claimedAt !== null
      ? "Repost ini sudah diklaim penyelenggara dan tidak bisa diubah dari sini."
      : repost.takenDownAt !== null
        ? "Repost ini sudah diturunkan dan tidak bisa diubah."
        : null;

  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      {lockedMessage !== null ? (
        <>
          <PageHeader
            title={repost.title === "" ? "Repost tanpa judul" : repost.title}
            backHref={LIST_HREF}
            backName="Repost lomba"
          />
          <RepostLockedNotice message={lockedMessage} listHref={LIST_HREF} />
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
        />
      )}
    </main>
  );
}
