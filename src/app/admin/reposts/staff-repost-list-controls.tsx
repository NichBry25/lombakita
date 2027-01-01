"use client";

import { useRouter } from "next/navigation";
import { useTransition, type FormEvent } from "react";
import { SEARCH_TEXT_MAX_LENGTH } from "@/app/competitions/search-params";
import { useWords } from "@/components/language/use-words";
import { Button, FilterDropdown, Icon } from "@/components/ui";
import {
  REPOST_LIST_WORDS,
  type RepostListStatusKey,
} from "@/lib/language/words/repost-list-words";
import { STAFF_REPOST_LIST_WORDS } from "@/lib/language/words/staff-repost-list-words";
import type { StaffRepostListView } from "@/server/reposts/repost-staff-list-query";
import {
  ORIGIN_ADDRESS_VALUES,
  STAFF_REPOST_LIST_PATHS,
  STATUS_ADDRESS_VALUES,
  staffRepostListEntriesBesideText,
  staffRepostListHref,
  type StaffRepostListFilters,
} from "./staff-repost-list-filters";

const STATUSES = Object.keys(STATUS_ADDRESS_VALUES) as RepostListStatusKey[];
const ORIGINS = Object.keys(ORIGIN_ADDRESS_VALUES) as (keyof typeof ORIGIN_ADDRESS_VALUES)[];

/**
 * Cari over a view of the staff repost list, with Status and Asal over the whole list. Each change
 * opens the first page.
 */
export function StaffRepostListControls({
  view,
  filters,
}: {
  view: StaffRepostListView;
  filters: StaffRepostListFilters;
}) {
  const router = useRouter();
  const words = useWords(STAFF_REPOST_LIST_WORDS);
  const { statuses } = useWords(REPOST_LIST_WORDS);
  const [isOpening, startOpening] = useTransition();

  const open = (change: Partial<StaffRepostListFilters>) =>
    startOpening(() => router.push(staffRepostListHref(view, { ...filters, ...change })));

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("q") ?? "").trim();
    open({ q: typed });
  };

  const statusOptions = [
    { value: "", label: words.statusFilter.all },
    ...STATUSES.map((status) => ({ value: status, label: statuses[status] })),
  ];
  const originOptions = [
    { value: "", label: words.originFilter.all },
    ...ORIGINS.map((origin) => ({ value: origin, label: words.originFilter.origins[origin] })),
  ];

  return (
    <div className="queue-toolbar">
      <form
        className="listing-search queue-search"
        role="search"
        action={STAFF_REPOST_LIST_PATHS[view]}
        onSubmit={search}
      >
        <Icon name="search" />
        <label className="sr-only" htmlFor="staff-repost-search">
          {words.search.label}
        </label>
        <input
          id="staff-repost-search"
          name="q"
          type="search"
          maxLength={SEARCH_TEXT_MAX_LENGTH}
          placeholder={words.search.placeholder}
          key={filters.q}
          defaultValue={filters.q}
        />
        {staffRepostListEntriesBesideText(filters).map(([key, value]) => (
          <input key={key} type="hidden" name={key} value={value} />
        ))}
        <Button type="submit" variant="primary" size="sm" loading={isOpening}>
          {words.search.button}
        </Button>
      </form>
      {view === "all" ? (
        <>
          <FilterDropdown
            label={words.statusFilter.name}
            value={filters.status}
            onChange={(value) => open({ status: value as StaffRepostListFilters["status"] })}
            options={statusOptions}
            align="end"
          />
          <FilterDropdown
            label={words.originFilter.name}
            value={filters.origin}
            onChange={(value) => open({ origin: value as StaffRepostListFilters["origin"] })}
            options={originOptions}
            align="end"
          />
        </>
      ) : null}
    </div>
  );
}
