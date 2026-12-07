import { Icon } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";

type DeadlineBarProps = {
  startedAt: string;
  dueAt: string;
  // The moment that decides how much of the time has passed. The caller captures it once.
  now: Date;
};

const progressPercentOf = (startedAt: string, dueAt: string, now: Date): number => {
  const startMilliseconds = new Date(startedAt).getTime();
  const dueMilliseconds = new Date(dueAt).getTime();
  const spanMilliseconds = dueMilliseconds - startMilliseconds;
  if (spanMilliseconds <= 0) return now.getTime() >= dueMilliseconds ? 100 : 0;
  const share = (now.getTime() - startMilliseconds) / spanMilliseconds;
  return Math.round(Math.min(1, Math.max(0, share)) * 100);
};

/** Batas waktu: the start date, an arrow, the due date, and a thin bar of how much time has passed. */
export function DeadlineBar({ startedAt, dueAt, now }: DeadlineBarProps) {
  const progress = progressPercentOf(startedAt, dueAt, now);
  const isPastDue = now.getTime() > new Date(dueAt).getTime();
  return (
    <div className="deadline-bar">
      <p className="deadline-bar-dates">
        <span>
          {"Dibekukan "}
          <strong>
            <LocalDate value={startedAt} format="shortDate" />
          </strong>
        </span>
        <Icon name="arrow-right" />
        <span>
          {"batas keputusan "}
          <strong>
            <LocalDate value={dueAt} format="shortDate" />
          </strong>
        </span>
      </p>
      <div className="deadline-bar-track" aria-hidden="true" data-progress={progress}>
        <div
          className="deadline-bar-fill"
          data-past-due={isPastDue}
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}
