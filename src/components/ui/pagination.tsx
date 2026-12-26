import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { Icon } from "./icon";
import { IconButton, IconButtonLink } from "./button";

type PaginationBaseProps = {
  page: number;
  totalPages: number;
  // Localized accessible name for the surrounding nav, e.g. "Halaman peserta".
  label: string;
  // The language of the control's own words. A server page hands the language of its request.
  language?: AppLanguage;
};

type PaginationProps = PaginationBaseProps &
  (
    | { hrefFor: (page: number) => string; onPageChange?: never }
    | { onPageChange: (page: number) => void; hrefFor?: never }
  );

// An anchor cannot be disabled, so an unavailable step renders as an inert span that keeps the
// control's footprint and its accessible name rather than disappearing and shifting the row.
function InertStep({ direction, label }: { direction: "previous" | "next"; label: string }) {
  return (
    <span
      className="ui-icon-button"
      data-variant="outline"
      data-size="sm"
      aria-disabled="true"
      aria-label={label}
      title={label}
    >
      <Icon name={direction === "previous" ? "arrow-left" : "arrow-right"} />
    </span>
  );
}

/**
 * The single pagination control for every paged surface. It exists in two modes because the app
 * pages in two ways: server components step through URLs (`hrefFor`) and keep their pending state
 * from the route skeleton, while client components step through local state (`onPageChange`).
 */
export function Pagination({
  page,
  totalPages,
  label,
  language = DEFAULT_APP_LANGUAGE,
  hrefFor,
  onPageChange,
}: PaginationProps) {
  if (totalPages <= 1) return null;

  const words = wordsIn(UI_WORDS, language).pagination;
  const hasPrevious = page > 1;
  const hasNext = page < totalPages;

  return (
    <nav className="pagination" aria-label={label}>
      {hrefFor ? (
        hasPrevious ? (
          <IconButtonLink
            href={hrefFor(page - 1)}
            icon="arrow-left"
            label={words.previousName}
            variant="outline"
          />
        ) : (
          <InertStep direction="previous" label={words.previousName} />
        )
      ) : (
        <IconButton
          icon="arrow-left"
          label={words.previousName}
          variant="outline"
          disabled={!hasPrevious}
          onClick={() => onPageChange?.(page - 1)}
        />
      )}

      <span className="pagination-status data-text">{words.position(page, totalPages)}</span>

      {hrefFor ? (
        hasNext ? (
          <IconButtonLink
            href={hrefFor(page + 1)}
            icon="arrow-right"
            label={words.nextName}
            variant="outline"
          />
        ) : (
          <InertStep direction="next" label={words.nextName} />
        )
      ) : (
        <IconButton
          icon="arrow-right"
          label={words.nextName}
          variant="outline"
          disabled={!hasNext}
          onClick={() => onPageChange?.(page + 1)}
        />
      )}
    </nav>
  );
}
