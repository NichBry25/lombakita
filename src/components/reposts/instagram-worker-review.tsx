import {
  checkRowsOf,
  repostCheckFieldLabelsOf,
} from "@/components/reposts/repost-reading-check-rows";
import { ReadingCheckRowView } from "@/components/reposts/repost-reading-panel";
import { ButtonLink, Card } from "@/components/ui";
import { TextWithLinks } from "@/components/ui/text-with-links";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { AI_FILL_WORDS } from "@/lib/language/words/ai-fill-words";
import { REPOST_LIST_WORDS } from "@/lib/language/words/repost-list-words";
import type { PossibleDuplicate, WorkerDraftReview } from "@/server/reposts/repost-staff-service";

const WORKER_REVIEW_HEADING_ID = "worker-review-heading";

// A Label, not a status: it says where a listing came from and carries no dot.
export function FromInstagramBadge({ language }: { language: AppLanguage }) {
  const words = wordsIn(REPOST_LIST_WORDS, language).workerReview;
  return <span className="status-badge">{words.fromInstagram}</span>;
}

function PossibleDuplicateLine({
  duplicate,
  language,
}: {
  duplicate: PossibleDuplicate;
  language: AppLanguage;
}) {
  const words = wordsIn(REPOST_LIST_WORDS, language).workerReview;
  if (duplicate.kind === "gone") {
    return <p className="form-help">{words.duplicateGone}</p>;
  }
  const lead = duplicate.kind === "staff_draft" ? words.similarDraftLead : words.similarLiveLead;
  return (
    <p className="form-help">
      {lead}
      <a
        href={duplicate.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={words.duplicateLinkName(duplicate.title)}
      >
        {duplicate.title}
      </a>
      .
    </p>
  );
}

// The markup of the reading panel's check row, with a link where the panel has its lines.
function PossibleDuplicateRow({
  duplicate,
  language,
}: {
  duplicate: PossibleDuplicate;
  language: AppLanguage;
}) {
  const words = wordsIn(REPOST_LIST_WORDS, language).workerReview;
  const { checkBadge } = wordsIn(AI_FILL_WORDS, language);
  return (
    <div className="repost-reading-row">
      <div className="repost-reading-detail">
        <p className="repost-reading-note">{words.possibleDuplicate}</p>
        <span className="status-badge" data-status="closing">
          {checkBadge}
        </span>
        <PossibleDuplicateLine duplicate={duplicate} language={language} />
      </div>
    </div>
  );
}

export function WorkerReviewCard({
  review,
  language,
  sourcePostLink,
}: {
  review: WorkerDraftReview;
  language: AppLanguage;
  sourcePostLink: string | null;
}) {
  const words = wordsIn(REPOST_LIST_WORDS, language).workerReview;
  const checkRows = checkRowsOf(review.checks, language, repostCheckFieldLabelsOf(language));
  const isEmpty =
    review.possibleDuplicate === null && checkRows.length === 0 && review.notes.length === 0;
  return (
    <Card
      as="section"
      className="worker-review-card stack-sm"
      aria-labelledby={WORKER_REVIEW_HEADING_ID}
    >
      <h2 id={WORKER_REVIEW_HEADING_ID} className="section-title">
        {words.heading}
      </h2>
      {sourcePostLink === null ? null : (
        <div className="cluster">
          <ButtonLink
            href={sourcePostLink}
            variant="outline"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={words.openSourcePostName}
          >
            {words.openSourcePost}
          </ButtonLink>
        </div>
      )}
      {review.possibleDuplicate === null ? null : (
        <PossibleDuplicateRow duplicate={review.possibleDuplicate} language={language} />
      )}
      {checkRows.map((row) => (
        <ReadingCheckRowView key={row.key} row={row} />
      ))}
      {review.notes.map((note, index) => (
        <TextWithLinks key={`${index}-${note}`} className="form-help" text={note} />
      ))}
      {isEmpty ? <p className="form-help">{words.noNotes}</p> : null}
    </Card>
  );
}
