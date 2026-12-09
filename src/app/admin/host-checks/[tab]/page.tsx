import { notFound, redirect } from "next/navigation";
import { requireRolePage } from "@/server/auth/page-guard";
import { queueTabOf, sectionHrefOf } from "../queue-sections";

// A tab opens on its first section.
export default async function AdminHostChecksTabPage(props: { params: Promise<{ tab: string }> }) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/host-checks" });
  const { tab: tabId } = await props.params;
  const tab = queueTabOf(tabId);
  if (!tab) notFound();
  redirect(sectionHrefOf(tab));
}
