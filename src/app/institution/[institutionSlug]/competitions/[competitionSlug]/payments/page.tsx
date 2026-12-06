import { notFound, redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { CompetitionError } from "@/server/competitions/competition-core";
import { getCompetitionIdentityByInstitutionAndSlug } from "@/server/competitions/competition-service";
import {
  loadHostedCategories,
  resolveRequestedCabang,
} from "@/server/competitions/hosted-cabang-store";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { loadOrganiserPaymentQueue } from "@/server/finance/organiser-payment-review";
import { OrganiserPaymentQueue } from "@/components/finance/organiser-payment-queue";
import { Feedback, PageHeader } from "@/components/ui";

type Props = {
  params: Promise<{ institutionSlug: string; competitionSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const metadata = {
  title: "Verifikasi pembayaran",
  description: "Tinjau bukti transfer peserta untuk kompetisi berbayar.",
};

/**
 * The organiser's bukti transfer queue for one competition.
 *
 * THREE SEPARATE GATES, in this order, and none of them is redundant. `requireRolePage` establishes
 * that a recruiter is signed in. `requireAdminInstitutionBySlug` establishes that this recruiter
 * administers THIS institution. A recruiter elsewhere is not one here. The tenant scope inside
 * `loadOrganiserPaymentQueue` then establishes that the competition belongs to that institution,
 * which the first two cannot answer: an owner of institution D asking for institution A's
 * competition passes both of them.
 *
 * The read is scoped in the query rather than filtered afterwards, so a foreign competition yields
 * an EMPTY queue rather than a refusal. A refusal would confirm the competition exists.
 */
export default async function CompetitionPaymentsPage({ params, searchParams }: Props) {
  const { institutionSlug, competitionSlug } = await params;
  const sp = await searchParams;

  const path = `/institution/${institutionSlug}/competitions/${competitionSlug}/payments`;
  const session = await requireRolePage("recruiter", { callbackPath: path });

  const db = getDb();
  let institutionId: string;
  try {
    ({ institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug.trim().toLowerCase(),
      db,
    ));
  } catch (error) {
    if (error instanceof AccessError && error.code === "account_state_unavailable") throw error;
    if (error instanceof AccessError) redirect("/");
    throw error;
  }

  let competitionId: string;
  let competitionTitle: string;
  try {
    ({ id: competitionId, title: competitionTitle } =
      await getCompetitionIdentityByInstitutionAndSlug(institutionSlug, competitionSlug, db));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    if (error instanceof CompetitionError) notFound();
    throw error;
  }

  const competitionPath = `/institution/${institutionSlug}/competitions/${competitionSlug}`;
  const requestedCabang = Array.isArray(sp.cabang) ? sp.cabang[0] : sp.cabang;
  const categories = await loadHostedCategories(db, competitionId);
  const choice = await resolveRequestedCabang(db, competitionId, requestedCabang);
  if (choice.kind === "choice_required") redirect(competitionPath);
  if (choice.kind === "not_found") notFound();

  const categoryId = choice.kind === "cabang" ? choice.categoryId : undefined;
  const cabang = categories.find((category) => category.id === categoryId);
  const namesCabang = cabang !== undefined && categories.length > 1;

  const proofs = await loadOrganiserPaymentQueue(institutionId, competitionId, db, categoryId);
  const awaitingCount = proofs.filter((proof) => proof.status === "pending_review").length;

  return (
    <main className="page-shell app-page">
      <PageHeader
        description={
          namesCabang ? `Cabang ${cabang.title} di ${competitionTitle}` : competitionTitle
        }
        title="Verifikasi pembayaran"
        backHref={competitionPath}
        backName={competitionTitle}
        action={{
          kind: "text",
          href: namesCabang
            ? `${competitionPath}/participants?cabang=${encodeURIComponent(cabang.id)}`
            : `${competitionPath}/participants`,
          label: "Peserta",
          icon: "users",
        }}
      />

      <p className="lead-copy">
        Cocokkan setiap bukti transfer dengan mutasi rekening Anda sebelum memberi keputusan.
      </p>

      {/* The banner slot now carries the one thing that changes: how much work is waiting. The
          custody disclosure it replaced said nothing an organiser could act on, and it sat above
          the queue on every visit. What that disclosure was protecting, a reviewer treating
          verification as the platform vouching for the money, is stated on the control itself. */}
      {awaitingCount > 0 ? (
        <Feedback tone="info">
          {`${awaitingCount} bukti transfer menunggu keputusan Anda.`}
        </Feedback>
      ) : null}

      <OrganiserPaymentQueue
        institutionSlug={institutionSlug}
        competitionId={competitionId}
        proofs={proofs.map((proof) => ({
          proofId: proof.proofId,
          status: proof.status,
          submittedAt: proof.submittedAt.toISOString(),
          originalFileName: proof.originalFileName,
          fileSizeBytes: proof.fileSizeBytes,
          owedAmount: proof.owedAmount,
          currency: proof.currency,
          dueAt: proof.dueAt?.toISOString() ?? null,
          payerDisplayName: proof.payer.displayName,
          sentByDisplayName: proof.sentBy.displayName,
          priorAttempts: proof.priorAttempts,
          rejectionReason: proof.rejectionReason,
          resubmissionAllowed: proof.resubmissionAllowed,
        }))}
      />
    </main>
  );
}
