import { LocalDate } from "@/components/ui/local-date";
import type { UpcomingDeadline } from "@/server/candidate-registrations/deadline-utils";
import { relativeDayPhraseOf } from "./dashboard-dates";

const deadlineTitleOf = (deadline: UpcomingDeadline): string =>
  deadline.cabangTitle !== null
    ? `${deadline.competitionTitle} · ${deadline.cabangTitle}`
    : deadline.competitionTitle;

/** The words for one coming deadline inside a dashboard's opening sentence: what it is and when. */
export function NearestDeadline({ deadline, now }: { deadline: UpcomingDeadline; now: Date }) {
  const what =
    deadline.label === "registration_closes"
      ? `pendaftaran ${deadlineTitleOf(deadline)} tutup`
      : `acara ${deadlineTitleOf(deadline)} dimulai`;
  const phrase = relativeDayPhraseOf(deadline.date, now);
  return (
    <>
      {what}{" "}
      {phrase ? (
        <>
          <mark className="dashboard-summary-when">{phrase}</mark> (
          <LocalDate value={deadline.date} format="dayMonthShort" />)
        </>
      ) : (
        <LocalDate value={deadline.date} format="dayMonthShort" />
      )}
    </>
  );
}
