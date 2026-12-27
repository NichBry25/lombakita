import { useWords } from "@/components/language/use-words";
import { Icon } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";

type DeadlineDatesProps = {
  startedAt: string;
  dueAt: string;
};

type DeadlineBarProps = DeadlineDatesProps & {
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

/** Tanggal batas waktu: the start date, an arrow and the due date. */
export function DeadlineDates({ startedAt, dueAt }: DeadlineDatesProps) {
  const words = useWords(STAFF_FRAME_WORDS).deadline;
  return (
    <p className="deadline-bar-dates">
      <span>
        {words.frozenLead}
        <strong>
          <LocalDate value={startedAt} format="shortDate" />
        </strong>
      </span>
      <Icon name="arrow-right" />
      <span>
        {words.decisionDueLead}
        <strong>
          <LocalDate value={dueAt} format="shortDate" />
        </strong>
      </span>
    </p>
  );
}

/** Bilah batas waktu: a thin bar of how much of the time has passed. */
export function DeadlineProgressBar({ startedAt, dueAt, now }: DeadlineBarProps) {
  const progress = progressPercentOf(startedAt, dueAt, now);
  const isPastDue = now.getTime() > new Date(dueAt).getTime();
  return (
    <div className="deadline-bar-track" aria-hidden="true" data-progress={progress}>
      <div
        className="deadline-bar-fill"
        data-past-due={isPastDue}
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

/** Batas waktu: the dates and the bar together. */
export function DeadlineBar({ startedAt, dueAt, now }: DeadlineBarProps) {
  return (
    <div className="deadline-bar">
      <DeadlineDates startedAt={startedAt} dueAt={dueAt} />
      <DeadlineProgressBar startedAt={startedAt} dueAt={dueAt} now={now} />
    </div>
  );
}
