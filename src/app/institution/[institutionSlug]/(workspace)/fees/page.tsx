import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccessError } from "@/server/auth/access-core";
import { requireRolePage } from "@/server/auth/page-guard";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import { loadInstitutionVerificationSummaryBySlug } from "@/server/institution-workspace/institution-service";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";
import type { ReactNode } from "react";
import { PagedTable } from "@/components/dashboard/paged-table";
import {
  EmptyState,
  Feedback,
  HeaderPictureTile,
  TileHeader,
  type TableColumn,
  type TableRowData,
} from "@/components/ui";
import { loadInstitutionFeeStatement, type FeeStatementLine } from "@/server/finance/fee-statement";
import { listFeeRuleConsentsOfInstitution } from "@/server/finance/organiser-fee-consent";
import { describeFeeTerms, formatBasisPoints } from "@/lib/finance/fee-display";
import { formatFeeRuleStartShort } from "@/lib/finance/fee-rule-start";
import { LocalDate } from "@/components/ui/local-date";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { SERVICE_FEE_WORDS, type ServiceFeeWords } from "@/lib/language/words/service-fee-words";
import { readRequestLanguage } from "@/server/language/request-language";

type Props = { params: Promise<{ institutionSlug: string }> };

type StatementWords = ServiceFeeWords["statement"];

const lineColumnsOf = (words: StatementWords): readonly TableColumn[] => [
  { key: "date", header: words.dateColumn, kind: "date" },
  { key: "competition", header: words.competitionColumn, kind: "long" },
  { key: "grossAmount", header: words.registrationFeeColumn, kind: "number" },
  { key: "rate", header: words.rateAtTheTimeColumn, kind: "number" },
  { key: "fee", header: words.serviceFeeColumn, kind: "number" },
];

// A correction carries a Koreksi chip after the competition and its reason on a muted line under it.
const describeCompetition = (line: FeeStatementLine, words: StatementWords): ReactNode => {
  const title = line.competitionTitle ?? "—";
  const isCorrection = line.entryType === "reversed";
  return (
    <>
      <span className="fee-line-name">
        {title}
        {isCorrection ? (
          <span className="status-badge" data-status="neutral">
            {words.correction}
          </span>
        ) : null}
      </span>
      {line.reason ? <p className="fee-line-reason">{line.reason}</p> : null}
    </>
  );
};

// THE RATE AS IT STOOD ON THIS LINE, read from the accrual's own snapshot. Rendering today's rate
// against a historical line would show a figure that was never charged.
const describeRateAtThatTime = (line: FeeStatementLine, language: AppLanguage): string => {
  const rate = formatBasisPoints(line.feeBasisPoints, language);
  if (line.feeFlatAmount <= 0) return rate;
  return `${rate} + ${formatRupiah(line.feeFlatAmount, line.currency, language)}`;
};

// `Math.abs` because the stored amount on a `reversed` row is already negative. Formatting it
// as-is under an explicit "−" prints the sign twice.
const describeServiceFee = (line: FeeStatementLine, language: AppLanguage): ReactNode => {
  const amount = formatRupiah(Math.abs(line.amount), line.currency, language);
  if (line.entryType !== "reversed") return <strong>{amount}</strong>;
  return <strong className="fee-line-correction">{`−${amount}`}</strong>;
};

const acknowledgementColumnsOf = (words: StatementWords): readonly TableColumn[] => [
  { key: "name", header: words.nameColumn, kind: "name", wide: true },
  { key: "rate", header: words.approvedRateColumn, kind: "number" },
  { key: "fee", header: words.approvedForFeeColumn, kind: "number" },
  { key: "approvedAt", header: words.approvedAtColumn, kind: "date" },
];

const feeRuleConsentColumnsOf = (words: StatementWords): readonly TableColumn[] => [
  { key: "rate", header: words.approvedRateColumn, kind: "number" },
  { key: "from", header: words.appliesFromColumn, kind: "date" },
  { key: "approvedAt", header: words.approvedAtColumn, kind: "date" },
];

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const { title, description } = wordsIn(SERVICE_FEE_WORDS, language).statement;
  return { title, description };
}

/**
 * What this institution owes Lombakita, and what it agreed to.
 *
 * THE DIRECTION IS THE WHOLE DESIGN (DEC-0163). Under DEC-0130 the participant's transfer goes
 * straight into this institution's own bank account and the platform never touches it, so the
 * service fee was never withheld from anything. It is billed afterwards. Every line of copy here
 * has to say "owed by you" rather than "held for you", because an organiser who reads this as a
 * balance will sit waiting for a payout that does not exist.
 *
 * NOT AN INVOICE (R8). No due date, no payment instruction, no reversal control: this records what
 * has accrued, and nothing in the product settles it yet. Saying so plainly is better than a
 * surface that looks like a bill and cannot be paid.
 *
 * Gated for owners AND staff, via `requireAdminInstitutionBySlug`, which is owner-or-staff. The same
 * two roles set a price and agree to owe it (DEC-0337), so they read what the institution owes.
 */
