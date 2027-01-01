import { requireRolePage } from "@/server/auth/page-guard";
import { requireSessionRole } from "@/server/auth/session";
import { renderStaffRepostListPage } from "../staff-repost-list-page";

export default async function AdminRepostsAwaitingReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/reposts/perlu-ditinjau" });
  const session = await requireSessionRole(["platform_ops"]);
  return renderStaffRepostListPage("awaiting_review", session.user.id, await searchParams);
}
