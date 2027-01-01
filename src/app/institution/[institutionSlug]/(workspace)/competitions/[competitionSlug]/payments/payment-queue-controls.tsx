"use client";

import { useRouter } from "next/navigation";
import { useTransition, type FormEvent } from "react";
import { Button, FilterDropdown, Icon } from "@/components/ui";
import { useWords } from "@/components/language/use-words";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import { PROOF_CHECK_WORDS, type ProofCheckWords } from "@/lib/language/words/proof-check-words";
import { paymentQueueHref, type PaymentQueueFilters } from "./payment-queue-filters";

const statusOptionsOf = (words: ProofCheckWords) => [
  { value: "all", label: words.allStatuses },
  ...(Object.keys(words.statuses) as ManualPaymentProofStatus[]).map((status) => ({
    value: status,
    label: words.statuses[status],
  })),
];

/** Cari by participant name and Status over the payment proofs. Each change opens the first page. */
export function PaymentQueueControls({
  path,
  cabang,
  filters,
}: {
  path: string;
  cabang: string | null;
  filters: PaymentQueueFilters;
}) {
  const router = useRouter();
  const words = useWords(PROOF_CHECK_WORDS);
  const [isSearching, startSearching] = useTransition();

  const open = (change: Partial<PaymentQueueFilters>) =>
    router.push(paymentQueueHref(path, cabang, { ...filters, ...change, page: 1 }));

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    startSearching(() => open({ q: typed }));
  };

  return (
    <div className="queue-toolbar">
      <form className="listing-search queue-search" role="search" action={path} onSubmit={search}>
        <Icon name="search" />
        <label className="sr-only" htmlFor="payment-search">
          {words.searchLabel}
        </label>
        <input
          id="payment-search"
          name="q"
          type="search"
          placeholder={words.searchPlaceholder}
          key={filters.q}
          defaultValue={filters.q}
        />
        <Button type="submit" variant="primary" size="sm" loading={isSearching}>
          {words.searchButton}
        </Button>
      </form>
      <FilterDropdown
        label={words.statusFilterLabel}
        value={filters.status ?? "all"}
        onChange={(value) =>
          open({ status: value === "all" ? null : (value as ManualPaymentProofStatus) })
        }
        options={statusOptionsOf(words)}
        align="end"
      />
    </div>
  );
}
