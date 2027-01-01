import { requireRolePage } from "@/server/auth/page-guard";
import { requireSessionRole } from "@/server/auth/session";
import { renderStaffRepostListPage } from "../staff-repost-list-page";

export default async function AdminRepostsIncompletePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/reposts/kurang-lengkap" });
  const session = await requireSessionRole(["platform_ops"]);
  return renderStaffRepostListPage("incomplete", session.user.id, await searchParams);
}
