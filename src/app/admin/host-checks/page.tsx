import { redirect } from "next/navigation";
import { requireRolePage } from "@/server/auth/page-guard";
import { QUEUE_TABS, queueTabOf, sectionHrefOf } from "./queue-sections";

// The queue opens on its first tab. An older link with ?tab= opens that tab's first section.
export default async function AdminHostChecksPage(props: {
  searchParams?: Promise<{ tab?: string | string[] }>;
}) {
  await requireRolePage("platform_ops", { callbackPath: "/admin/host-checks" });
  const searchParams = await props.searchParams;
  const askedTab = typeof searchParams?.tab === "string" ? searchParams.tab : undefined;
  const tab = queueTabOf(askedTab) ?? QUEUE_TABS[0]!;
  redirect(sectionHrefOf(tab));
}
