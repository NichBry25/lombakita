"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { useWords } from "@/components/language/use-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { joinClassNames } from "./class-names";
import { Icon } from "./icon";
import { Spinner } from "./spinner";

// name is the first column and takes the title role in a stacked card. text is short plain text.
// long is a description that clamps to two lines. wrap is a reason that shows in full.
export type TableColumnKind =
  | "name"
  | "text"
  | "long"
  | "wrap"
  | "number"
  | "date"
  | "pill"
  | "control";

export type TableColumn = {
  key: string;
  header: string;
  kind?: TableColumnKind;
  // The header of a column that holds only controls is empty to the eye and read out to a screen
  // reader.
  hideHeader?: boolean;
  // The column keeps at least the width of --table-name-min.
  wide?: boolean;
  // end pins the column at the end edge while the other columns scroll under it. Consecutive
  // pinned columns form one group.
  pin?: "end";
  // center centers the header and the content of the column.
  align?: "center";
  // The text of the column never wraps, so the table scrolls sideways instead of breaking it.
  nowrap?: boolean;
  // The rows are ordered by this column. Its header is a button that flips the direction.
  sort?: { direction: "ascending" | "descending"; onToggle: () => void };
  // A control after the header's words, such as the column's filter.
  headerAction?: ReactNode;
};

export type TableRowData = {
  key: string;
  // A cell with no content shows the empty mark, except in a control column where it stays empty.
  cells: Record<string, ReactNode>;
  // The detail band under the row while it is open. A TableExpandToggle in one of the cells opens it.
  band?: ReactNode;
  // Set `open` and `onOpenChange` together when the page has to know that the row opened, for
  // example to load the band first.
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  // A row the page wants noticed, such as one with news the reader has not opened yet.
  highlighted?: boolean;
};

type TableProps = {
  // Names the scroll region (or the table when it is flat).
  label: string;
  columns: readonly TableColumn[];
  rows: readonly TableRowData[];
  // Below 760 px each row becomes a card. For tables whose rows hold controls.
  stacked?: boolean;
  // A table inside a detail band: no frame, no header fill. With stacked it still becomes cards on
  // a phone.
  flat?: boolean;
  // A bar inside the frame under the rows, such as the pagination of the rows.
  footer?: ReactNode;
};

type RowControl = {
  isOpen: boolean;
  toggle: () => void;
  bandId: string;
};

const RowContext = createContext<RowControl | null>(null);

const isEmptyContent = (content: ReactNode): boolean =>
  content === null || content === undefined || content === false || content === "";

const pinnedOffsetVariable = (columnIndex: number): string => `--pin-offset-${columnIndex}`;

const columnAttributes = (column: TableColumn) => ({
  "data-pin": column.pin,
  "data-wide": column.wide ? "true" : undefined,
  "data-align": column.align,
  "data-nowrap": column.nowrap ? "true" : undefined,
});

// A pinned cell sits at the end edge, beside the pinned cells after it. The table carries one
// offset per pinned column and the frame carries the width of the whole group, which the edge fade
// stops short of.
function pinnedCellStyle(column: TableColumn, columnIndex: number): CSSProperties | undefined {
  if (column.pin !== "end") return undefined;
  return { insetInlineEnd: `var(${pinnedOffsetVariable(columnIndex)}, 0)` };
}

function writePinnedOffsets(frame: HTMLElement, table: HTMLElement) {
  const pinnedHeaders = Array.from(
    table.querySelectorAll<HTMLTableCellElement>("thead th[data-pin='end']"),
  );
  let widthAfter = 0;
  for (const header of pinnedHeaders.reverse()) {
    table.style.setProperty(pinnedOffsetVariable(header.cellIndex), `${widthAfter}px`);
    widthAfter += header.getBoundingClientRect().width;
  }
  frame.style.setProperty("--pin-end-width", `${widthAfter}px`);
}

