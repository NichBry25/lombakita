"use client";

import { useRouter } from "next/navigation";
import { useTransition, type FormEvent } from "react";
import { Button, FilterDropdown, Icon } from "@/components/ui";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import { PROOF_STATUS_LABELS } from "@/lib/finance/proof-display";
import { paymentQueueHref, type PaymentQueueFilters } from "./payment-queue-filters";

const STATUS_OPTIONS = [
  { value: "all", label: "Semua" },
  ...(Object.keys(PROOF_STATUS_LABELS) as ManualPaymentProofStatus[]).map((status) => ({
    value: status,
    label: PROOF_STATUS_LABELS[status],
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
          Cari peserta
        </label>
        <input
          id="payment-search"
          name="q"
          type="search"
          placeholder="Cari nama peserta…"
          key={filters.q}
          defaultValue={filters.q}
        />
        <Button type="submit" variant="primary" size="sm" loading={isSearching}>
          Cari
        </Button>
      </form>
      <FilterDropdown
        label="Status"
        value={filters.status ?? "all"}
        onChange={(value) =>
          open({ status: value === "all" ? null : (value as ManualPaymentProofStatus) })
        }
        options={STATUS_OPTIONS}
      />
    </div>
  );
}