export default async function InstitutionFeeStatementPage({ params }: Props) {
  const { institutionSlug } = await params;
  const path = `/institution/${institutionSlug}/fees`;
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

  const summary = await loadInstitutionVerificationSummaryBySlug(institutionSlug);
  const institutionName = summary?.displayName || institutionSlug;
  const logoUrl = await resolveInstitutionMediaUrl(summary?.logoR2Key ?? null);

  const language = await readRequestLanguage();
  const words = wordsIn(SERVICE_FEE_WORDS, language).statement;

  const statement = await loadInstitutionFeeStatement(institutionId, db);
  const currency = statement.currency ?? "IDR";

  const lineRows: TableRowData[] = statement.lines.map((line) => ({
    key: line.accrualId,
    cells: {
      date: <LocalDate value={line.recordedAt} format="shortDateTime" />,
      competition: describeCompetition(line, words),
      grossAmount: formatRupiah(line.grossAmount, line.currency, language),
      rate: describeRateAtThatTime(line, language),
      fee: describeServiceFee(line, language),
    },
  }));

  // An approval has no id of its own, so a row is told apart by its competition and the moment it
  // was approved.
  const acknowledgementRows: TableRowData[] = statement.acknowledgements.map((ack) => ({
    key: `${ack.competitionId}:${ack.acknowledgedAt.toISOString()}`,
    cells: {
      name: ack.competitionTitle,
      rate: formatBasisPoints(ack.feeBasisPoints, language),
      fee: formatRupiah(ack.feeAmount, ack.feeCurrency, language),
      approvedAt: <LocalDate value={ack.acknowledgedAt} format="shortDateTime" />,
    },
  }));

  const feeRuleConsents = await listFeeRuleConsentsOfInstitution(institutionId, db);
  const feeRuleConsentRows: TableRowData[] = feeRuleConsents.map((consent) => ({
    key: consent.feeRuleId,
    cells: {
      rate: describeFeeTerms(
        {
          basisPoints: consent.feeBasisPoints,
          flatAmount: consent.feeFlatAmount,
          minimumFeeAmount: consent.minimumFeeAmount,
          maximumFeeAmount: consent.maximumFeeAmount,
          currency: consent.currency,
        },
        language,
      ),
      from: (
        <time dateTime={consent.effectiveFrom.toISOString()}>
          {formatFeeRuleStartShort(consent.effectiveFrom, language)}
        </time>
      ),
      approvedAt: <LocalDate value={consent.consentedAt} format="shortDateTime" />,
    },
  }));

  const hasCorrections = statement.reversedAmount > 0;

  return (
    <main className="page-shell app-page card-stack-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={logoUrl} motifSeedText={institutionName} />}
        title={words.title}
        backHref={addressInLanguage(language, `/institution/${institutionSlug}`)}
        language={language}
      />

      <Feedback tone="info" lead={words.notWithheldLead}>
        {words.recordOnly}
      </Feedback>

      <section className="brand-band palm-block" aria-labelledby="fee-summary-heading">
        <h2 id="fee-summary-heading">{words.summaryHeading}</h2>
        <dl className="stat-columns">
          <div>
            <dt>{words.totalRecorded}</dt>
            <dd>{formatRupiah(statement.accruedAmount, currency, language)}</dd>
          </div>
          {hasCorrections ? (
            <div>
              <dt>{words.correction}</dt>
              <dd>−{formatRupiah(statement.reversedAmount, currency, language)}</dd>
            </div>
          ) : null}
          <div className={hasCorrections ? "fee-summary-total" : undefined}>
            <dt>{words.notBilledYet}</dt>
            <dd>{formatRupiah(statement.outstandingAmount, currency, language)}</dd>
          </div>
        </dl>
      </section>

      <section className="ui-page-section">
        <div className="page-card-head">
          <h2>{words.linesHeading}</h2>
        </div>
        {statement.lines.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.noLinesTitle}
            description={words.noLinesDescription}
          />
        ) : (
          <PagedTable
            label={words.linesHeading}
            pagingLabel={words.linesPagingName}
            columns={lineColumnsOf(words)}
            rows={lineRows}
          />
        )}
      </section>

      <section className="ui-page-section">
        <div className="page-card-head">
          <h2>{words.rateApprovalsHeading}</h2>
        </div>
        {statement.acknowledgements.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.noRateApprovalsTitle}
            description={words.noRateApprovalsDescription}
          />
        ) : (
          <>
            <p className="muted-copy">{words.rateApprovalsNote}</p>
            <PagedTable
              label={words.rateApprovalsHeading}
              pagingLabel={words.rateApprovalsPagingName}
              columns={acknowledgementColumnsOf(words)}
              rows={acknowledgementRows}
            />
          </>
        )}
      </section>

      <section className="ui-page-section">
        <div className="page-card-head">
          <h2>{words.feeApprovalsHeading}</h2>
        </div>
        {feeRuleConsents.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title={words.noFeeApprovalsTitle}
            description={words.noFeeApprovalsDescription}
          />
        ) : (
          <>
            <p className="muted-copy">{words.feeApprovalsNote}</p>
            <PagedTable
              label={words.feeApprovalsHeading}
              pagingLabel={words.feeApprovalsPagingName}
              columns={feeRuleConsentColumnsOf(words)}
              rows={feeRuleConsentRows}
            />
          </>
        )}
      </section>
    </main>
  );
}