// The frame shows an edge fade while more columns wait on the right and a line on the sticky
// column after the first scroll. The pinned offsets are measured with the same observer. Everything
// is written straight to the DOM, so scrolling re-renders nothing.
function useScrollEdgeCues(
  frameRef: RefObject<HTMLDivElement | null>,
  regionRef: RefObject<HTMLDivElement | null>,
  columns: readonly TableColumn[],
) {
  const updateEdgeCues = useCallback(() => {
    const frame = frameRef.current;
    const region = regionRef.current;
    if (!frame || !region) return;
    const hasScrolled = region.scrollLeft > 0;
    const hasMoreToTheRight = region.scrollLeft + region.clientWidth < region.scrollWidth - 1;
    frame.dataset.scrolled = String(hasScrolled);
    frame.dataset.more = String(hasMoreToTheRight);
  }, [frameRef, regionRef]);

  const measurePinnedColumns = useCallback(() => {
    const frame = frameRef.current;
    const table = regionRef.current?.firstElementChild;
    if (!frame || !(table instanceof HTMLElement)) return;
    writePinnedOffsets(frame, table);
  }, [frameRef, regionRef]);

  useEffect(() => {
    const region = regionRef.current;
    if (!region || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measurePinnedColumns();
      updateEdgeCues();
    });
    observer.observe(region);
    if (region.firstElementChild) observer.observe(region.firstElementChild);
    region
      .querySelectorAll("thead th[data-pin='end']")
      .forEach((header) => observer.observe(header));
    return () => observer.disconnect();
  }, [regionRef, updateEdgeCues, measurePinnedColumns, columns]);

  return updateEdgeCues;
}

function TableEmptyMark() {
  const words = useWords(UI_WORDS).table;

  return (
    <>
      <span aria-hidden="true" className="ui-table-empty">
        —
      </span>
      <span className="sr-only">{words.emptyCellName}</span>
    </>
  );
}

function TableCell({
  column,
  columnIndex,
  content,
}: {
  column: TableColumn;
  columnIndex: number;
  content: ReactNode;
}) {
  const kind = column.kind ?? "text";
  const isEmpty = isEmptyContent(content);
  const cellStyle = pinnedCellStyle(column, columnIndex);

  if (kind === "control") {
    return (
      <td
        data-kind={kind}
        data-label={column.header}
        data-column={column.key}
        data-empty={isEmpty ? "true" : undefined}
        style={cellStyle}
        {...columnAttributes(column)}
      >
        {isEmpty ? null : content}
      </td>
    );
  }

  const clampsText = kind === "long" && typeof content === "string";

  return (
    <td
      data-kind={kind}
      data-label={column.header}
      data-column={column.key}
      data-empty={isEmpty ? "true" : undefined}
      style={cellStyle}
      {...columnAttributes(column)}
    >
      <div className={joinClassNames("ui-table-value", clampsText && "ui-table-clamp")}>
        {isEmpty ? <TableEmptyMark /> : content}
      </div>
    </td>
  );
}

function TableRowView({ columns, row }: { columns: readonly TableColumn[]; row: TableRowData }) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const bandId = useId();
  const isOpen = row.open ?? uncontrolledOpen;

  const toggle = () => {
    const next = !isOpen;
    if (row.open === undefined) setUncontrolledOpen(next);
    row.onOpenChange?.(next);
  };

  return (
    <RowContext.Provider value={{ isOpen, toggle, bandId }}>
      <tr
        data-open={isOpen ? "true" : undefined}
        data-highlighted={row.highlighted ? "true" : undefined}
      >
        {columns.map((column, columnIndex) => (
          <TableCell
            key={column.key}
            column={column}
            columnIndex={columnIndex}
            content={row.cells[column.key]}
          />
        ))}
      </tr>
      {isOpen && row.band !== undefined ? (
        <tr id={bandId} data-band-row="true">
          <td colSpan={columns.length}>
            <div className="ui-table-band">{row.band}</div>
          </td>
        </tr>
      ) : null}
    </RowContext.Provider>
  );
}

/**
 * Tabel: the one table of the site. A page passes the columns and the rows, and the component
 * decides alignment, row height, the scroll cues and the phone layout. The scroll area is a
 * focusable region named after the table.
 */
function SortableHeader({
  column,
}: {
  column: TableColumn & { sort: NonNullable<TableColumn["sort"]> };
}) {
  return (
    <button
      type="button"
      className="ui-table-sort"
      data-direction={column.sort.direction}
      onClick={column.sort.onToggle}
    >
      {column.header}
      <Icon name="arrow-right" size="sm" className="ui-table-sort-arrow" />
    </button>
  );
}

