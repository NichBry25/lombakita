import Link from "next/link";
import { requireRolePage } from "@/server/auth/page-guard";
import {
  listSavedCompetitionNames,
  listSavedCompetitions,
} from "@/server/saved-competitions/saved-competition-service";
import { SavedControls, SavedPageSize } from "./saved-controls";
import { hasSavedFilters, readSavedFilters, savedHref } from "./saved-filters";
import { EmptyState, Icon, PageHeader, Pagination } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";

export default async function SavedCompetitionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireRolePage("candidate", { callbackPath: "/saved" });

  const params = await searchParams;
  const pageParam = Array.isArray(params.page) ? params.page[0] : params.page;
  const page = pageParam ? Number.parseInt(pageParam, 10) : 1;
  const filters = readSavedFilters(params);

  const [result, names] = await Promise.all([
    listSavedCompetitions(session.user.id, {
      page,
      limit: filters.pageSize,
      text: filters.q || undefined,
      registrationWindow: filters.status || undefined,
    }),
    listSavedCompetitionNames(session.user.id),
  ]);
  const isFiltered = hasSavedFilters(filters);
  const hasAnySaved = names.titles.length > 0;
  const firstShown = (result.meta.page - 1) * result.meta.limit + 1;

  return (
    <main className="page-shell app-page saved-page">
      <PageHeader title="Kompetisi tersimpan" />

      {hasAnySaved ? (
        <SavedControls filters={filters} names={names} matchCount={result.meta.total} />
      ) : null}

      {result.data.length === 0 && !isFiltered ? (
        <EmptyState
          kind="nothing-yet"
          title="Belum ada kompetisi tersimpan"
          description="Gunakan tombol simpan di halaman detail kompetisi untuk mengisi daftar ini."
          action={{ label: "Jelajahi kompetisi", href: "/competitions" }}
        />
      ) : result.data.length === 0 ? (
        <EmptyState
          kind="no-match"
          title="Tidak ada kompetisi yang cocok"
          description="Coba kata kunci lain atau pilih status lain."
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
                    <LocalDate value={item.registrationEndAt} format="longDate" />
                  </p>
                ) : null}
                {item.savedStatus === "unavailable" ? (
                  <p className="record-note record-note-error">
                    Kompetisi ini tidak lagi tersedia untuk pendaftaran.
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {result.meta.total > 0 ? (
        <div className="registration-table-paging saved-paging">
          <span className="record-meta data-text">
            {`${firstShown}–${firstShown + result.data.length - 1} dari ${result.meta.total}`}
          </span>
          <Pagination
            page={result.meta.page}
            totalPages={result.meta.totalPages}
            label="Halaman kompetisi tersimpan"
            hrefFor={(target) => savedHref(filters, target)}
          />
          <SavedPageSize filters={filters} />
        </div>
      ) : null}
    </main>
  );
}
