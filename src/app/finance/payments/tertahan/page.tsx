import type { Metadata } from "next";
import { TablePaging } from "@/components/dashboard/table-parts";
import { ButtonLink, PageHeader } from "@/components/ui";
import { parsePageParam } from "@/lib/pagination/page-param";
import { chosenRowsText, pageCountOf, pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { wordsIn } from "@/lib/language/words";
import { PAYMENT_HOLD_WORDS } from "@/lib/language/words/payment-hold-words";
import { keptAddressValues, PAGE_KEY, type PagingAddress } from "@/lib/pagination/paging-address";
import {
  countOpsBarredProofs,
  countOpsBlockedCompetitions,
  loadOpsBarredProofs,
  loadOpsBlockedCompetitions,
  OPS_LIST_PAGE_SIZE,
} from "@/server/finance/ops-payment-review";
import { heldPaymentsHref } from "./held-payments-href";
import { OpsPaymentActions } from "./ops-payment-actions";
import { OpsPaymentSearch } from "./ops-payment-search";
import { requireRolePage } from "@/server/auth/page-guard";
import { readRequestLanguage } from "@/server/language/request-language";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(PAYMENT_HOLD_WORDS, language).page;
  return { title: words.title, description: words.metadataDescription };
}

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

const BLOCKED_KEYS = { pageKey: PAGE_KEY, rowsKey: ROWS_KEY } as const;
const BARRED_KEYS = { pageKey: "barredPage", rowsKey: "barredBaris" } as const;
const TERTAHAN_PATH = "/finance/payments/tertahan";

export default async function FinanceHeldPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<PaymentsSearchParams>;
}) {
  await requireRolePage("finance_ops", { callbackPath: "/finance/payments/tertahan" });

  const params = await searchParams;
  const query = (params.q ?? "").trim();
  const blockedPage = parsePageParam(params[BLOCKED_KEYS.pageKey]) ?? 1;
  const barredPage = parsePageParam(params[BARRED_KEYS.pageKey]) ?? 1;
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
  // Each list steps through its own pages and rows, and keeps the other list's and the search.
  const addressOf = (keys: { pageKey: string; rowsKey: string }): PagingAddress => ({
    path: TERTAHAN_PATH,
    kept: keptAddressValues(params, [keys.pageKey, keys.rowsKey]),
    defaultPageSize: OPS_LIST_PAGE_SIZE,
    ...keys,
  });
  redirectPastLastPage(addressOf(BLOCKED_KEYS), {
    page: blockedPage,
    total: foundBlocked.competitions,
    pageSize: blockedPageSize,
  });
  redirectPastLastPage(addressOf(BARRED_KEYS), {
    page: barredPage,
    total: foundBarred,
    pageSize: barredPageSize,
  });
  const proofCount = allBlocked.proofs;
  const chosenRows = [BLOCKED_KEYS.rowsKey, BARRED_KEYS.rowsKey].flatMap((key) => {
    const text = chosenRowsText(params[key]);
    return text ? [[key, text] as const] : [];
  });
  const clearSearchHref = heldPaymentsHref("", chosenRows);
  const language = await readRequestLanguage();
  const words = wordsIn(PAYMENT_HOLD_WORDS, language).page;

  return (
    <main className="page-shell app-page admin-page">
      <PageHeader
        title={words.title}
        className="ops-payment-heading"
        titleMark={
          proofCount > 0 || allBarred > 0 ? (
            <>
              {proofCount > 0 ? (
                <span className="status-badge data-text">{words.proofCount(proofCount)}</span>
              ) : null}
              {allBarred > 0 ? (
                <span className="status-badge data-text">{words.barredCount(allBarred)}</span>
              ) : null}
            </>
          ) : null
        }
      />

      {proofCount > 0 || allBarred > 0 ? (
        <OpsPaymentSearch query={query} chosenRows={chosenRows} />
      ) : null}

      {query === "" ? null : (
        <p className="search-result-line" role="status">
          {words.matchLine(foundBlocked.competitions, foundBarred, query)}
          <ButtonLink variant="link" size="sm" href={clearSearchHref}>
            {words.showAll}
          </ButtonLink>
        </p>
      )}

      <OpsPaymentActions
        searchedFor={query === "" ? null : query}
        clearSearchHref={clearSearchHref}
        blockedPager={
          <TablePaging
            label={words.blockedPagingName}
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
            label={words.barredPagingName}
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
