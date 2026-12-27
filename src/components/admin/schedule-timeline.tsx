import { useWords } from "@/components/language/use-words";
import { LocalDate } from "@/components/ui/local-date";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";
import { EmptyValue } from "./empty-value";

type ScheduleStep = {
  label: string;
  // An ISO string, or null while the draft has no date for this step.
  value: string | null;
};

type ScheduleTimelineProps = {
  steps: ScheduleStep[];
  // The moment that decides which steps have passed. The caller captures it once.
  now: Date;
};

const hasPassed = (value: string | null, now: Date): boolean => {
  if (value === null) return false;
  return new Date(value).getTime() <= now.getTime();
};

/** Garis waktu jadwal: one dot per step, filled once its date has passed. */
export function ScheduleTimeline({ steps, now }: ScheduleTimelineProps) {
  const words = useWords(STAFF_FRAME_WORDS).schedule;
  return (
    <ol className="schedule-timeline">
      {steps.map((step) => {
        const passed = hasPassed(step.value, now);
        return (
          <li key={step.label} className="schedule-timeline-step" data-passed={passed}>
            <span className="schedule-timeline-dot" aria-hidden="true" />
            <span className="sr-only">{passed ? words.passedLead : words.upcomingLead}</span>
            <span className="schedule-timeline-label">{step.label}</span>
            <span className="schedule-timeline-date">
              {step.value === null ? (
                <EmptyValue />
              ) : (
                <LocalDate value={step.value} format="shortDateTime" />
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
