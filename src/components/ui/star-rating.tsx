const MAX_STARS = 5;
const STAR_GLYPHS = "★★★★★";

export const formatStars = (stars: number): string => stars.toFixed(1);

export const starsLabel = (stars: number): string => `${formatStars(stars)} dari 5 bintang`;

// Five outlined stars with the filled part laid over them, so a half rating fills half a glyph.
export function StarGlyphs({ stars }: { stars: number }) {
  const filledPercent = (stars / MAX_STARS) * 100;
  return (
    <span className="ui-star-rating-glyphs" aria-hidden="true">
      <span className="ui-star-rating-empty">{STAR_GLYPHS}</span>
      <span className="ui-star-rating-filled" style={{ width: `${filledPercent}%` }}>
        {STAR_GLYPHS}
      </span>
    </span>
  );
}

/** A read-only rating in half stars. It holds no state, so a server page can render it. */
export function StarRating({ stars }: { stars: number }) {
  return (
    <span className="ui-star-rating" role="img" aria-label={starsLabel(stars)}>
      <StarGlyphs stars={stars} />
    </span>
  );
}
