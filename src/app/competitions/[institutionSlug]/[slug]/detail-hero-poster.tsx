"use client";

import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { Icon, IconButton } from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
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

function EmptyPosterCard() {
  return (
    <div className="detail-poster-card" data-empty="true">
      <span className="detail-poster-empty-mark" aria-hidden="true">
        <Icon name="trophy" size="sm" />
      </span>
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
 * the blob keeps the colour of the competition's topic.
 */
export function DetailHeroPoster({
  title,
  posters,
  tintSourcePath,
}: {
  title: string;
  posters: HeroPoster[];
  tintSourcePath: string | null;
}) {
  const tint = usePosterTint(tintSourcePath);
  const [first] = posters;
  const tintStyle = tint ? ({ "--poster-tint": tint } as CSSProperties) : undefined;

  return (
    <div className="detail-poster" style={tintStyle} data-tinted={tint ? "true" : undefined}>
      <span className="detail-poster-blob" aria-hidden="true" />
      {first ? (
        <figure className="detail-poster-card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={first.url} alt={`Poster ${title} ${first.number}`} />
          {posters.length > 1 ? (
            <span className="detail-poster-count data-text">{`${posters.length} poster`}</span>
          ) : null}
          <OpenPosterViewerButton title={title} posters={posters} />
        </figure>
      ) : (
        <EmptyPosterCard />
      )}
    </div>
  );
}
