"use client";

import { isFillMotif, motifPoolFor, renderMotif } from "@/components/home/memphis-hero-art";
import { BLUSH, MIST, PAIRS, PAPER } from "@/components/home/memphis-palette";

const SQUARE_COUNT = 4;
// A pale ground would melt into the page behind the tile, so only the strong grounds are used.
const PALE_GROUNDS = new Set([PAPER, BLUSH, MIST]);
const STRONG_PAIRS = PAIRS.filter((pair) => !PALE_GROUNDS.has(pair.ground));
const ANY_SQUARE = { col: 1, row: 1, w: 1, h: 1, depth: 0 };

// The same seed for the same text, so a page keeps its tile between visits.
const seedOfText = (text: string): number =>
  [...text].reduce((seed, letter) => (seed * 31 + letter.charCodeAt(0)) >>> 0, 7);

const nextSeed = (seed: number): number => (seed * 1664525 + 1013904223) >>> 0;

type MotifSquare = { motif: number; ground: string; ink: string };

function motifSquaresFor(seedText: string): MotifSquare[] {
  const motifs = motifPoolFor(ANY_SQUARE);
  const squares: MotifSquare[] = [];
  let seed = seedOfText(seedText);
  for (let index = 0; index < SQUARE_COUNT; index += 1) {
    seed = nextSeed(seed);
    const pair = STRONG_PAIRS[seed % STRONG_PAIRS.length]!;
    seed = nextSeed(seed);
    squares.push({ motif: motifs[seed % motifs.length]!, ground: pair.ground, ink: pair.ink });
  }
  return squares;
}

/** A square of four home hero motifs, chosen from `seedText`, for a header with no competition. */
export function MotifTile({ seedText }: { seedText: string }) {
  return (
    <span className="motif-tile" aria-hidden="true">
      {motifSquaresFor(seedText).map((square, index) => (
        <span
          key={index}
          className="motif-tile-square"
          data-fill={isFillMotif(square.motif)}
          style={{ background: square.ground, color: square.ink }}
        >
          {renderMotif(square.motif, "currentColor")}
        </span>
      ))}
    </span>
  );
}
