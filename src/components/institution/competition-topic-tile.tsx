/** The square before the title, drawn in the colour of the competition's first topic. */
export function CompetitionTopicTile({ topic }: { topic: string | null }) {
  return (
    <span className="competition-edit-tile" data-topic={topic ?? "other"} aria-hidden="true">
      <span className="competition-edit-tile-stripes" />
      <span className="competition-edit-tile-dot" />
    </span>
  );
}
