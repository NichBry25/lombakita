import type { ReactNode } from "react";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";
import { joinClassNames } from "./class-names";
import { Skeleton, SkeletonCard } from "./skeleton";
import { NamedSkeletonMain, type SkeletonName } from "./skeleton-name";

/**
 * Route-level loading skeletons, shaped by what a page *does* rather than by which page it is.
 *
 * Each archetype composes the same layout classes as the real pages it stands in for
 * (`page-heading`, `content-section`, `competition-grid`, `detail-layout`), so the placeholder
 * geometry tracks the live layout instead of drifting from it whenever the page changes.
 *
 * Pick the archetype that matches the page's job: a form page gets `FormPageSkeleton`, a card
 * listing gets `ListPageSkeleton`, and so on.
 */

type PageSkeletonProps = {
  label?: SkeletonName;
  className?: string;
};

function countTo(total: number) {
  return Array.from({ length: total }, (_, index) => index);
}

function SkeletonPage({ label, className, children }: PageSkeletonProps & { children: ReactNode }) {
  return (
    <NamedSkeletonMain
      name={label}
      className={joinClassNames("page-shell app-page skeleton-page", className)}
    >
      {children}
    </NamedSkeletonMain>
  );
}

// What a tile header of the real page has, so the title stays where it is when the page arrives.
type SkeletonTileHeader = {
  backArrow?: boolean;
  subLine?: boolean;
};

// A heading is either a tile header, which has no action button, or a plain heading that may have one.
type SkeletonHeadingProps =
  | { tileHeader: SkeletonTileHeader; withActions?: never }
  | { tileHeader?: undefined; withActions?: boolean };

function SkeletonTileHeading({ backArrow = false, subLine = false }: SkeletonTileHeader) {
  return (
    <header className="tile-header">
      {backArrow ? (
        <div className="ui-icon-button skeleton-back-arrow" data-size="back" aria-hidden="true" />
      ) : null}
      <div className="tile-header-row">
        <Skeleton variant="tile" />
        <div className="skeleton-tile-header-text">
          <Skeleton variant="title" />
          {subLine ? <Skeleton width="wide" /> : null}
        </div>
      </div>
    </header>
  );
}

function SkeletonHeading({ tileHeader, withActions = false }: SkeletonHeadingProps) {
  if (tileHeader) {
    return <SkeletonTileHeading {...tileHeader} />;
  }
  return (
    <header className="page-heading">
      <div className="page-heading-title-row">
        <Skeleton variant="title" />
        {withActions ? (
          <div className="page-heading-icon-action">
            <Skeleton variant="button" />
          </div>
        ) : null}
      </div>
      <Skeleton width="wide" />
    </header>
  );
}

function SkeletonFilterRow({ chips = 3 }: { chips?: number }) {
  return (
    <div className="skeleton-filter-row">
      {countTo(chips).map((index) => (
        <Skeleton key={index} variant="chip" />
      ))}
    </div>
  );
}

function SkeletonTextLines({ lines = 3 }: { lines?: number }) {
  return (
    <div className="stack-xs">
      {countTo(lines).map((index) => (
        <Skeleton key={index} width={index === lines - 1 ? "half" : "full"} />
      ))}
    </div>
  );
}

/** Anything whose job is filling in fields: create, edit, settings, onboarding, upload. */
export function FormPageSkeleton({
  label = loadingNamePairOf("form"),
  className,
  fields = 5,
  tileHeader,
}: PageSkeletonProps & { fields?: number; tileHeader?: SkeletonTileHeader }) {
  return (
    <SkeletonPage label={label} className={className}>
      <SkeletonHeading tileHeader={tileHeader} />
      <section className="content-section">
        {countTo(fields).map((index) => (
          <div key={index} className="stack-xs">
            <Skeleton width="narrow" />
            <Skeleton variant="block" />
          </div>
        ))}
        <div className="skeleton-actions">
          <Skeleton variant="button" />
          <Skeleton variant="button" />
        </div>
      </section>
    </SkeletonPage>
  );
}

/** Card listings: discovery, saved items, competition collections, result collections. */
export function ListPageSkeleton({
  label = loadingNamePairOf("list"),
  className,
  cards = 6,
  withFilters = true,
}: PageSkeletonProps & { cards?: number; withFilters?: boolean }) {
  return (
    <SkeletonPage label={label} className={className}>
      <SkeletonHeading withActions />
      {withFilters ? <SkeletonFilterRow chips={4} /> : null}
      <div className="competition-grid">
        {countTo(cards).map((index) => (
          <SkeletonCard key={index} />
        ))}
      </div>
    </SkeletonPage>
  );
}

