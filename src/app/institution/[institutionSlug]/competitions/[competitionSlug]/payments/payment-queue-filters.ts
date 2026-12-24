import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import { chosenRowsText, ROWS_KEY } from "@/lib/pagination/page-size";

export const PAYMENT_QUEUE_PAGE_SIZE = 20;

const PROOF_STATUSES: readonly ManualPaymentProofStatus[] = [
  "pending_review",
  "verified",
  "rejected",
  "voided",
];

export type PaymentQueueFilters = {
  q: string;
  status: ManualPaymentProofStatus | null;
  page: number;
  // The rows a page shows when the address names a choice. A filter change keeps it.
  rows?: string;
};

type SearchParams = Record<string, string | string[] | undefined>;

const firstValue = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value) ?? "";

const isProofStatus = (value: string): value is ManualPaymentProofStatus =>
  (PROOF_STATUSES as readonly string[]).includes(value);

/** Reads Cari, Status and the page from the address. An unknown status or page falls back to all and 1. */
export const readPaymentQueueFilters = (searchParams: SearchParams): PaymentQueueFilters => {
  const status = firstValue(searchParams.status);
  const page = Number.parseInt(firstValue(searchParams.page), 10);
  return {
    q: firstValue(searchParams.q).trim(),
    status: isProofStatus(status) ? status : null,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    rows: chosenRowsText(searchParams[ROWS_KEY]) || undefined,
  };
};

export const hasPaymentQueueFilters = (filters: PaymentQueueFilters): boolean =>
  filters.q !== "" || filters.status !== null;

/** The proofs whose payer name holds the typed text, case ignored, and whose status matches. */
export const filterPaymentProofs = <
  Proof extends { status: ManualPaymentProofStatus; payerName: string },
>(
  proofs: readonly Proof[],
  filters: PaymentQueueFilters,
): Proof[] => {
  const needle = filters.q.toLowerCase();
  return proofs.filter(
    (proof) =>
      (filters.status === null || proof.status === filters.status) &&
      proof.payerName.toLowerCase().includes(needle),
  );
};

/** One page of the filtered proofs. A page past the end shows the last page. */
export const pageOfPaymentProofs = <Proof>(
  proofs: readonly Proof[],
  requestedPage: number,
  pageSize: number = PAYMENT_QUEUE_PAGE_SIZE,
): { items: Proof[]; page: number; totalPages: number } => {
  const totalPages = Math.max(1, Math.ceil(proofs.length / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * pageSize;
  return { items: proofs.slice(start, start + pageSize), page, totalPages };
};

/** The page address under the given filters, keeping the cabang. */
export const paymentQueueHref = (
  path: string,
  cabang: string | null,
  filters: PaymentQueueFilters,
): string => {
  const params = new URLSearchParams();
  if (cabang) params.set("cabang", cabang);
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.rows) params.set(ROWS_KEY, filters.rows);
  if (filters.page > 1) params.set("page", String(filters.page));
  const query = params.toString();
  return query ? `${path}?${query}` : path;
};
