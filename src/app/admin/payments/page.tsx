import { PageHeader } from "@/components/ui";
import {
  loadOpsBarredProofs,
  loadOpsBlockedCompetitions,
} from "@/server/finance/ops-payment-review";
import { OpsPaymentActions } from "./ops-payment-actions";
import { requireRolePage } from "@/server/auth/page-guard";

export const metadata = {
  title: "Pembayaran tertahan",
  description: "Batalkan bukti transfer yang menahan kompetisi atau menghalangi pengiriman ulang.",
};

/**
 * The DEC-0132 escape hatch, made findable.
 *
 * The void here is the only way to release a transfer no organiser will rule on, so a guard stricter
 * than platform_ops would not harden the product, it would leave the organiser permanently stuck
 * behind the block that exists to protect their candidates.
 *
 * The lists are the affected sets themselves, not a search box. An operator answering a support
 * request knows the competition by name, not by id, and a hatch that requires knowing an id is a
 * hatch only its author can open.
 *
 * TWO POPULATIONS ARE STRANDED BY THIS LANE, and both are read here. A competition held open by an
 * in-flight transfer cannot be withdrawn; a payer the organiser barred from resubmitting cannot move
 * at all. The second holds no competition open, so it can never appear in the first list. The void
 * is the only control on this page, and it releases both.
 */
export default async function AdminBlockedPaymentsPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/payments" });

  const [competitions, barredProofs] = await Promise.all([
    loadOpsBlockedCompetitions(),
    loadOpsBarredProofs(),
  ]);
  const proofCount = competitions.reduce((total, entry) => total + entry.proofs.length, 0);

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader title="Pembayaran tertahan" />

      {/* The counts lead the page: an operator opening it sees at once how much waits. */}
      <section
        className="summary-grid ops-payment-summary"
        aria-label="Ringkasan pembayaran tertahan"
      >
        <div className="summary-stat">
          <span>Bukti transfer tertahan</span>
          <strong className="data-text">{proofCount}</strong>
        </div>
        {barredProofs.length > 0 ? (
          <div className="summary-stat">
            <span>Peserta terhalang</span>
            <strong className="data-text">{barredProofs.length}</strong>
          </div>
        ) : null}
      </section>

      <OpsPaymentActions
        competitions={competitions.map((competition) => ({
          competitionId: competition.competitionId,
          title: competition.title,
          institutionSlug: competition.institutionSlug,
          slug: competition.slug,
          status: competition.status,
          proofs: competition.proofs.map((proof) => ({
            proofId: proof.proofId,
            status: proof.status,
            submittedAt: proof.submittedAt.toISOString(),
            attempt: proof.attempt,
            owedAmount: proof.owedAmount,
            currency: proof.currency,
            dueAt: proof.dueAt?.toISOString() ?? null,
            payerDisplayName: proof.payerDisplayName,
            sentByDisplayName: proof.sentByDisplayName,
            voidable: proof.voidable,
          })),
        }))}
        barredProofs={barredProofs.map((proof) => ({
          proofId: proof.proofId,
          submittedAt: proof.submittedAt.toISOString(),
          attempt: proof.attempt,
          rejectionReason: proof.rejectionReason,
          owedAmount: proof.owedAmount,
          currency: proof.currency,
          dueAt: proof.dueAt?.toISOString() ?? null,
          payerDisplayName: proof.payerDisplayName,
          sentByDisplayName: proof.sentByDisplayName,
          competitionTitle: proof.competitionTitle,
          institutionSlug: proof.institutionSlug,
        }))}
      />
    </main>
  );
}
