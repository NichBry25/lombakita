"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button, Icon } from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { cabangSummaryRowsOf, type SummaryRow } from "@/components/institution/cabang-summary-rows";
import type { StoredCabang } from "@/components/institution/institution-competition-edit-shell";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_EDITOR_WORDS } from "@/lib/language/words/competition-editor-words";

const ClampedSummaryText = ({ text }: { text: string }) => {
  const textId = useId();
  const textRef = useRef<HTMLDivElement>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const { summary } = useWords(COMPETITION_EDITOR_WORDS);

  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || isExpanded) return;
    const measureOverflow = () => setIsOverflowing(element.scrollHeight > element.clientHeight);
    measureOverflow();
    window.addEventListener("resize", measureOverflow);
    return () => window.removeEventListener("resize", measureOverflow);
  }, [text, isExpanded]);

  return (
    <dd className="data-text summary-long-value">
      <div
        ref={textRef}
        id={textId}
        className="summary-long-text"
        data-expanded={isExpanded ? "true" : "false"}
      >
        {text}
      </div>
      {isOverflowing ? (
        <Button
          variant="link"
          size="sm"
          className="fold-toggle"
          aria-expanded={isExpanded}
          aria-controls={textId}
          onClick={() => setIsExpanded((expanded) => !expanded)}
        >
          {isExpanded ? summary.showLess : summary.showMore}
          <Icon name="chevron-down" size="sm" aria-hidden="true" />
        </Button>
      ) : null}
    </dd>
  );
};

const SummaryValue = ({ row }: { row: SummaryRow }) => {
  const { summary } = useWords(COMPETITION_EDITOR_WORDS);
  if (row.value === "") {
    return (
      <dd>
        <span className="summary-missing" data-required={row.isRequired || undefined}>
          {summary.notFilledIn}
        </span>
      </dd>
    );
  }
  if (row.isLongText) return <ClampedSummaryText text={row.value} />;
  return <dd className={row.keepsLines ? "data-text summary-lines" : "data-text"}>{row.value}</dd>;
};

export const SummaryRowList = ({ rows }: { rows: readonly SummaryRow[] }) => (
  <dl className="edit-summary-rows">
    {rows.map((row) => (
      <div key={row.term}>
        <dt>{row.term}</dt>
        <SummaryValue row={row} />
      </div>
    ))}
  </dl>
);

/** One block for each cabang, in the order of their positions. */
export const CabangSummary = ({ cabang }: { cabang: readonly StoredCabang[] }) => {
  const language = useLanguage();
  const { branchName } = useWords(BRANCH_EDITOR_WORDS);
  const inPositionOrder = [...cabang].sort((first, second) => first.position - second.position);
  return inPositionOrder.map((one, index) => (
    <div key={one.id} className="cabang-summary">
      <h3>{one.title.trim() === "" ? branchName(index + 1) : one.title}</h3>
      <SummaryRowList rows={cabangSummaryRowsOf(one, language)} />
    </div>
  ));
};