/** One subject in depth: a competition, a registration, a profile, a submission. */
export function DetailPageSkeleton({
  label = loadingNamePairOf("detail"),
  className,
  withRail = true,
}: PageSkeletonProps & { withRail?: boolean }) {
  return (
    <SkeletonPage label={label} className={className}>
      <SkeletonHeading withActions />
      <div className={withRail ? "detail-layout" : undefined}>
        <div className="detail-main stack-lg">
          <Skeleton variant="media" />
          <SkeletonTextLines lines={4} />
          <SkeletonTextLines lines={3} />
        </div>
        {withRail ? (
          <aside className="content-section stack-sm">
            <Skeleton variant="chip" />
            <SkeletonTextLines lines={3} />
            <Skeleton variant="button" />
          </aside>
        ) : null}
      </div>
    </SkeletonPage>
  );
}

/** Row-oriented reading: review queues, member lists, participants, audit logs, the inbox. */
export function TablePageSkeleton({
  label = loadingNamePairOf("data"),
  className,
  rows = 6,
  columns = 4,
  withFilters = true,
  tileHeader,
}: PageSkeletonProps & {
  rows?: number;
  columns?: number;
  withFilters?: boolean;
  tileHeader?: SkeletonTileHeader;
}) {
  return (
    <SkeletonPage label={label} className={className}>
      {tileHeader ? <SkeletonHeading tileHeader={tileHeader} /> : <SkeletonHeading withActions />}
      <section className="content-section">
        {withFilters ? <SkeletonFilterRow /> : null}
        <div className="skeleton-table">
          {countTo(rows).map((rowIndex) => (
            <div key={rowIndex} className="skeleton-table-row">
              {countTo(columns).map((columnIndex) => (
                <Skeleton key={columnIndex} />
              ))}
            </div>
          ))}
        </div>
      </section>
    </SkeletonPage>
  );
}

/** Landing surfaces that summarise several areas at once: dashboards and workspace hubs. */
export function DashboardPageSkeleton({
  label = loadingNamePairOf("dashboard"),
  className,
  stats = 3,
  sections = 2,
}: PageSkeletonProps & { stats?: number; sections?: number }) {
  return (
    <SkeletonPage label={label} className={className}>
      <SkeletonHeading withActions />
      <div className="skeleton-stat-grid">
        {countTo(stats).map((index) => (
          <div key={index} className="content-section stack-xs">
            <Skeleton width="narrow" />
            <Skeleton variant="title" />
          </div>
        ))}
      </div>
      {countTo(sections).map((index) => (
        <section key={index} className="content-section stack-sm">
          <Skeleton variant="title" width="narrow" />
          <SkeletonTextLines lines={3} />
        </section>
      ))}
    </SkeletonPage>
  );
}

/** Short single-purpose pages: notices, confirmations, auth interstitials. */
export function PageShellSkeleton({
  label = loadingNamePairOf("page"),
  className,
}: PageSkeletonProps) {
  return (
    <SkeletonPage label={label} className={className}>
      <SkeletonHeading />
      <section className="content-section">
        <SkeletonTextLines lines={3} />
        <Skeleton variant="button" />
      </section>
    </SkeletonPage>
  );
}

/**
 * The sign-in frame: a brand panel beside a card, for the pages that render AuthPageFrame. A form
 * page shows a title, its fields and the submit button; a state page (a confirmation or a notice)
 * shows its icon, two lines and one button.
 */
export function AuthPageSkeleton({
  label = loadingNamePairOf("auth"),
  variant = "form",
  fields = 2,
}: Pick<PageSkeletonProps, "label"> & { variant?: "form" | "state"; fields?: number }) {
  return (
    <NamedSkeletonMain name={label} className="auth-page skeleton-page">
      <section className="auth-card">
        {variant === "state" ? (
          <div className="auth-state">
            <Skeleton variant="avatar" />
            <SkeletonTextLines lines={2} />
            <Skeleton variant="button" />
          </div>
        ) : (
          <div className="auth-form">
            <Skeleton variant="title" />
            {countTo(fields).map((index) => (
              <div key={index} className="stack-xs">
                <Skeleton width="narrow" />
                <Skeleton variant="block" />
              </div>
            ))}
            <Skeleton variant="button" />
          </div>
        )}
      </section>
    </NamedSkeletonMain>
  );
}