function HeaderContent({ column }: { column: TableColumn }) {
  if (column.hideHeader) return <span className="sr-only">{column.header}</span>;
  if (column.sort) return <SortableHeader column={{ ...column, sort: column.sort }} />;
  if (column.headerAction) {
    return (
      <span className="ui-table-header-with-action">
        {column.header}
        {column.headerAction}
      </span>
    );
  }
  return <>{column.header}</>;
}

export function Table({ label, columns, rows, stacked = false, flat = false, footer }: TableProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const updateEdgeCues = useScrollEdgeCues(frameRef, regionRef, columns);

  const table = (
    <table
      className="ui-table"
      data-flat={flat ? "true" : undefined}
      aria-label={flat ? label : undefined}
    >
      <thead>
        <tr>
          {columns.map((column, columnIndex) => (
            <th
              key={column.key}
              scope="col"
              data-kind={column.kind ?? "text"}
              style={pinnedCellStyle(column, columnIndex)}
              aria-sort={column.sort?.direction}
              {...columnAttributes(column)}
            >
              <HeaderContent column={column} />
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <TableRowView key={row.key} columns={columns} row={row} />
        ))}
      </tbody>
    </table>
  );

  if (flat && stacked) {
    return (
      <div className="ui-table-frame" data-flat="true" data-stacked="true">
        <div className="ui-table-scroll">{table}</div>
      </div>
    );
  }

  if (flat) return table;

  return (
    <div className="ui-table-frame" ref={frameRef} data-stacked={stacked ? "true" : undefined}>
      <div
        className="ui-table-scroll"
        ref={regionRef}
        role="region"
        tabIndex={0}
        aria-label={label}
        onScroll={updateEdgeCues}
      >
        {table}
      </div>
      {footer ? <div className="ui-table-footer">{footer}</div> : null}
    </div>
  );
}

type TableExpandToggleProps = {
  // The words beside the chevron: "Lihat data", or the count of a team row.
  children: ReactNode;
  // Names what opens when the visible words are not enough, such as "Daftar anggota Tim Cakrawala".
  label?: string;
  loading?: boolean;
};

/**
 * Opens the detail band of the row it sits in. The words stay the same when the row is open: the
 * chevron and aria-expanded carry the state.
 */
export function TableExpandToggle({ children, label, loading = false }: TableExpandToggleProps) {
  const row = useContext(RowContext);
  if (!row) throw new Error("TableExpandToggle must sit inside a Table row");

  return (
    <button
      type="button"
      className="ui-table-link ui-table-expand"
      aria-expanded={row.isOpen}
      aria-controls={row.isOpen ? row.bandId : undefined}
      aria-label={label}
      aria-busy={loading || undefined}
      disabled={loading}
      onClick={row.toggle}
    >
      <span>{children}</span>
      {loading ? (
        <Spinner size="sm" />
      ) : (
        <Icon name="chevron-down" size="sm" className="ui-table-chevron" />
      )}
    </button>
  );
}

/**
 * The name of a row as a link. Pass an aria-label that starts with a verb and names the row, since
 * the row as a whole is not a link.
 */
export function TableNameLink({ className, ...linkProps }: ComponentProps<typeof Link>) {
  return <Link {...linkProps} className={joinClassNames("ui-table-link", className)} />;
}

// Text that clamps to two lines. A string in a long column clamps by itself, so this is for
// content that is built from several parts.
export function TableClamp({ children }: { children: ReactNode }) {
  return <span className="ui-table-clamp">{children}</span>;
}

// Every stored key with its value, for a detail band.
export function TableDataList({
  entries,
}: {
  entries: ReadonlyArray<{ key: string; value: string }>;
}) {
  if (entries.length === 0) {
    return (
      <p className="ui-table-band-empty">
        <TableEmptyMark />
      </p>
    );
  }

  return (
    <dl className="ui-table-data-list">
      {entries.map((entry) => (
        <div key={entry.key}>
          <dt>{entry.key}</dt>
          <dd>{entry.value}</dd>
        </div>
      ))}
    </dl>
  );
}
