"use client";

import { useRef, useState, type CSSProperties } from "react";
import { useWords } from "@/components/language/use-words";
import { Icon, IconButton, IconButtonLink, useSideScrollEdges } from "@/components/ui";
import {
  buildTileLayout,
  isFillMotif,
  motifPoolFor,
  renderMotif,
} from "@/components/home/memphis-hero-art";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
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
  const words = useWords(COMPETITION_PAGE_WORDS);
  return (
    <div className="detail-poster-card" data-empty="true">
      <PosterMotifArt title={title} />
      <p className="detail-poster-empty-note">
        <Icon name="image" size="sm" aria-hidden="true" />
        {words.poster.missing}
      </p>
    </div>
  );
}

type ViewablePoster = { number: number; viewPath: string };

const viewablePosterOf = (poster: HeroPoster | undefined): ViewablePoster | null =>
  poster?.viewPath ? { number: poster.number, viewPath: poster.viewPath } : null;

// The link opens a poster whole in the browser's own viewer in a new tab. It is not prefetched,
// because a prefetch would sign a storage address on every page view.
function OpenPosterLink({ poster }: { poster: ViewablePoster }) {
  const words = useWords(COMPETITION_PAGE_WORDS);
  return (
    <IconButtonLink
      href={poster.viewPath}
      target="_blank"
      rel="noopener noreferrer"
      prefetch={false}
      icon="expand"
      variant="fill"
      className="detail-poster-expand"
      label={words.poster.openLabel}
      tooltip={words.poster.openTooltip}
    />
  );
}

function SinglePosterCard({
  title,
  poster,
  alt,
  openable,
}: {
  title: string;
  poster: HeroPoster;
  alt: string | undefined;
  openable: ViewablePoster | null;
}) {
  const words = useWords(COMPETITION_PAGE_WORDS);
  return (
    <figure className="detail-poster-card">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={poster.url} alt={alt ?? words.poster.name(title, poster.number)} />
      {openable ? <OpenPosterLink poster={openable} /> : null}
    </figure>
  );
}

// Every poster in one row that scrolls sideways, one poster per view.
function PosterSliderCard({
  title,
  posters,
  opensPosters,
}: {
  title: string;
  posters: HeroPoster[];
  opensPosters: boolean;
}) {
  const words = useWords(COMPETITION_PAGE_WORDS);
  const trackRef = useRef<HTMLDivElement>(null);
  const { atStart, atEnd } = useSideScrollEdges(trackRef);
  const [indexInView, setIndexInView] = useState(0);

  const updateIndexInView = () => {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    setIndexInView(Math.round(track.scrollLeft / track.clientWidth));
  };

  const scrollByOnePoster = (direction: 1 | -1) => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollBy({ left: track.clientWidth * direction, behavior: "smooth" });
  };

  const openable = opensPosters ? viewablePosterOf(posters[indexInView]) : null;

  return (
    <figure className="detail-poster-card" data-slider="true">
      <div className="detail-poster-track" ref={trackRef} onScroll={updateIndexInView}>
        {posters.map((poster) => (
          <div className="detail-poster-slide" key={poster.id}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={poster.url} alt={words.poster.name(title, poster.number)} />
          </div>
        ))}
      </div>
      <IconButton
        icon="arrow-left"
        variant="fill"
        label={words.poster.previous}
        className="detail-poster-nav"
        data-direction="prev"
        onClick={() => scrollByOnePoster(-1)}
        disabled={atStart}
      />
      <IconButton
        icon="arrow-right"
        variant="fill"
        label={words.poster.next}
        className="detail-poster-nav"
        data-direction="next"
        onClick={() => scrollByOnePoster(1)}
        disabled={atEnd}
      />
      <span className="detail-poster-count data-text">{`${indexInView + 1}/${posters.length}`}</span>
      {openable ? <OpenPosterLink poster={openable} /> : null}
    </figure>
  );
}

/**
 * The poster of the detail hero: one poster, or with two or more a row of them that slides
 * sideways with a previous and a next arrow and a count. A link on the card opens the poster in
 * view whole in a new tab, and the blob behind the card takes the first poster's main colour.
 * `tintSourcePath` is an address of this site serving the first poster, read in the browser for
 * that colour. Without it, or while it is read, the blob keeps the colour of the competition's
 * topic. `blurredPosterAlt` marks the poster as the blurred copy: the card then carries that alt
 * and no link, arrow or count. A poster with no `viewPath` also leaves every link out.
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
  const opensPosters = !isBlurred && posters.every((poster) => poster.viewPath !== null);
  const tintStyle = tint ? ({ "--poster-tint": tint } as CSSProperties) : undefined;
  const isSlider = !isBlurred && posters.length > 1;

  const renderCard = () => {
    if (!first) return <EmptyPosterCard title={title} />;
    if (isSlider) {
      return <PosterSliderCard title={title} posters={posters} opensPosters={opensPosters} />;
    }
    return (
      <SinglePosterCard
        title={title}
        poster={first}
        alt={blurredPosterAlt}
        openable={opensPosters ? viewablePosterOf(first) : null}
      />
    );
  };

  return (
    <div className="detail-poster" style={tintStyle} data-tinted={tint ? "true" : undefined}>
      <span className="detail-poster-blob" aria-hidden="true" />
      {renderCard()}
    </div>
  );
}
