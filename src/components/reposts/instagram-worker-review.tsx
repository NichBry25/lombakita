import { CHECK_BADGE_LABEL, checkRowsOf } from "@/components/reposts/repost-reading-check-rows";
import { ReadingCheckRowView } from "@/components/reposts/repost-reading-panel";
import { ButtonLink, Card } from "@/components/ui";
import { TextWithLinks } from "@/components/ui/text-with-links";
import type { PossibleDuplicate, WorkerDraftReview } from "@/server/reposts/repost-staff-service";

const WORKER_REVIEW_HEADING_ID = "worker-review-heading";

// A Label, not a status: it says where a listing came from and carries no dot.
export function FromInstagramBadge() {
  return <span className="status-badge">Dari Instagram</span>;
}

function PossibleDuplicateLine({ duplicate }: { duplicate: PossibleDuplicate }) {
  if (duplicate.kind === "gone") {
    return <p className="form-help">Listing yang mirip sudah dihapus.</p>;
  }
  const lead =
    duplicate.kind === "staff_draft"
      ? "Judulnya mirip dengan draf repost "
      : "Judulnya mirip dengan lomba yang tayang ";
  return (
    <p className="form-help">
      {lead}
      <a
        href={duplicate.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${duplicate.title}, buka di tab baru`}
      >
        {duplicate.title}
      </a>
      .
    </p>
  );
}

// The markup of the reading panel's check row, with a link where the panel has its lines.
function PossibleDuplicateRow({ duplicate }: { duplicate: PossibleDuplicate }) {
  return (
    <div className="repost-reading-row">
      <div className="repost-reading-detail">
        <p className="repost-reading-note">Mungkin duplikat</p>
        <span className="status-badge" data-status="closing">
          {CHECK_BADGE_LABEL}
        </span>
        <PossibleDuplicateLine duplicate={duplicate} />
      </div>
    </div>
  );
}

export function WorkerReviewCard({
  review,
  sourcePostLink,
}: {
  review: WorkerDraftReview;
  sourcePostLink: string | null;
}) {
  const checkRows = checkRowsOf(review.checks);
  const isEmpty =
    review.possibleDuplicate === null && checkRows.length === 0 && review.notes.length === 0;
  return (
    <Card
      as="section"
      className="worker-review-card stack-sm"
      aria-labelledby={WORKER_REVIEW_HEADING_ID}
    >
      <h2 id={WORKER_REVIEW_HEADING_ID} className="section-title">
        Catatan pembaca Instagram
      </h2>
      {sourcePostLink === null ? null : (
        <div className="cluster">
          <ButtonLink
            href={sourcePostLink}
            variant="outline"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Buka postingan sumber, buka di tab baru"
          >
            Buka postingan sumber
          </ButtonLink>
        </div>
      )}
      {review.possibleDuplicate === null ? null : (
        <PossibleDuplicateRow duplicate={review.possibleDuplicate} />
      )}
      {checkRows.map((row) => (
        <ReadingCheckRowView key={row.key} row={row} />
      ))}
      {review.notes.map((note, index) => (
        <TextWithLinks key={`${index}-${note}`} className="form-help" text={note} />
      ))}
      {isEmpty ? (
        <p className="form-help">Pembaca Instagram tidak meninggalkan catatan untuk draf ini.</p>
      ) : null}
    </Card>
  );
}
