import { notFound, redirect } from "next/navigation";
import { requireRolePage } from "@/server/auth/page-guard";
import { HOST_CHECKS_PATH, queueTabOf, sectionHrefOf } from "../queue-sections";

// A tab opens on its first section.
export default async function AdminHostChecksTabPage(props: { params: Promise<{ tab: string }> }) {
  const { tab: tabId } = await props.params;
  await requireRolePage("platform_ops", { callbackPath: `${HOST_CHECKS_PATH}/${tabId}` });
  const tab = queueTabOf(tabId);
  if (!tab) notFound();
  redirect(sectionHrefOf(tab));
}
