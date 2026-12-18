import { redirect } from "next/navigation";
import { requireRolePage } from "@/server/auth/page-guard";

// The one repost form lives at /repost/baru, and saves a staff repost for a platform staff account.
export default async function NewStaffRepostPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/reposts/baru" });
  redirect("/repost/baru?dari=daftar");
}
