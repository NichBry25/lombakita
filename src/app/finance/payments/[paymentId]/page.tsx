import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Feedback, Icon, PageHeader, SideScrollRow } from "@/components/ui";
import { ShortDateWithTime } from "@/components/ui/local-date";
import { loadDisputeLedgerState, loadDisputePaymentDetail } from "@/server/finance/dispute-view";
import { formatCurrencyCode } from "@/lib/finance/payment-display";
import { PROOF_STATUS_TONES } from "@/lib/finance/proof-display";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import { wordsIn } from "@/lib/language/words";
import { PAYMENT_DISPUTE_WORDS } from "@/lib/language/words/payment-dispute-words";
import { formatFileSize } from "@/lib/text/format-file-size";
import { DisputeProofFileButton } from "./dispute-proof-file-button";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

type Props = { params: Promise<{ paymentId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(PAYMENT_DISPUTE_WORDS, language).detail;
  return { title: words.title, description: words.metadataDescription };
}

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
  const language = await readRequestLanguage();
  const {
    detail: words,
    list,
    proofStatuses,
    ledgerStatuses,
  } = wordsIn(PAYMENT_DISPUTE_WORDS, language);

  // The sender is named only when someone other than the payer in the title sent the proof.
  const sentBySomeoneElse =
    detail.sentByDisplayName !== null && detail.sentByDisplayName !== detail.payerDisplayName;

  return (
    <main className="page-shell app-page admin-page card-stack-page finance-payment-detail-page">
      <PageHeader
        title={detail.payerDisplayName}
        description={detail.competitionTitle}
        backHref="/finance/payments"
        backName={list.title}
        language={language}
      />

      <Feedback tone="info">{words.moneyGoesToOrganizer}</Feedback>

      <section className="page-card">
        <div className="page-card-head">
          <h2>{words.paymentHeading}</h2>
        </div>
        <dl className="stat-columns">
          <div>
            <dt>{words.amountLabel}</dt>
            <dd>{formatCurrencyCode(detail.owedAmount, detail.currency, language)}</dd>
          </div>
          <div>
            <dt>{words.recordedLabel}</dt>
            <dd>
              {formatCurrencyCode(
                ledger.netRecordedAmount,
                ledger.currency ?? detail.currency,
                language,
              )}
            </dd>
          </div>
          <div>
            <dt>{words.ledgerStatusLabel}</dt>
            {/* FOLDED from the append-only event stream, never read from a column. There is no
                status column to read (DEC-0133). This is what the ledger actually says happened,
                which is the figure a billing dispute turns on. */}
            <dd>{ledgerStatuses[ledger.status]}</dd>
          </div>
        </dl>
        <dl className="stat-columns stat-columns-plain payment-detail-facts">
          <div>
            <dt>{words.institutionLabel}</dt>
            <dd>
              {shownStoredText(detail.institutionName, language)}
              <p className="record-meta">{detail.institutionSlug}</p>
            </dd>
          </div>
          {detail.dueAt ? (
            <div>
              <dt>{words.deadlineLabel}</dt>
              <dd>
                <ShortDateWithTime value={detail.dueAt} />
              </dd>
            </div>
          ) : null}
          {sentBySomeoneElse ? (
            <div>
              <dt>{words.sentByLabel}</dt>
              <dd>{detail.sentByDisplayName}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      {detail.proofId === null ? (
        <Feedback tone="warning">{words.noProof}</Feedback>
      ) : (
        <section className="page-card">
          <div className="page-card-head payment-proof-head">
            <h2>{words.currentProofHeading}</h2>
            {detail.proofStatus ? (
              <span className="page-card-head-action">
                <span className="status-badge" data-status={PROOF_STATUS_TONES[detail.proofStatus]}>
                  {proofStatuses[detail.proofStatus]}
                </span>
              </span>
            ) : null}
          </div>
          <h3>{words.attempt(detail.resubmissionCount + 1)}</h3>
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
                <dt>{words.sentAtLabel}</dt>
                <dd>
                  <ShortDateWithTime value={detail.submittedAt} />
                </dd>
              </div>
            </dl>
          ) : null}
          {detail.rejectionReason ? (
            <Feedback tone="error">{words.recordedReason(detail.rejectionReason)}</Feedback>
          ) : null}
        </section>
      )}

      <section className="page-card">
        <div className="page-card-head">
          <h2>{words.historyHeading}</h2>
        </div>
        {detail.history.length === 0 ? (
          <p className="muted-copy">{words.noClosedAttempt}</p>
        ) : (
          <ol className="attempt-rows">
            {detail.history.map((attempt) => (
              <li key={attempt.attemptNumber}>
                <div className="attempt-row-head">
                  <div>
                    <h3>{words.attempt(attempt.attemptNumber + 1)}</h3>
                    <p className="muted-copy">
                      {attempt.originalFileName} · {formatFileSize(attempt.fileSizeBytes)}
                    </p>
                  </div>
                  <span className="status-badge" data-status={PROOF_STATUS_TONES[attempt.verdict]}>
                    {proofStatuses[attempt.verdict]}
                  </span>
                </div>
                <dl className="attempt-row-facts">
                  <div>
                    <dt>{words.sentAtLabel}</dt>
                    <dd>
                      <ShortDateWithTime value={attempt.submittedAt} />
                    </dd>
                  </div>
                  <div>
                    <dt>{words.decidedLabel}</dt>
                    <dd>
                      <ShortDateWithTime value={attempt.reviewedAt} />
                    </dd>
                  </div>
                  {attempt.verdictReason ? (
                    <div>
                      <dt>{words.reasonLabel}</dt>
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
