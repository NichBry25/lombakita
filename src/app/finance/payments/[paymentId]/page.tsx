import { notFound } from "next/navigation";
import { Feedback, Icon, SideScrollRow, TileHeader } from "@/components/ui";
import { MotifTile } from "@/components/brand/motif-tile";
import { ShortDateWithTime } from "@/components/ui/local-date";
import { loadDisputeLedgerState, loadDisputePaymentDetail } from "@/server/finance/dispute-view";
import { PAYMENT_LEDGER_STATUS_LABELS, formatRupiah } from "@/lib/finance/payment-display";
import { PROOF_STATUS_LABELS, PROOF_STATUS_TONES } from "@/lib/finance/proof-display";
import { formatFileSize } from "@/lib/text/format-file-size";
import { DisputeProofFileButton } from "./dispute-proof-file-button";
import { requireRolePage } from "@/server/auth/page-guard";

type Props = { params: Promise<{ paymentId: string }> };

export const metadata = {
  title: "Rincian pembayaran",
  description: "Riwayat lengkap satu bukti transfer untuk penanganan sengketa.",
};

/**
 * One payment, read forwards: every attempt in the order it happened, then what the ledger says.
 *
 * THE ATTEMPT HISTORY IS THE REASON THIS PAGE EXISTS. A live proof row shows only the attempt
 * currently standing (a resubmission overwrites the file, the reason and the verdict in place), and
 * a dispute is almost always ABOUT an earlier attempt. Showing the live row alone would answer every
 * disagreement with the state that came after it.
 *
 * NO VERDICT CONTROL APPEARS ANYWHERE, per DEC-0162. The one control here opens the receipt, and it
 * is an act on the payer's data that leaves its own audit row.
 */
export default async function FinanceDisputePaymentDetailPage({ params }: Props) {
  await requireRolePage("finance_ops", { callbackPath: "/finance/payments" });

  const { paymentId } = await params;

  const detail = await loadDisputePaymentDetail(paymentId);
  if (!detail) notFound();

  const ledger = await loadDisputeLedgerState(paymentId);

  // The sender is named only when someone other than the payer in the title sent the proof.
  const sentBySomeoneElse =
    detail.sentByDisplayName !== null && detail.sentByDisplayName !== detail.payerDisplayName;

  return (
    <main className="page-shell app-page admin-page card-stack-page finance-payment-detail-page">
      <TileHeader
        tile={<MotifTile seedText="Rincian pembayaran" />}
        title={detail.payerDisplayName}
        subLine={detail.competitionTitle}
        backHref="/finance/payments"
        backName="Sengketa pembayaran"
      />

      <Feedback tone="info">
        Dana pembayaran ini masuk ke rekening lembaga penyelenggara, bukan ke Lombakita. Keputusan
        atas bukti transfer sepenuhnya milik penyelenggara.
      </Feedback>

      <section className="page-card">
        <div className="page-card-head">
          <h2>Pembayaran</h2>
        </div>
        <dl className="stat-columns">
          <div>
            <dt>Jumlah</dt>
            <dd>{formatRupiah(detail.owedAmount, detail.currency)}</dd>
          </div>
          <div>
            <dt>Tercatat diterima</dt>
            <dd>{formatRupiah(ledger.netRecordedAmount, ledger.currency ?? detail.currency)}</dd>
          </div>
          <div>
            <dt>Status pencatatan</dt>
            {/* FOLDED from the append-only event stream, never read from a column. There is no
                status column to read (DEC-0133). This is what the ledger actually says happened,
                which is the figure a billing dispute turns on. */}
            <dd>{PAYMENT_LEDGER_STATUS_LABELS[ledger.status]}</dd>
          </div>
        </dl>
        <dl className="stat-columns stat-columns-plain payment-detail-facts">
          <div>
            <dt>Lembaga</dt>
            <dd>
              {detail.institutionName}
              <p className="record-meta">{detail.institutionSlug}</p>
            </dd>
          </div>
          {detail.dueAt ? (
            <div>
              <dt>Batas waktu</dt>
              <dd>
                <ShortDateWithTime value={detail.dueAt} />
              </dd>
            </div>
          ) : null}
          {sentBySomeoneElse ? (
            <div>
              <dt>Dikirim oleh</dt>
              <dd>{detail.sentByDisplayName}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      {detail.proofId === null ? (
        <Feedback tone="warning">
          Peserta ini belum pernah mengirim bukti transfer untuk pembayaran tersebut.
        </Feedback>
      ) : (
        <section className="page-card">
          <div className="page-card-head payment-proof-head">
            <h2>Bukti transfer terkini</h2>
            {detail.proofStatus ? (
              <span className="page-card-head-action">
                <span className="status-badge" data-status={PROOF_STATUS_TONES[detail.proofStatus]}>
                  {PROOF_STATUS_LABELS[detail.proofStatus]}
                </span>
              </span>
            ) : null}
          </div>
          <h3>{`Percobaan ke-${detail.resubmissionCount + 1}`}</h3>
          <div className="file-row">
            <span className="file-row-tile" aria-hidden="true">
              <Icon name="file" />
            </span>
            <div className="file-row-text">
              <SideScrollRow as="p" className="file-row-name">
                {detail.originalFileName}
              </SideScrollRow>
              <div className="file-row-actions">
                <DisputeProofFileButton proofId={detail.proofId} />
                {detail.fileSizeBytes ? (
                  <span className="record-meta">{formatFileSize(detail.fileSizeBytes)}</span>
                ) : null}
              </div>
            </div>
          </div>
          {detail.submittedAt ? (
            <dl className="attempt-row-facts">
              <div>
                <dt>Dikirim</dt>
                <dd>
                  <ShortDateWithTime value={detail.submittedAt} />
                </dd>
              </div>
            </dl>
          ) : null}
          {detail.rejectionReason ? (
            <Feedback tone="error">{`Alasan tercatat: ${detail.rejectionReason}`}</Feedback>
          ) : null}
        </section>
      )}

      <section className="page-card">
        <div className="page-card-head">
          <h2>Riwayat percobaan</h2>
        </div>
        {detail.history.length === 0 ? (
          <p className="muted-copy">
            Belum ada percobaan yang ditutup. Bukti transfer di atas masih percobaan pertama.
          </p>
        ) : (
          <ol className="attempt-rows">
            {detail.history.map((attempt) => (
              <li key={attempt.attemptNumber}>
                <div className="attempt-row-head">
                  <div>
                    <h3>{`Percobaan ke-${attempt.attemptNumber + 1}`}</h3>
                    <p className="muted-copy">
                      {attempt.originalFileName} · {formatFileSize(attempt.fileSizeBytes)}
                    </p>
                  </div>
                  <span className="status-badge" data-status={PROOF_STATUS_TONES[attempt.verdict]}>
                    {PROOF_STATUS_LABELS[attempt.verdict]}
                  </span>
                </div>
                <dl className="attempt-row-facts">
                  <div>
                    <dt>Dikirim</dt>
                    <dd>
                      <ShortDateWithTime value={attempt.submittedAt} />
                    </dd>
                  </div>
                  <div>
                    <dt>Diputus</dt>
                    <dd>
                      <ShortDateWithTime value={attempt.reviewedAt} />
                    </dd>
                  </div>
                  {attempt.verdictReason ? (
                    <div>
                      <dt>Alasan</dt>
                      <dd>{attempt.verdictReason}</dd>
                    </div>
                  ) : null}
                </dl>
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
