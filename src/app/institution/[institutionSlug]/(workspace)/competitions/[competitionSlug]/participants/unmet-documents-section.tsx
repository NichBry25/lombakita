import type { UnmetDocumentEntry } from "@/server/registration-documents/registration-document-service";
import { Icon, TableNameLink } from "@/components/ui";
import {
  documentRequestStatusLabelsOf,
  documentRequestTone,
} from "@/lib/registration-documents/request-status";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PARTICIPANT_LIST_WORDS } from "@/lib/language/words/participant-list-words";

// The participants who still owe a document, so the organiser sees who has not met one. A team is
// one entry that lists its members. Each member links to their own page, where a removal is made.
export function UnmetDocumentsSection({
  entries,
  eventHasStarted,
  participantsPath,
  language,
}: {
  entries: UnmetDocumentEntry[];
  eventHasStarted: boolean;
  participantsPath: string;
  language: AppLanguage;
}) {
  if (entries.length === 0) return null;

  const words = wordsIn(PARTICIPANT_LIST_WORDS, language).unmetDocuments;
  const documentStatusNames = documentRequestStatusLabelsOf(language);

  return (
    <section className="page-card" aria-labelledby="unmet-documents-heading">
      <div className="page-card-head">
        <h2 id="unmet-documents-heading" className="heading-with-icon">
          <Icon name="alert-triangle" aria-hidden="true" />
          {words.heading}
        </h2>
      </div>
      <p className="muted-copy">{eventHasStarted ? words.afterStart : words.beforeStart}</p>

      <ul className="unmet-rows">
        {entries.map((entry) => (
          <li className="unmet-entry" key={entry.members[0]?.registrationId}>
            {entry.teamName ? <p className="unmet-team-name">{entry.teamName}</p> : null}
            <ul className="unmet-members">
              {entry.members.map((member) => (
                <li className="unmet-row" key={member.registrationId}>
                  <p className="unmet-row-name">
                    <TableNameLink href={`${participantsPath}/${member.registrationId}`}>
                      {shownStoredText(member.name, language)}
                    </TableNameLink>
                  </p>
                  <ul className="unmet-row-documents">
                    {member.documents.map((document, index) => (
                      <li key={`${document.title}-${index}`}>
                        <span>{document.title}</span>
                        <span
                          className="status-badge"
                          data-status={documentRequestTone({
                            status: document.status,
                            reader: "organiser",
                            dueAt: null,
                            now: new Date(),
                          })}
                        >
                          {documentStatusNames[document.status]}
                        </span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
