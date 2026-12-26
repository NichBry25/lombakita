import { LocalDate } from "@/components/ui/local-date";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import type { UpcomingDeadline } from "@/server/candidate-registrations/deadline-utils";
import { relativeDayPhraseOf } from "./dashboard-dates";

const deadlineTitleOf = (deadline: UpcomingDeadline): string =>
  deadline.cabangTitle !== null
    ? `${deadline.competitionTitle} · ${deadline.cabangTitle}`
    : deadline.competitionTitle;

/** The words for one coming deadline inside a dashboard's opening sentence: what it is and when. */
export function NearestDeadline({
  deadline,
  now,
  language,
}: {
  deadline: UpcomingDeadline;
  now: Date;
  language: AppLanguage;
}) {
  const words = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).overview;
  const what =
    deadline.label === "registration_closes"
      ? words.registrationOfTitleCloses(deadlineTitleOf(deadline))
      : words.eventOfTitleStarts(deadlineTitleOf(deadline));
  const phrase = relativeDayPhraseOf(deadline.date, now, language);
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
