"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button, CheckboxField, Panel } from "@/components/ui";
import {
  REPOST_FEE_STATE_OPTIONS,
  REPOST_SOURCE_PLATFORM_OPTIONS,
} from "@/components/reposts/repost-form-options";
import type {
  RepostCategoryValues,
  RepostFeeWaveValues,
  RepostFormValues,
} from "@/components/reposts/repost-form-values";
import {
  CHECK_BADGE_LABEL,
  checkNotesOf,
  checkRowsOf,
  IMAGE_CUT_OFF_LINE,
  joinParts,
  longDateOf,
  type CheckRow,
  type RepostCheckNotes,
} from "@/components/reposts/repost-reading-check-rows";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { formatRupiah } from "@/lib/finance/payment-display";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type { WebsiteSkipReason } from "@/server/reposts/repost-reading-website";

export { joinParts, longDateOf } from "@/components/reposts/repost-reading-check-rows";

type FieldKey = keyof RepostFormValues;

export type ReadingRowDisplay = {
  label: string;
  lines: string[];
  // A link or a contact a reader must open or call to be sure of.
  needsCheck: boolean;
  replacesCurrent: boolean;
};

type ReadingRow = ReadingRowDisplay & { key: FieldKey };

const LINK_FIELDS: readonly FieldKey[] = [
  "organizerWebsiteUrl",
  "originalPostUrl",
  "registrationUrl",
  "guidebookUrl",
];

const DATE_FIELDS: readonly FieldKey[] = [
  "sourceTakenOn",
  "registrationStartDate",
  "eventStartDate",
  "eventEndDate",
  "resultAnnouncementDate",
  "awardingDate",
];

const CATEGORY_KEYS_THAT_ARE_NOT_INPUT: readonly string[] = ["key", "titleEdited", "title"];

const domainOf = (link: string): string | null => {
  try {
    return new URL(link).hostname;
  } catch {
    return null;
  }
};

// A ticked Tidak disebut is something the poster chose, and an unticked one is no input.
const isFilled = (value: unknown): boolean => {
  if (typeof value === "boolean") return value;
  return Array.isArray(value) ? value.length > 0 : value !== "";
};

const categoryHoldsInput = (category: RepostCategoryValues): boolean => {
  if (category.titleEdited && category.title !== "") return true;
  return Object.entries(category).some(
    ([field, value]) => !CATEGORY_KEYS_THAT_ARE_NOT_INPUT.includes(field) && isFilled(value),
  );
};

const fieldHoldsInput = (key: FieldKey, current: RepostFormValues): boolean => {
  if (key === "categories") return current.categories.some(categoryHoldsInput);
  if (key === "contacts") {
    return current.contacts.some((contact) => Object.values(contact).some(isFilled));
  }
  return current[key] !== "";
};

const feeWaveLineOf = (wave: RepostFeeWaveValues): string => {
  const amount = formatRupiah(Number(wave.amount), "IDR");
  if (wave.untilClose) return `${amount} sampai pendaftaran ditutup`;
  if (wave.endsOn !== "") return `${amount} sampai ${longDateOf(wave.endsOn)}`;
  return amount;
};

export const feeOf = (category: RepostCategoryValues): string | null => {
  const stateLabel = REPOST_FEE_STATE_OPTIONS.find((option) => option.value === category.feeState);
  if (category.feeState !== "stated") return stateLabel?.label ?? null;
  if (category.feeWaves.length === 0) return stateLabel?.label ?? null;
  return `Biaya ${category.feeWaves.map(feeWaveLineOf).join(", ")}`;
};

const closeOf = (category: RepostCategoryValues): string | null => {
  if (category.registrationEndDate === "") return null;
  const date = `Ditutup ${longDateOf(category.registrationEndDate)}`;
  return category.registrationEndTime === ""
    ? date
    : `${date} pukul ${category.registrationEndTime}`;
};

const categoryLineOf = (category: RepostCategoryValues): string =>
  joinParts(category.title, closeOf(category), feeOf(category));

const submissionOf = (category: RepostCategoryValues): string | null => {
  if (category.submissionDate === "") return null;
  const label = REPOST_CATEGORY_FIELD_LABELS.submissionDeadline;
  const date = `${label} ${longDateOf(category.submissionDate)}`;
  return category.submissionTime === "" ? date : `${date} pukul ${category.submissionTime}`;
};

