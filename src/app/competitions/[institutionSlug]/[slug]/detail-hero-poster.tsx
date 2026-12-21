"use client";

import type { CSSProperties } from "react";
import { ButtonLink, Icon, IconButtonLink } from "@/components/ui";
import {
  buildTileLayout,
  isFillMotif,
  motifPoolFor,
  renderMotif,
} from "@/components/home/memphis-hero-art";
import { usePosterTint } from "./poster-tint";

export type HeroPoster = { id: string; url: string; number: number; viewPath: string | null };

// The poster card is 4:5, so its art is four tiles across and five down.
const POSTER_ART_SHAPE = { columns: 4, rows: 5 };
// Grounds and inks from the competition's topic colours, with the white of the card between.
const POSTER_ART_PAIRS = [
  { ground: "var(--cover-accent)", ink: "var(--color-surface)" },
  { ground: "var(--color-surface)", ink: "var(--cover-accent)" },
  { ground: "var(--brand-palm)", ink: "var(--cover-accent)" },
];

// The same seed for the same title, so a competition keeps its art between visits.
const seedOfTitle = (title: string): number =>
  [...title].reduce((seed, letter) => (seed * 31 + letter.charCodeAt(0)) >>> 0, 7);

// The home hero's motif tiles, still, as the art of a competition with no poster yet.
function PosterMotifArt({ title }: { title: string }) {
  const layout = buildTileLayout(
    {
      shape: POSTER_ART_SHAPE,
      outsideClearing: new Array<boolean>(POSTER_ART_SHAPE.columns * POSTER_ART_SHAPE.rows).fill(
        true,
      ),
    },
    seedOfTitle(title),
  );
  return (
    <div className="home-memphis detail-poster-art" aria-hidden="true">
      <div
        className="home-memphis-grid"
        style={{
          gridTemplateColumns: `repeat(${POSTER_ART_SHAPE.columns}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${POSTER_ART_SHAPE.rows}, minmax(0, 1fr))`,
        }}
      >
        {layout.map((cell, index) => {
          const pool = motifPoolFor(cell);
          const motif = pool[(index * 7) % pool.length] ?? 0;
          const pair = POSTER_ART_PAIRS[index % POSTER_ART_PAIRS.length]!;
          return (
            <div
              key={index}
              className="home-memphis-tile"
              style={{
                gridColumn: `${cell.col} / span ${cell.w}`,
                gridRow: `${cell.row} / span ${cell.h}`,
              }}
            >
              <span
                className="home-memphis-fill"
                data-active="true"
                style={{ background: pair.ground, clipPath: cell.clip, color: pair.ink }}
              >
                <span className="home-memphis-art" data-fill={isFillMotif(motif)}>
                  {renderMotif(motif, "currentColor")}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EmptyPosterCard({ title }: { title: string }) {
  return (
    <div className="detail-poster-card" data-empty="true">
      <PosterMotifArt title={title} />
      <p className="detail-poster-empty-note">
        <Icon name="image" size="sm" aria-hidden="true" />
        Penyelenggara belum mengunggah poster.
      </p>
    </div>
  );
}

type ViewablePoster = { number: number; viewPath: string };

const viewablePostersOf = (posters: HeroPoster[]): ViewablePoster[] =>
  posters.flatMap((poster) =>
    poster.viewPath === null ? [] : [{ number: poster.number, viewPath: poster.viewPath }],
  );

// Each link opens a poster whole in the browser's own viewer in a new tab. None is prefetched,
// because a prefetch would sign a storage address on every page view.
function OpenFirstPosterLink({ poster }: { poster: ViewablePoster }) {
  return (
    <IconButtonLink
      href={poster.viewPath}
      target="_blank"
      rel="noopener noreferrer"
      prefetch={false}
      icon="expand"
      variant="fill"
      className="detail-poster-expand"
      label="Lihat poster di tab baru"
      tooltip="Lihat poster"
    />
  );
}

// One link per poster under the card, in the page flow, so nothing floats over any of them.
function PosterLinkList({ posters }: { posters: ViewablePoster[] }) {
  return (
    <ul className="detail-poster-links">
      {posters.map((poster) => (
        <li key={poster.viewPath}>
          <ButtonLink
            href={poster.viewPath}
            target="_blank"
            rel="noopener noreferrer"
            prefetch={false}
            variant="outline"
            size="sm"
            aria-label={`Poster ${poster.number}, buka di tab baru`}
          >
            {`Poster ${poster.number}`}
          </ButtonLink>
        </li>
      ))}
    </ul>
  );
}

/**
 * The poster of the detail hero: the first poster, a link on the card that opens it whole in a
 * new tab, with two or more posters one link per poster under the card, and the blob behind it in
 * the poster's main colour. `tintSourcePath` is an address of this site serving the first
 * poster, read in the browser for that colour. Without it, or while it is read, the blob keeps
 * the colour of the competition's topic. `blurredPosterAlt` marks the poster as the blurred copy:
 * the card then carries that alt and no link or count. A poster with no `viewPath` also leaves
 * every link out.
 */
export function DetailHeroPoster({
  title,
  posters,
  tintSourcePath,
  blurredPosterAlt,
}: {
  title: string;
  posters: HeroPoster[];
  tintSourcePath: string | null;
  blurredPosterAlt?: string;
}) {
  const tint = usePosterTint(tintSourcePath);
  const [first] = posters;
  const isBlurred = blurredPosterAlt !== undefined;
  const viewablePosters = viewablePostersOf(posters);
  const [firstViewable] = viewablePosters;
  const opensPosters = !isBlurred && viewablePosters.length === posters.length;
  const tintStyle = tint ? ({ "--poster-tint": tint } as CSSProperties) : undefined;

  return (
    <div className="detail-poster" style={tintStyle} data-tinted={tint ? "true" : undefined}>
      <span className="detail-poster-blob" aria-hidden="true" />
      {first ? (
        <figure className="detail-poster-card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={first.url} alt={blurredPosterAlt ?? `Poster ${title} ${first.number}`} />
          {isBlurred ? null : (
            <>
              {posters.length > 1 ? (
                <span className="detail-poster-count data-text">{`${posters.length} poster`}</span>
              ) : null}
              {opensPosters && firstViewable ? (
                <OpenFirstPosterLink poster={firstViewable} />
              ) : null}
            </>
          )}
        </figure>
      ) : (
        <EmptyPosterCard title={title} />
      )}
      {opensPosters && viewablePosters.length > 1 ? (
        <PosterLinkList posters={viewablePosters} />
      ) : null}
    </div>
  );
}
