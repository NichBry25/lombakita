"use client";

import { useRouter } from "next/navigation";
import { useTransition, type FormEvent } from "react";
import { Button, FilterDropdown, Icon, SideScrollRow } from "@/components/ui";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { REVIEW_STATUS_LABELS, REVIEW_STATUS_ORDER } from "./review-status-labels";

type FilterValues = {
  cabang: string | null;
  status: string;
  type: string;
  payment: string;
  documents: string;
  reviewStatus: string;
  q: string;
  // The rows a page shows, "" when the address names none. A filter change keeps it.
  rows: string;
};

type Props = FilterValues & {
  path: string;
  cabangIsPaid: boolean;
  // The Dokumen and Catatan filters, which a host who holds an entry does not get.
  offersJudgingFilters: boolean;
};

const PARAMETER_NAMES: ReadonlyArray<readonly [keyof FilterValues, string]> = [
  ["cabang", "cabang"],
  ["status", "status"],
  ["type", "type"],
  ["payment", "bayar"],
  ["documents", "dokumen"],
  ["reviewStatus", "catatan"],
  ["q", "q"],
  ["rows", ROWS_KEY],
];

const keptParameters = (values: FilterValues): Array<[string, string]> =>
  PARAMETER_NAMES.flatMap(([key, name]): Array<[string, string]> => {
    const value = values[key];
    if (value === null || value === "" || value === "all") return [];
    return [[name, value]];
  });

export function ParticipantsFilterForm({
  path,
  cabang,
  status,
  type,
  q,
  payment,
  documents,
  reviewStatus,
  rows,
  cabangIsPaid,
  offersJudgingFilters,
}: Props) {
  const router = useRouter();
  const [isSearching, startSearching] = useTransition();
  const current: FilterValues = { cabang, status, type, payment, documents, reviewStatus, q, rows };

  const hrefFor = (values: FilterValues): string => {
    const params = new URLSearchParams(keptParameters(values));
    const qs = params.toString();
    return qs ? `${path}?${qs}` : path;
  };

  // A filter change keeps the scroll position: the toolbar sits under the summary block, and
  // jumping to the top would move the list the organizer is working on out of view.
  const push = (changes: Partial<FilterValues>) => {
    router.push(hrefFor({ ...current, ...changes }), { scroll: false });
  };

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitted = new FormData(event.currentTarget);
    const term = String(submitted.get("q") ?? "").trim();
    startSearching(() => {
      push({ q: term });
    });
  };

  const keptWithoutSearch = keptParameters({ ...current, q: "" });

  return (
    <div className="participant-filter-toolbar">
      <form
        className="listing-search participant-search"
        role="search"
        action={path}
        onSubmit={handleSearch}
      >
        <Icon name="search" />
        <label className="sr-only" htmlFor="participant-search">
          Cari peserta
        </label>
        <input
          id="participant-search"
          name="q"
          type="search"
          placeholder="Cari nama peserta atau tim…"
          // Keyed on the applied term so a navigation resets the box to what the server actually
          // searched for, while typing between submits stays untouched.
          key={q}
          defaultValue={q}
          aria-label="Cari peserta"
        />
        {keptWithoutSearch.map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <Button type="submit" variant="primary" size="sm" loading={isSearching}>
          Cari
        </Button>
      </form>
      <SideScrollRow className="participant-filter-row">
        <FilterDropdown
          label="Status"
          value={status}
          onChange={(value) => push({ status: value })}
          options={[
            { value: "all", label: "Semua" },
            { value: "confirmed", label: "Dikonfirmasi" },
            { value: "cancelled", label: "Dibatalkan" },
          ]}
        />
        <FilterDropdown
          label="Tipe"
          value={type}
          onChange={(value) => push({ type: value })}
          options={[
            { value: "all", label: "Semua" },
            { value: "individual", label: "Individu" },
            { value: "team", label: "Tim" },
          ]}
        />
        {cabangIsPaid ? (
          <FilterDropdown
            label="Pembayaran"
            value={payment}
            onChange={(value) => push({ payment: value })}
            options={[
              { value: "all", label: "Semua" },
              { value: "paid", label: "Sudah bayar" },
              { value: "unpaid", label: "Belum bayar" },
            ]}
          />
        ) : null}
        {offersJudgingFilters ? (
          <>
            <FilterDropdown
              label="Dokumen"
              value={documents}
              onChange={(value) => push({ documents: value })}
              options={[
                { value: "all", label: "Semua" },
                { value: "missing", label: "Dokumen kurang" },
              ]}
            />
            <FilterDropdown
              label="Catatan"
              value={reviewStatus}
              onChange={(value) => push({ reviewStatus: value })}
              options={[
                { value: "all", label: "Semua" },
                ...REVIEW_STATUS_ORDER.map((value) => ({
                  value,
                  label: REVIEW_STATUS_LABELS[value],
                })),
              ]}
            />
          </>
        ) : null}
      </SideScrollRow>
    </div>
  );
}
