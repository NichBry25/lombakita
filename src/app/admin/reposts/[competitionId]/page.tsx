import { notFound } from "next/navigation";
import { ButtonLink, Feedback, PageHeader } from "@/components/ui";
import { RepostForm } from "@/components/reposts/repost-form";
import { requireRolePage } from "@/server/auth/page-guard";
import { RepostError } from "@/server/reposts/repost-error";
import {
  getStaffRepostDetail,
  type StaffRepostDetail,
} from "@/server/reposts/repost-staff-service";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";
import { toRepostFormValues } from "../repost-form-initial-values";

const REPOST_API_PATH = "/api/platform-ops/reposts";
const LIST_HREF = "/admin/reposts";

const loadDetailOrNotFound = async (competitionId: string): Promise<StaffRepostDetail> => {
  if (!isRepostIdShaped(competitionId)) notFound();
  try {
    return await getStaffRepostDetail(competitionId);
  } catch (error) {
    if (error instanceof RepostError && error.code === "repost_not_found") notFound();
    throw error;
  }
};

function RepostLockedNotice({ message }: { message: string }) {
  return (
    <>
      <Feedback tone="warning">{message}</Feedback>
      <div>
        <ButtonLink href={LIST_HREF} variant="outline">
          Kembali ke daftar repost
        </ButtonLink>
      </div>
    </>
  );
}

export default async function EditRepostPage({
  params,
}: {
  params: Promise<{ competitionId: string }>;
}) {
  const { competitionId } = await params;
  await requireRolePage("platform_ops", { callbackPath: `/admin/reposts/${competitionId}` });

  const detail = await loadDetailOrNotFound(competitionId);
  const { repost } = detail;

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title={repost.title === "" ? "Repost tanpa judul" : repost.title}
        backHref={LIST_HREF}
        backName="Repost lomba"
      />
      {repost.claimedAt !== null ? (
        <RepostLockedNotice message="Repost ini sudah diklaim penyelenggara dan tidak bisa diubah dari sini." />
      ) : repost.takenDownAt !== null ? (
        <RepostLockedNotice message="Repost ini sudah diturunkan dan tidak bisa diubah." />
      ) : (
        <RepostForm
          competitionId={repost.id}
          status={repost.status === "draft" ? "draft" : "published"}
          initialValues={toRepostFormValues(detail)}
          initialImages={detail.images}
          apiBasePath={REPOST_API_PATH}
          listHref={LIST_HREF}
          editHrefFor={(id) => `/admin/reposts/${id}`}
        />
      )}
    </main>
  );
}
