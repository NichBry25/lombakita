import type { ReactNode } from "react";
import { Card } from "@/components/ui";

type QueueCardProps = {
  title: string;
  // The line under the title.
  meta?: ReactNode;
  // The left column: the facts the decision rests on.
  main: ReactNode;
  // The top of the right column: the status and what the decision does.
  aside: ReactNode;
  // The bottom of the right column: the decision buttons.
  actions: ReactNode;
};

/** Kartu antrean: one queue entry, facts on the left and the decision on the right. */
export function QueueCard({ title, meta, main, aside, actions }: QueueCardProps) {
  return (
    <Card as="li" className="queue-card">
      <div className="queue-card-main">
        <header className="queue-card-header">
          <h2 className="queue-card-title">{title}</h2>
          {meta ? <p className="queue-card-meta">{meta}</p> : null}
        </header>
        {main}
      </div>
      <div className="queue-card-aside">
        <div className="queue-card-aside-content">{aside}</div>
        <div className="queue-card-actions">{actions}</div>
      </div>
    </Card>
  );
}
