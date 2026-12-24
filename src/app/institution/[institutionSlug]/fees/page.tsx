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

type Props = { params: Promise<{ institutionSlug: string }> };

const LINE_COLUMNS: readonly TableColumn[] = [
  { key: "date", header: "Tanggal", kind: "date" },
  { key: "competition", header: "Lomba", kind: "long" },
  { key: "grossAmount", header: "Biaya pendaftaran", kind: "number" },
  { key: "rate", header: "Tarif saat itu", kind: "number" },
  { key: "fee", header: "Biaya layanan", kind: "number" },
];

// A correction carries a Koreksi chip after the competition and its reason on a muted line under it.
const describeCompetition = (line: FeeStatementLine): ReactNode => {
  const title = line.competitionTitle ?? "—";
  const isCorrection = line.entryType === "reversed";
  return (
    <>
      <span className="fee-line-name">
        {title}
        {isCorrection ? (
          <span className="status-badge" data-status="neutral">
            Koreksi
          </span>
        ) : null}
      </span>
      {line.reason ? <p className="fee-line-reason">{line.reason}</p> : null}
    </>
  );
};

// THE RATE AS IT STOOD ON THIS LINE, read from the accrual's own snapshot. Rendering today's rate
// against a historical line would show a figure that was never charged.
const describeRateAtThatTime = (line: FeeStatementLine): string => {
  const rate = formatBasisPoints(line.feeBasisPoints);
  if (line.feeFlatAmount <= 0) return rate;
  return `${rate} + ${formatRupiah(line.feeFlatAmount, line.currency)}`;
};

// `Math.abs` because the stored amount on a `reversed` row is already negative. Formatting it
// as-is under an explicit "−" prints the sign twice.
const describeServiceFee = (line: FeeStatementLine): ReactNode => {
  const amount = formatRupiah(Math.abs(line.amount), line.currency);
  if (line.entryType !== "reversed") return <strong>{amount}</strong>;
  return <strong className="fee-line-correction">{`−${amount}`}</strong>;
};

const ACKNOWLEDGEMENT_COLUMNS: readonly TableColumn[] = [
  { key: "name", header: "Nama", kind: "name", wide: true },
  { key: "rate", header: "Tarif disetujui", kind: "number" },
  { key: "fee", header: "Untuk biaya", kind: "number" },
  { key: "approvedAt", header: "Disetujui", kind: "date" },
];

const FEE_RULE_CONSENT_COLUMNS: readonly TableColumn[] = [
  { key: "rate", header: "Tarif disetujui", kind: "number" },
  { key: "from", header: "Berlaku mulai", kind: "date" },
  { key: "approvedAt", header: "Disetujui", kind: "date" },
];

