import type { Metadata } from "next";
import { PagedTable } from "@/components/dashboard/paged-table";
import {
  EmptyState,
  Feedback,
  PageHeader,
  TableNameLink,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { loadDisputePayments } from "@/server/finance/dispute-view";
import { LocalDate } from "@/components/ui/local-date";
import { formatCurrencyCode } from "@/lib/finance/payment-display";
import { PROOF_STATUS_TONES } from "@/lib/finance/proof-display";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PAYMENT_DISPUTE_WORDS } from "@/lib/language/words/payment-dispute-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(PAYMENT_DISPUTE_WORDS, language).list;
  return { title: words.title, description: words.metadataDescription };
}

const paymentColumnsOf = (language: AppLanguage): readonly TableColumn[] => {
  const headers = wordsIn(PAYMENT_DISPUTE_WORDS, language).list.columns;
  return [
    { key: "payer", header: headers.payer, kind: "name" },
    { key: "competition", header: headers.competition, kind: "long" },
    { key: "institution", header: headers.institution, kind: "text" },
    { key: "amount", header: headers.amount, kind: "number" },
    { key: "proof", header: headers.status, kind: "pill" },
    { key: "submittedAt", header: headers.sentAt, kind: "date" },
  ];
};

/**
 * Every bukti transfer ever filed, across every institution. This is the finance_ops dispute view.
 *
 * READ-ONLY BY CONSTRUCTION, and the absence of controls is the design (DEC-0162). Under the manual
 * origin the money reaches the organiser's own bank account and never touches platform
 * infrastructure, so finance_ops has no independent record that a transfer happened and no way to
 * confirm one. Only the organiser can look at their statement. There is therefore no verify, no
 * reject and no void anywhere on this surface. Not disabled, ABSENT, because a control that
 * cannot be exercised still tells the operator they are the person who decides, and they are not.
 * A held proof is voided on the Pembayaran Tertahan page, a rescue and not a verdict (DEC-0357), never here.
 *
 * Cross-institution on purpose: a dispute arrives naming a person and a competition, not a tenant.
 */
export default async function FinanceDisputePaymentsPage() {
  await requireRolePage("finance_ops", { callbackPath: "/finance/payments" });

  const language = await readRequestLanguage();
  const words = wordsIn(PAYMENT_DISPUTE_WORDS, language);
  const payments = await loadDisputePayments();

  const paymentRows: TableRowData[] = payments.map((payment) => ({
    key: payment.paymentId,
    cells: {
      payer: (
        <TableNameLink href={`/finance/payments/${payment.paymentId}`}>
          {payment.payerDisplayName}
        </TableNameLink>
      ),
      competition: payment.competitionTitle,
      institution: (
        <>
          {shownStoredText(payment.institutionName, language)}
          <span className="ui-table-sub data-text">{payment.institutionSlug}</span>
        </>
      ),
      amount: formatCurrencyCode(payment.owedAmount, payment.currency, language),
      proof: payment.proofStatus ? (
        <span className="status-badge" data-status={PROOF_STATUS_TONES[payment.proofStatus]}>
          {words.proofStatuses[payment.proofStatus]}
        </span>
      ) : null,
      submittedAt: payment.submittedAt ? (
        <LocalDate value={payment.submittedAt} format="shortDateTime" />
      ) : null,
    },
  }));

  return (
    <main className="page-shell app-page admin-page finance-payments-page">
      <PageHeader
        title={words.list.title}
        description={words.list.description}
        titleMark={
          payments.length > 0 ? (
            <span className="status-badge data-text">{words.proofCount(payments.length)}</span>
          ) : null
        }
      />

      <Feedback tone="info">{words.list.organizerDecides}</Feedback>

      {payments.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          title={words.list.emptyTitle}
          description={words.list.emptyDescription}
        />
      ) : (
        <PagedTable
          label={words.list.tableName}
          pagingLabel={words.list.pagingName}
          columns={paymentColumnsOf(language)}
          rows={paymentRows}
          stacked
        />
      )}
    </main>
  );
}
