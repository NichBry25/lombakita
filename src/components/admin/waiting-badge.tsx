type WaitingBadgeProps = {
  overdue: boolean;
  label: string;
};

/** Lencana menunggu: the waiting or overdue pill of a queue entry. */
export function WaitingBadge({ overdue, label }: WaitingBadgeProps) {
  return (
    <span className="status-badge" data-status={overdue ? "overdue" : "awaiting"}>
      {label}
    </span>
  );
}