const modeOf = (category: RepostCategoryValues): string | null =>
  getCompetitionModeLabel(category.mode) || null;

const prizeOf = (label: string, amount: string): string | null =>
  amount === "" ? null : `${label} ${formatRupiah(Number(amount), "IDR")}`;

const categoryDetailLineOf = (category: RepostCategoryValues): string =>
  joinParts(
    submissionOf(category),
    modeOf(category),
    prizeOf("Total hadiah", category.prizeTotalAmount),
    prizeOf("Hadiah juara 1", category.prizeFirstAmount),
  );

const categoryLinesOf = (category: RepostCategoryValues): string[] => {
  const detailLine = categoryDetailLineOf(category);
  return detailLine === "" ? [categoryLineOf(category)] : [categoryLineOf(category), detailLine];
};

const textLinesOf = (key: FieldKey, text: string): string[] => {
  if (LINK_FIELDS.includes(key)) {
    const domain = domainOf(text);
    return domain === null ? [text] : [`Domain ${domain}`, text];
  }
  if (DATE_FIELDS.includes(key)) return [longDateOf(text)];
  if (key === "sourcePlatform") {
    return [REPOST_SOURCE_PLATFORM_OPTIONS.find((option) => option.value === text)?.label ?? text];
  }
  if (key === "location") return [getCompetitionLocationLabel(text) || text];
  return [text];
};

const rowLabelOf = (key: FieldKey, proposed: Partial<RepostFormValues>): string => {
  if (key === "categories") {
    const cabangCount = proposed.categories?.length;
    return cabangCount === 1
      ? "Detail lomba"
      : `${REPOST_FIELD_LABELS.categories} (${cabangCount})`;
  }
  if (key === "contacts") return `${REPOST_FIELD_LABELS.contacts} (${proposed.contacts?.length})`;
  return REPOST_FIELD_LABELS[key];
};

const rowLinesOf = (key: FieldKey, proposed: Partial<RepostFormValues>): string[] => {
  if (key === "categories") return (proposed.categories ?? []).flatMap(categoryLinesOf);
  if (key === "contacts") {
    return (proposed.contacts ?? []).map((contact) =>
      joinParts(contact.name, contact.roleLabel, contact.phone),
    );
  }
  return textLinesOf(key, String(proposed[key]));
};

const readingRowsOf = (
  proposed: Partial<RepostFormValues>,
  current: RepostFormValues,
): ReadingRow[] =>
  (Object.keys(proposed) as FieldKey[]).map((key) => ({
    key,
    label: rowLabelOf(key, proposed),
    lines: rowLinesOf(key, proposed),
    needsCheck: key === "contacts" || LINK_FIELDS.includes(key),
    replacesCurrent: fieldHoldsInput(key, current),
  }));

// A row the editor has not toggled is checked only while its field is empty, so a value typed
// after the panel opened is never replaced unless the editor ticks that row.
const checkedRowsOf = (
  rows: ReadingRow[],
  toggled: Record<string, boolean>,
): Record<string, boolean> =>
  Object.fromEntries(rows.map((row) => [row.key, toggled[row.key] ?? !row.replacesCurrent]));

const pickCheckedValues = (
  proposed: Partial<RepostFormValues>,
  rows: ReadingRow[],
  checked: Record<string, boolean>,
): Partial<RepostFormValues> => {
  const picked: Record<string, unknown> = {};
  for (const row of rows) {
    if (checked[row.key]) picked[row.key] = proposed[row.key];
  }
  return picked as Partial<RepostFormValues>;
};

export const leftOutImageLineOf = (position: number): string =>
  `Gambar ke-${position + 1} tidak dibaca karena ukurannya terlalu besar.`;

const WEBSITE_SKIP_COPY: Record<WebsiteSkipReason, string> = {
  website_unreachable: "halaman tidak bisa dibuka.",
  website_not_html: "tautan ini bukan halaman web.",
  website_too_large: "halaman terlalu besar.",
  website_no_text: "halaman tidak memuat teks.",
};

/** The line that says why the website page was not read, or null when there is nothing to say. */
export const websiteSkipLineOf = (reason: WebsiteSkipReason | null): string | null =>
  reason === null ? null : `Situs tidak terbaca: ${WEBSITE_SKIP_COPY[reason]}`;

