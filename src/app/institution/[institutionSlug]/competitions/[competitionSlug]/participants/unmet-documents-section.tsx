import type { UnmetDocumentEntry } from "@/server/registration-documents/registration-document-service";
import {
  RemoveParticipantButton,
  type RemovableState,
} from "@/components/participants/participant-removal-panel";
import {
  DOCUMENT_REQUEST_STATUS_LABELS,
  DOCUMENT_REQUEST_STATUS_TONES,
} from "@/lib/registration-documents/request-status";

const BEFORE_START_SENTENCE = "Hapus peserta yang belum memenuhi dokumen sebelum acara dimulai.";
const AFTER_START_SENTENCE = "Acara sudah dimulai. Peserta tidak dapat dihapus lagi.";

// The participants who still owe a document, so the organiser sees who has not met one. A team is
// one entry that lists its members.
export function UnmetDocumentsSection({
  entries,
  eventHasStarted,
  removal,
}: {
  entries: UnmetDocumentEntry[];
  eventHasStarted: boolean;
  // The removal action of each member the host may still remove, by registration id.
  removal: {
    institutionSlug: string;
    competitionId: string;
    statesByRegistrationId: Record<string, RemovableState>;
  };
}) {
  if (entries.length === 0) return null;

  return (
    <section className="content-section" aria-labelledby="unmet-documents-heading">
      <div className="section-heading">
        <h2 id="unmet-documents-heading">Dokumen belum terpenuhi</h2>
      </div>
      <p className="muted-copy">{eventHasStarted ? AFTER_START_SENTENCE : BEFORE_START_SENTENCE}</p>

      <ul className="record-list">
        {entries.map((entry) => (
          <li className="record-row" key={entry.members[0]?.registrationId}>
            <div className="record-row-main">
              {entry.teamName ? <p className="record-row-title">{entry.teamName}</p> : null}
              <ul className="record-list">
                {entry.members.map((member) => (
                  <li className="record-row" key={member.registrationId}>
                    <div className="record-row-main">
                      <p className="record-row-title">{member.name}</p>
                      {removal.statesByRegistrationId[member.registrationId] ? (
                        <RemoveParticipantButton
                          institutionSlug={removal.institutionSlug}
                          competitionId={removal.competitionId}
                          registrationId={member.registrationId}
                          state={removal.statesByRegistrationId[member.registrationId]!}
                        />
                      ) : null}
                      <ul className="record-list">
                        {member.documents.map((document, index) => (
                          <li className="record-row" key={`${document.title}-${index}`}>
                            <span className="record-meta">{document.title}</span>{" "}
                            <span
                              className="status-badge"
                              data-status={DOCUMENT_REQUEST_STATUS_TONES[document.status]}
                            >
                              {DOCUMENT_REQUEST_STATUS_LABELS[document.status]}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
