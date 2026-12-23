import type { UnmetDocumentEntry } from "@/server/registration-documents/registration-document-service";
import { Icon, TableNameLink } from "@/components/ui";
import {
  DOCUMENT_REQUEST_STATUS_LABELS,
  documentRequestTone,
} from "@/lib/registration-documents/request-status";

const BEFORE_START_SENTENCE = "Hapus peserta yang belum memenuhi dokumen sebelum acara dimulai.";
const AFTER_START_SENTENCE = "Acara sudah dimulai. Peserta tidak dapat dihapus lagi.";

// The participants who still owe a document, so the organiser sees who has not met one. A team is
// one entry that lists its members. Each member links to their own page, where a removal is made.
export function UnmetDocumentsSection({
  entries,
  eventHasStarted,
  participantsPath,
}: {
  entries: UnmetDocumentEntry[];
  eventHasStarted: boolean;
  participantsPath: string;
}) {
  if (entries.length === 0) return null;

  return (
    <section className="page-card" aria-labelledby="unmet-documents-heading">
      <div className="page-card-head">
        <h2 id="unmet-documents-heading" className="heading-with-icon">
          <Icon name="alert-triangle" aria-hidden="true" />
          Dokumen belum terpenuhi
        </h2>
      </div>
      <p className="muted-copy">{eventHasStarted ? AFTER_START_SENTENCE : BEFORE_START_SENTENCE}</p>

      <ul className="unmet-rows">
        {entries.map((entry) => (
          <li className="unmet-entry" key={entry.members[0]?.registrationId}>
            {entry.teamName ? <p className="unmet-team-name">{entry.teamName}</p> : null}
            <ul className="unmet-members">
              {entry.members.map((member) => (
                <li className="unmet-row" key={member.registrationId}>
                  <p className="unmet-row-name">
                    <TableNameLink href={`${participantsPath}/${member.registrationId}`}>
                      {member.name}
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
                          {DOCUMENT_REQUEST_STATUS_LABELS[document.status]}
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
