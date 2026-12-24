import Link from "next/link";
import { requireSelfServicePage } from "@/server/auth/page-guard";
import {
  listSavedCompetitionNames,
  listSavedCompetitions,
  SAVED_PAGE_SIZE,
} from "@/server/saved-competitions/saved-competition-service";
import { SavedControls } from "./saved-controls";
import { hasSavedFilters, readSavedFilters, savedHref } from "./saved-filters";
import { TablePaging } from "@/components/dashboard/table-parts";
import { EmptyState, Icon, PageHeader } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { parsePageParam } from "@/lib/pagination/page-param";
import { redirectPastLastPage } from "@/lib/pagination/past-last-page";
import { PAGE_KEY, keptAddressValues, type PagingAddress } from "@/lib/pagination/paging-address";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import {
  getCompetitionPhaseBadgeStatus,
  getCompetitionPhaseLabel,
} from "@/lib/competitions/competition-phase";

export default async function SavedCompetitionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireSelfServicePage({ callbackPath: "/saved" });

  const params = await searchParams;
  const page = parsePageParam(params[PAGE_KEY]) ?? 1;
  const filters = readSavedFilters(params, SAVED_PAGE_SIZE);

  const [result, names] = await Promise.all([
    listSavedCompetitions(session.user.id, {
      page,
      limit: filters.pageSize,
      text: filters.q || undefined,
      registrationWindow: filters.status || undefined,
    }),
    listSavedCompetitionNames(session.user.id),
  ]);
  const pagingAddress: PagingAddress = {
    path: "/saved",
    kept: keptAddressValues(params, [PAGE_KEY, ROWS_KEY]),
    defaultPageSize: SAVED_PAGE_SIZE,
  };
  redirectPastLastPage(pagingAddress, {
    page,
    total: result.meta.total,
    pageSize: result.meta.limit,
  });
  const isFiltered = hasSavedFilters(filters);
  const hasAnySaved = names.titles.length > 0;
  const firstIndex = (result.meta.page - 1) * result.meta.limit;
  const now = new Date();

  return (
    <main className="page-shell app-page saved-page">
      <PageHeader title="Lomba tersimpan" />

      {hasAnySaved ? (
        <SavedControls filters={filters} names={names} matchCount={result.meta.total} />
      ) : null}

      {result.data.length === 0 && !isFiltered ? (
        <EmptyState
          kind="nothing-yet"
          title="Belum ada lomba tersimpan"
          description="Gunakan tombol simpan di halaman detail lomba untuk mengisi daftar ini."
          action={{ label: "Jelajahi lomba", href: "/competitions" }}
        />
      ) : result.data.length === 0 ? (
        <EmptyState
          kind="no-match"
          title="Tidak ada lomba yang cocok"
          description="Coba kata kunci lain atau pilih status lain."
          action={{
            label: "Bersihkan filter",
            href: savedHref({ ...filters, q: "", status: "" }),
          }}
        />
      ) : (
        <ul className="saved-grid">
          {result.data.map((item) => (
            <li
              key={item.competitionId}
              className="saved-card"
              data-unavailable={item.savedStatus === "unavailable" ? "true" : undefined}
            >
              <span className="saved-card-icon" aria-hidden="true">
                <Icon name="bookmark" size="md" />
              </span>
              <div className="record-row-main">
                <Link
                  href={`/competitions/${item.institutionSlug}/${item.slug}`}
                  className="record-row-title"
                >
                  {item.title}
                </Link>
                <p className="record-meta">{item.institutionName}</p>
                {item.registrationEndAt ? (
                  <p className="record-meta">
                    Batas pendaftaran:{" "}
                    <LocalDate value={item.registrationEndAt} format="shortDate" />
                    {item.registrationEndAt.getTime() < now.getTime() ? (
                      <>
                        {" "}
                        <span
                          className="status-badge"
                          data-status={getCompetitionPhaseBadgeStatus("registration_closed")}
                        >
                          {getCompetitionPhaseLabel("registration_closed")}
                        </span>
                      </>
                    ) : null}
                  </p>
                ) : null}
                {item.savedStatus === "unavailable" ? (
                  <p className="record-note record-note-error">
                    Lomba ini tidak lagi tersedia untuk pendaftaran.
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      <TablePaging
        label="Halaman lomba tersimpan"
        className="card-list-paging"
        firstIndex={firstIndex}
        shownCount={result.data.length}
        total={result.meta.total}
        page={result.meta.page}
        totalPages={result.meta.totalPages}
        pageSize={result.meta.limit}
        address={pagingAddress}
      />
    </main>
  );
}
