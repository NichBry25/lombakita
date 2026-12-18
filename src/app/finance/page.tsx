import { redirect } from "next/navigation";
import { requireRolePage } from "@/server/auth/page-guard";

// The shell root is the dispute list because it is the first entry of the menu, so no hub page exists.
export default async function FinanceHubPage() {
  await requireRolePage("finance_ops", { callbackPath: "/finance" });

  redirect("/finance/payments");
}
