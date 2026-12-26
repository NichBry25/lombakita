import type { ParticipantRecord } from "@/server/participants/participant-service";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PARTICIPANT_LIST_WORDS } from "@/lib/language/words/participant-list-words";
import { TEAM_CARD_WORDS } from "@/lib/language/words/team-card-words";

// The detail band of a team row: joined members, then the teammates who have not joined. An invite
// to an email without an account carries no address, so none can be shown.
export function ParticipantTeamMembers({
  team,
  language,
}: {
  team: NonNullable<ParticipantRecord["team"]>;
  language: AppLanguage;
}) {
  const words = wordsIn(PARTICIPANT_LIST_WORDS, language).teamMembers;
  const deletedAccountLabel = wordsIn(TEAM_CARD_WORDS, language).deletedAccount;
  return (
    <ul className="ui-table-member-list">
      {team.members.map((m) => (
        <li key={m.userId}>
          {m.accountDeleted ? deletedAccountLabel : (m.displayName ?? m.username)}
          {m.isCaptain ? words.captainSuffix : ""}
        </li>
      ))}
      {team.pendingTeammates.map((t) => (
        <li key={t.invitationId} className="muted-copy">
          {t.username === null ? words.invitedByEmail : words.notJoined(t.username)}
        </li>
      ))}
    </ul>
  );
}
