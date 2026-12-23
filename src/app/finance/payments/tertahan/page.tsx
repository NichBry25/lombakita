import { TablePaging } from "@/components/dashboard/table-parts";
import { ButtonLink, PageHeader } from "@/components/ui";
import { pageSizeOf } from "@/lib/pagination/page-size";
import { keptAddressValues, type PagingAddress } from "@/lib/pagination/paging-address";
import {
  countOpsBarredProofs,
  countOpsBlockedCompetitions,
  loadOpsBarredProofs,
  loadOpsBlockedCompetitions,
  OPS_LIST_PAGE_SIZE,
} from "@/server/finance/ops-payment-review";
import { OpsPaymentActions } from "./ops-payment-actions";
import { OpsPaymentSearch } from "./ops-payment-search";
import { requireRolePage } from "@/server/auth/page-guard";

export const metadata = {
  title: "Pembayaran tertahan",
  description: "Batalkan bukti transfer yang menahan lomba atau menghalangi pengiriman ulang.",
};

/**
 * The DEC-0132 escape hatch, made findable.
 *
 * The void here is the only way to release a transfer no organiser will rule on, so a guard stricter
 * than finance_ops would not harden the product, it would leave the organiser permanently stuck
 * behind the block that exists to protect their candidates.
 *
 * The lists are the affected sets themselves, and the search narrows them by name. An operator
 * answering a support request knows the competition or the payer by name, not by id, and a hatch
 * that requires knowing an id is a hatch only its author can open.
 *
 * TWO POPULATIONS ARE STRANDED BY THIS LANE, and both are read here. A competition held open by an
 * in-flight transfer cannot be withdrawn; a payer the organiser barred from resubmitting cannot move
 * at all. The second holds no competition open, so it can never appear in the first list. The void
 * is the only control on this page, and it releases both.
 */
type PaymentsSearchParams = {
  q?: string;
  page?: string;
  baris?: string;
  barredPage?: string;
  barredBaris?: string;
};

const BLOCKED_KEYS = { pageKey: "page", rowsKey: "baris" } as const;
const BARRED_KEYS = { pageKey: "barredPage", rowsKey: "barredBaris" } as const;
const TERTAHAN_PATH = "/finance/payments/tertahan";

const pageNumberOf = (value: string | undefined): number => {
  const page = Number.parseInt(value ?? "1", 10);
  return Number.isNaN(page) || page < 1 ? 1 : page;
};

const pageCountOf = (total: number, pageSize: number): number => Math.ceil(total / pageSize);

export default async function FinanceHeldPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<PaymentsSearchParams>;
}) {
  await requireRolePage("finance_ops", { callbackPath: "/finance/payments/tertahan" });

  const params = await searchParams;
  const query = (params.q ?? "").trim();
  const blockedPage = pageNumberOf(params.page);
  const barredPage = pageNumberOf(params.barredPage);
  const blockedPageSize = pageSizeOf(params[BLOCKED_KEYS.rowsKey], OPS_LIST_PAGE_SIZE);
  const barredPageSize = pageSizeOf(params[BARRED_KEYS.rowsKey], OPS_LIST_PAGE_SIZE);
  const [competitions, barredProofs, allBlocked, allBarred, foundBlocked, foundBarred] =
    await Promise.all([
      loadOpsBlockedCompetitions(undefined, {
        query,
        page: blockedPage,
        pageSize: blockedPageSize,
      }),
      loadOpsBarredProofs(undefined, { query, page: barredPage, pageSize: barredPageSize }),
      countOpsBlockedCompetitions(),
      countOpsBarredProofs(),
      countOpsBlockedCompetitions({ query }),
      countOpsBarredProofs({ query }),
    ]);
  const proofCount = allBlocked.proofs;
  // Each list steps through its own pages and rows, and keeps the other list's and the search.
  const addressOf = (keys: { pageKey: string; rowsKey: string }): PagingAddress => ({
    path: TERTAHAN_PATH,
    kept: keptAddressValues(params, [keys.pageKey, keys.rowsKey]),
    defaultPageSize: OPS_LIST_PAGE_SIZE,
    ...keys,
  });

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title="Pembayaran tertahan"
        className="ops-payment-heading"
        titleMark={
          proofCount > 0 || allBarred > 0 ? (
            <>
              {proofCount > 0 ? (
                <span className="status-badge data-text">{`${proofCount} bukti transfer`}</span>
              ) : null}
              {allBarred > 0 ? (
                <span className="status-badge data-text">{`${allBarred} peserta terhalang`}</span>
              ) : null}
            </>
          ) : null
        }
      />

      {proofCount > 0 || allBarred > 0 ? <OpsPaymentSearch query={query} /> : null}

      {query === "" ? null : (
        <p className="search-result-line" role="status">
          {`${foundBlocked.competitions} lomba tertahan dan ${foundBarred} peserta terhalang untuk “${query}”`}
          <ButtonLink variant="link" size="sm" href="/finance/payments/tertahan">
            Tampilkan semua
          </ButtonLink>
        </p>
      )}

      <OpsPaymentActions
        searchedFor={query === "" ? null : query}
        blockedPager={
          <TablePaging
            label="Halaman lomba tertahan"
            className="card-list-paging"
            firstIndex={(blockedPage - 1) * blockedPageSize}
            shownCount={competitions.length}
            total={foundBlocked.competitions}
            page={blockedPage}
            totalPages={pageCountOf(foundBlocked.competitions, blockedPageSize)}
            pageSize={blockedPageSize}
            address={addressOf(BLOCKED_KEYS)}
          />
        }
        barredPager={
          <TablePaging
            label="Halaman peserta terhalang"
            className="card-list-paging"
            firstIndex={(barredPage - 1) * barredPageSize}
            shownCount={barredProofs.length}
            total={foundBarred}
            page={barredPage}
            totalPages={pageCountOf(foundBarred, barredPageSize)}
            pageSize={barredPageSize}
            address={addressOf(BARRED_KEYS)}
          />
        }
        competitions={competitions.map((competition) => ({
          competitionId: competition.competitionId,
          title: competition.title,
          institutionName: competition.institutionName,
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
          institutionName: proof.institutionName,
          institutionSlug: proof.institutionSlug,
        }))}
      />
    </main>
  );
}