type RepostReadingPanelProps = {
  proposed: Partial<RepostFormValues>;
  currentValues: RepostFormValues;
  // Stored positions, counted from 0, of the poster images the reading left out.
  leftOutImagePositions: number[];
  websiteSkipReason: WebsiteSkipReason | null;
  checks: ReadingCheck[];
  imageCutOff: boolean;
  onUse: (chosen: Partial<RepostFormValues>, notes: RepostCheckNotes) => void;
  onDismiss: () => void;
};

// The values a reading of the post proposes, for the editor to keep or leave out. Nothing reaches
// the form until Pakai is pressed, and nothing is saved by it.
export function RepostReadingPanel({
  proposed,
  currentValues,
  leftOutImagePositions,
  websiteSkipReason,
  checks,
  imageCutOff,
  onUse,
  onDismiss,
}: RepostReadingPanelProps) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rows = readingRowsOf(proposed, currentValues);
  const checkRows = checkRowsOf(checks);
  const hasRowsToTick = rows.length > 0;
  const websiteSkipLine = websiteSkipLineOf(websiteSkipReason);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const checked = checkedRowsOf(rows, toggled);
  const nothingChecked = rows.every((row) => !checked[row.key]);

  const handOverCheckedRows = () => {
    const picked = pickCheckedValues(proposed, rows, checked);
    onUse(picked, checkNotesOf(checks, picked.categories));
  };

  // A passive effect can still be waiting when Abaikan is pressed, and would then take the focus
  // from the Isian AI button, which closing the panel focuses.
  useLayoutEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <Panel className="repost-reading" role="region" aria-labelledby={headingId}>
      <h4 id={headingId} ref={headingRef} tabIndex={-1}>
        Hasil baca postingan
      </h4>
      {hasRowsToTick ? (
        <p className="form-help">
          Isian yang sudah terisi tidak dicentang. Centang untuk menggantinya dengan hasil baca.
        </p>
      ) : null}
      {checkRows.map((row) => (
        <ReadingCheckRowView key={row.key} row={row} />
      ))}
      {rows.map((row) => (
        <ReadingRowView
          key={row.key}
          row={row}
          checked={Boolean(checked[row.key])}
          onChange={(isChecked) => setToggled((current) => ({ ...current, [row.key]: isChecked }))}
        />
      ))}
      {leftOutImagePositions.map((position) => (
        <p className="form-help" key={position}>
          {leftOutImageLineOf(position)}
        </p>
      ))}
      {websiteSkipLine === null ? null : <p className="form-help">{websiteSkipLine}</p>}
      {imageCutOff ? <p className="form-help">{IMAGE_CUT_OFF_LINE}</p> : null}
      <div className="pf-editor-form-actions">
        {hasRowsToTick ? (
          <Button
            type="button"
            size="sm"
            disabled={nothingChecked}
            onClick={handOverCheckedRows}
            aria-describedby={nothingChecked ? `${headingId}-hint` : undefined}
          >
            Pakai
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
          Abaikan
        </Button>
      </div>
      {hasRowsToTick && nothingChecked ? (
        <p className="form-help" id={`${headingId}-hint`}>
          Centang setidaknya satu isian untuk memakainya.
        </p>
      ) : null}
    </Panel>
  );
}

// A check of the reading: what the sources disagree on or leave unstated. It has no checkbox,
// because the reading proposes nothing for it.
export function ReadingCheckRowView({ row }: { row: CheckRow }) {
  return (
    <div className="repost-reading-row">
      <div className="repost-reading-detail">
        <p className="repost-reading-note">{row.label}</p>
        <span className="status-badge" data-status="closing">
          {CHECK_BADGE_LABEL}
        </span>
        <ul className="repost-reading-list">
          {row.lines.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function ReadingRowView({
  row,
  checked,
  onChange,
}: {
  row: ReadingRowDisplay;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const detailId = useId();
  return (
    <div className="repost-reading-row">
      <CheckboxField
        className="pf-editor-check"
        checked={checked}
        aria-describedby={detailId}
        onChange={(event) => onChange(event.target.checked)}
      >
        {row.label}
      </CheckboxField>
      <div className="repost-reading-detail" id={detailId}>
        {row.replacesCurrent ? (
          <p className="repost-reading-note">Mengganti isian sekarang</p>
        ) : null}
        {row.needsCheck ? (
          <span className="status-badge" data-status="closing">
            Perlu dicek
          </span>
        ) : null}
        <ul className="repost-reading-list">
          {row.lines.map((line, index) => (
            <li key={`${index}-${line}`}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
