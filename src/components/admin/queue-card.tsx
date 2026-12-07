import type { ReactNode } from "react";
import { Card } from "@/components/ui";

type QueueCardProps = {
  title: string;
  subtitle?: string;
  // The left column: the facts the decision rests on.
  main: ReactNode;
  // The right column: the status and the decision.
  aside: ReactNode;
};

/** Kartu antrean: one queue entry, facts on the left and the decision on the right. */
export function QueueCard({ title, subtitle, main, aside }: QueueCardProps) {
  return (
    <Card as="li" className="queue-card">
      <div className="queue-card-main">
        <header className="queue-card-header">
          <h2>{title}</h2>
          {subtitle ? <p className="muted-copy">{subtitle}</p> : null}
        </header>
        {main}
      </div>
      <div className="queue-card-aside">{aside}</div>
    </Card>
  );
}
