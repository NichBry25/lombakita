import { redirect } from "next/navigation";
import { registrationTabHrefOf } from "../../registrations/[registrationId]/registration-tabs";

// The result of a registration shows in the Hasil tab of that registration's page, which checks
// who may open it.
export default async function CandidateResultDetailPage({
  params,
}: {
  params: Promise<{ registrationId: string }>;
}) {
  const { registrationId } = await params;
  redirect(registrationTabHrefOf(registrationId, "hasil"));
}
