"use client";

import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { Icon, IconButton } from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
import {
  buildTileLayout,
  isFillMotif,
  motifPoolFor,
  renderMotif,
} from "@/components/home/memphis-hero-art";
import { usePosterTint } from "./poster-tint";

export type HeroPoster = { id: string; url: string; number: number };

function PosterViewer({
  title,
  posters,
  startIndex,
  onClose,
}: {
  title: string;
  posters: HeroPoster[];
  startIndex: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(startIndex);
  const poster = posters[index] ?? posters[0]!;
  const hasSeveral = posters.length > 1;
  const showPrevious = () => setIndex((current) => (current - 1 + posters.length) % posters.length);
  const showNext = () => setIndex((current) => (current + 1) % posters.length);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!hasSeveral) return;
    if (event.key === "ArrowLeft") showPrevious();
    if (event.key === "ArrowRight") showNext();
  };

  return (
    <div className="poster-viewer" onKeyDown={handleKeyDown}>
      <div className="poster-viewer-header">
        <p className="poster-viewer-title">
          {hasSeveral ? `Poster ${index + 1} dari ${posters.length}` : "Poster"}
        </p>
        <IconButton icon="close" variant="plain" label="Tutup" onClick={onClose} />
      </div>
      <div className="poster-viewer-stage">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={poster.url} alt={`Poster ${title} ${poster.number}`} />
      </div>
      {hasSeveral ? (
        <div className="poster-viewer-nav">
          <IconButton
            icon="arrow-left"
            variant="outline"
            label="Poster sebelumnya"
            onClick={showPrevious}
          />
          <IconButton
            icon="arrow-right"
            variant="outline"
            label="Poster berikutnya"
            onClick={showNext}
          />
        </div>
      ) : null}
    </div>
  );
}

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

// The button on the poster that opens every poster full size in the shared pop-up.
function OpenPosterViewerButton({ title, posters }: { title: string; posters: HeroPoster[] }) {
  const { openModal, closeModal } = useModal();
  const openViewer = () => {
    openModal({
      title: `Poster ${title}`,
      fullHeight: true,
      actions: [],
      body: <PosterViewer title={title} posters={posters} startIndex={0} onClose={closeModal} />,
    });
  };
  return (
    <IconButton
      icon="expand"
      variant="fill"
      className="detail-poster-expand"
      label="Lihat poster"
      onClick={openViewer}
    />
  );
}

/**
 * The poster of the detail hero: the first poster, a button that opens every poster full size,
 * and the blob behind it in the poster's main colour. `tintSourcePath` is an address of this site
 * serving the first poster, read in the browser for that colour. Without it, or while it is read,
 * the blob keeps the colour of the competition's topic. `blurredPosterAlt` marks the poster as the
 * blurred copy: the card then carries that alt and no full-size viewer or count.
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
              <OpenPosterViewerButton title={title} posters={posters} />
            </>
          )}
        </figure>
      ) : (
        <EmptyPosterCard title={title} />
      )}
    </div>
  );
}
