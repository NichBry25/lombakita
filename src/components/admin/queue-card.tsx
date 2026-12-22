import type { ReactNode } from "react";
import Link from "next/link";
import { Card } from "@/components/ui";

type QueueCardProps = {
  title: string;
  // Where the title leads, for a title whose page the staff member can open.
  titleHref?: string;
  // The line under the title.
  meta?: ReactNode;
  // A plain line under the meta line, for a fact about the title that is not part of the meta.
  titleNote?: ReactNode;
  // The top right of the header: the facts or dates that belong to the title.
  headerAside?: ReactNode;
  // The body between the header and the footer.
  main?: ReactNode;
  // The left of the footer: the status pill and its line.
  status?: ReactNode;
  // The right of the footer: the decision buttons, the primary one last. With neither status nor
  // actions the card has no footer.
  actions?: ReactNode;
  // On a phone the status shows under the meta line, above the body, and not in the footer. The
  // desktop footer keeps it.
  statusUnderMetaOnPhone?: boolean;
  // A queue draws its cards as list items. A card that stands alone is a section.
  as?: "li" | "section";
};

/** Kartu antrean: one queue entry as a header, a body and a footer bar with the decision. */
export function QueueCard({
  title,
  titleHref,
  meta,
  titleNote,
  headerAside,
  main,
  status: statusSlot,
  actions,
  statusUnderMetaOnPhone = false,
  as = "li",
}: QueueCardProps) {
  const hasFooter = Boolean(statusSlot) || Boolean(actions);
  const showsStatusUnderMeta = statusUnderMetaOnPhone && Boolean(statusSlot);
  const cardClassName = showsStatusUnderMeta ? "queue-card queue-card-status-first" : "queue-card";
  const footerStatusClassName = showsStatusUnderMeta
    ? "queue-card-status queue-card-status-in-footer"
    : "queue-card-status";
  return (
    <Card as={as} className={cardClassName}>
      <header className="queue-card-header">
        <div className="queue-card-title-block">
          <h2 className="queue-card-title">
            {titleHref ? <Link href={titleHref}>{title}</Link> : title}
          </h2>
          {meta ? <p className="queue-card-meta">{meta}</p> : null}
          {titleNote ? <p className="queue-card-note">{titleNote}</p> : null}
          {showsStatusUnderMeta ? (
            <div className="queue-card-status queue-card-status-under-meta">{statusSlot}</div>
          ) : null}
        </div>
        {headerAside ? <div className="queue-card-header-aside">{headerAside}</div> : null}
      </header>
      {main ? <div className="queue-card-main">{main}</div> : null}
      {hasFooter ? (
        <footer className="queue-card-footer">
          <div className={footerStatusClassName}>{statusSlot}</div>
          <div className="queue-card-actions">{actions}</div>
        </footer>
      ) : null}
    </Card>
  );
}