export const metadata = {
  title: "Biaya layanan tercatat",
  description: "Rincian biaya layanan Lombakita yang tercatat atas lembaga Anda.",
};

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

  const statement = await loadInstitutionFeeStatement(institutionId, db);
  const currency = statement.currency ?? "IDR";

  const lineRows: TableRowData[] = statement.lines.map((line) => ({
    key: line.accrualId,
    cells: {
      date: <LocalDate value={line.recordedAt} format="shortDateTime" />,
      competition: describeCompetition(line),
      grossAmount: formatRupiah(line.grossAmount, line.currency),
      rate: describeRateAtThatTime(line),
      fee: describeServiceFee(line),
    },
  }));

  // An approval has no id of its own, so a row is told apart by its competition and the moment it
  // was approved.
  const acknowledgementRows: TableRowData[] = statement.acknowledgements.map((ack) => ({
    key: `${ack.competitionId}:${ack.acknowledgedAt.toISOString()}`,
    cells: {
      name: ack.competitionTitle,
      rate: formatBasisPoints(ack.feeBasisPoints),
      fee: formatRupiah(ack.feeAmount, ack.feeCurrency),
      approvedAt: <LocalDate value={ack.acknowledgedAt} format="shortDateTime" />,
    },
  }));

  const feeRuleConsents = await listFeeRuleConsentsOfInstitution(institutionId, db);
  const feeRuleConsentRows: TableRowData[] = feeRuleConsents.map((consent) => ({
    key: consent.feeRuleId,
    cells: {
      rate: describeFeeTerms({
        basisPoints: consent.feeBasisPoints,
        flatAmount: consent.feeFlatAmount,
        minimumFeeAmount: consent.minimumFeeAmount,
        maximumFeeAmount: consent.maximumFeeAmount,
        currency: consent.currency,
      }),
      from: (
        <time dateTime={consent.effectiveFrom.toISOString()}>
          {formatFeeRuleStartShort(consent.effectiveFrom)}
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
        title="Biaya layanan tercatat"
        backHref={`/institution/${institutionSlug}`}
      />

      <Feedback tone="info" lead="Biaya layanan tidak dipotong dari transfer peserta.">
        Angka di bawah adalah catatan tagihan, bukan saldo yang kami simpan, dan belum ada penagihan
        yang berjalan.
      </Feedback>

      <section className="brand-band palm-block" aria-labelledby="fee-summary-heading">
        <h2 id="fee-summary-heading">Ringkasan</h2>
        <dl className="stat-columns">
          <div>
            <dt>Total tercatat</dt>
            <dd>{formatRupiah(statement.accruedAmount, currency)}</dd>
          </div>
          {hasCorrections ? (
            <div>
              <dt>Koreksi</dt>
              <dd>−{formatRupiah(statement.reversedAmount, currency)}</dd>
            </div>
          ) : null}
          <div className={hasCorrections ? "fee-summary-total" : undefined}>
            <dt>Belum ditagihkan</dt>
            <dd>{formatRupiah(statement.outstandingAmount, currency)}</dd>
          </div>
        </dl>
      </section>

      <section className="ui-page-section">
        <div className="page-card-head">
          <h2>Rincian</h2>
        </div>
        {statement.lines.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Belum ada biaya layanan"
            description="Tercatat saat Anda memverifikasi pembayaran peserta pertama."
          />
        ) : (
          <PagedTable
            label="Rincian"
            pagingLabel="Halaman rincian biaya layanan"
            columns={LINE_COLUMNS}
            rows={lineRows}
          />
        )}
      </section>

      <section className="ui-page-section">
        <div className="page-card-head">
          <h2>Persetujuan tarif</h2>
        </div>
        {statement.acknowledgements.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Belum ada persetujuan tarif"
            description="Tercatat saat Anda mengaktifkan pendaftaran berbayar pada sebuah lomba."
          />
        ) : (
          <>
            <p className="muted-copy">
              Tarif yang Anda setujui sebelum mengaktifkan pendaftaran berbayar, tersimpan apa
              adanya.
            </p>
            <PagedTable
              label="Persetujuan tarif"
              pagingLabel="Halaman persetujuan tarif"
              columns={ACKNOWLEDGEMENT_COLUMNS}
              rows={acknowledgementRows}
            />
          </>
        )}
      </section>

      <section className="ui-page-section">
        <div className="page-card-head">
          <h2>Persetujuan biaya layanan</h2>
        </div>
        {feeRuleConsents.length === 0 ? (
          <EmptyState
            kind="nothing-yet"
            size="compact"
            title="Belum ada persetujuan biaya layanan"
            description="Tercatat saat Anda menyetujui perubahan biaya layanan Lombakita."
          />
        ) : (
          <>
            <p className="muted-copy">
              Biaya layanan baru yang Anda setujui untuk semua lomba lembaga Anda, tersimpan apa
              adanya.
            </p>
            <PagedTable
              label="Persetujuan biaya layanan"
              pagingLabel="Halaman persetujuan biaya layanan"
              columns={FEE_RULE_CONSENT_COLUMNS}
              rows={feeRuleConsentRows}
            />
          </>
        )}
      </section>
    </main>
  );
}
