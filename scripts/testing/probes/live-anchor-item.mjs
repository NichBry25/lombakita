/*
 * Items the register is actually holding, read from the register at run time.
 *
 * A probe that plants a mark on "LAUNCH-D142" stops measuring the day D142 closes — the literal it
 * mutates is still a literal, the substitution finds nothing, and the suite reads as a tree that
 * changed rather than a register that moved. The register is designed to be consumed by a close, so
 * a probe whose subjects are live items has to ASK which items are live.
 *
 * THE SIX PROPERTIES ARE THE PROBE'S OWN REQUIREMENTS, not a description of any item:
 *
 *   1. it sits under a `### Open` heading, before the next `##` or `###` heading — the probe's
 *      subject is the live set, so the item has to be in it by the arm the register files its open
 *      work under;
 *   2. its head line opens a register item, `- **<id> …`, which is the line a mark is planted on;
 *   3. the head line carries neither the discharge nor the withdrawal mark, plain or bold — an item
 *      already marked is one whose leaving has already happened, and marking it again measures
 *      nothing;
 *   4. the arrow right after the severity, inside the bold lead-in, names a step AND a block, or
 *      Phase 8 AND an entry title, which is the population the anchored floor counts — the one the
 *      probe's detector waits to see fall;
 *   5. the head line's identity occurs EXACTLY ONCE in the file, because the mutation is a
 *      substitution and a second occurrence would make which line moved unknowable;
 *   6. its id has no second unmarked anchored head line anywhere in the file, because the floor
 *      counts ids and an id stays counted while one such line is unchanged.
 *
 * An item that fails any of them is PASSED OVER. When too few items qualify the throw names the
 * count needed, the count found and how many candidates fell to each property (Rule 38): a probe
 * that silently changed fewer items than it needs would measure an experiment other than the one it
 * names, and a probe that refused on the first marked item would refuse on a register full of usable
 * ones.
 *
 * The line shapes restate definitions `scripts/project/register-census.ts` and
 * `scripts/project/verify-register.ts` also hold, because those modules are TypeScript and this
 * suite runs under plain `node`.
 */
import { readFileSync } from "node:fs";

const OPEN_SECTION = /^###\s+Open\b/;
const ANY_SECTION = /^###?\s/;
const ITEM_HEAD = /^- \*\*([A-Za-z0-9][A-Za-z0-9._-]*)\s+\[/;
const DISCHARGE_MARK = /·\s*DISCHARGED/;
const WITHDRAWAL_MARK = /·\s*\*{0,2}\s*WITHDRAWN/;
const ANCHORED_HEAD =
  /^- \*\*(?<id>[A-Za-z0-9][A-Za-z0-9._-]*)(?:\s*\[[^\]]*\])?(?:\*\*)?\s*(?<anchor>→.*)/;
const CANONICAL_ANCHOR = /^→\s*(?:Step\s+[\d.]+\s+Block\s+[A-Z]\d*\b|Phase\s+8\s+[\p{L}\p{N}])/u;

const countOccurrences = (text, needle) => text.split(needle).length - 1;

/** The head line's id when the arrow right after its severity opens a counted anchor, else null. */
const countedAnchorId = (headText) => {
  const head = ANCHORED_HEAD.exec(headText);
  if (head === null) return null;

  const anchor = head.groups.anchor.replaceAll("**", "");
  return CANONICAL_ANCHOR.test(anchor) ? head.groups.id : null;
};

const isMarked = (line) => DISCHARGE_MARK.test(line) || WITHDRAWAL_MARK.test(line);

const idsWithSeveralAnchoredLines = (lines) => {
  const unmarkedLines = lines.filter((line) => !isMarked(line));
  const anchoredIds = unmarkedLines.map(countedAnchorId).filter((id) => id !== null);
  return new Set(anchoredIds.filter((id, index) => anchoredIds.indexOf(id) !== index));
};

/**
 * The first `count` items under `### Open` satisfying every property above, each with its own id,
 * and the part of each head line a mark is planted in — everything before the `**` that closes the
 * item's bold lead-in.
 *
 * Throws naming the count needed, the count found and the tally when the register holds fewer.
 */
export const liveAnchorItems = (registerPath, count) => {
  const text = readFileSync(registerPath, "utf8");
  const lines = text.split("\n");

  const fellTo = {
    "already carries a mark": 0,
    "no bold lead-in to plant the mark in": 0,
    "anchor names no step and a block": 0,
    "head line is not unique in the file": 0,
    "id has more than one unmarked anchored head line": 0,
  };

  const repeatedIds = idsWithSeveralAnchoredLines(lines);
  const found = [];
  let inOpen = false;
  let candidates = 0;

  for (const line of lines) {
    if (ANY_SECTION.test(line)) {
      inOpen = OPEN_SECTION.test(line);
      continue;
    }

    if (!inOpen || !ITEM_HEAD.test(line)) continue;
    candidates += 1;

    if (isMarked(line)) {
      fellTo["already carries a mark"] += 1;
      continue;
    }

    const closing = line.indexOf("**", 3);
    if (closing === -1) {
      fellTo["no bold lead-in to plant the mark in"] += 1;
      continue;
    }

    const anchored = line.slice(0, closing);
    const id = countedAnchorId(anchored);
    if (id === null) {
      fellTo["anchor names no step and a block"] += 1;
      continue;
    }

    if (countOccurrences(text, anchored) !== 1) {
      fellTo["head line is not unique in the file"] += 1;
      continue;
    }

    if (repeatedIds.has(id)) {
      fellTo["id has more than one unmarked anchored head line"] += 1;
      continue;
    }

    found.push({ id, anchored, line });
    if (found.length === count) return found;
  }

  const tally = Object.entries(fellTo)
    .map(([property, fallen]) => `  ${fallen} ${property}`)
    .join("\n");

  throw new Error(
    `${registerPath}: the probe needs ${count} item(s) satisfying its properties and found ` +
      `${found.length}. ${candidates} line(s) under a \`### Open\` heading were shaped like an item ` +
      `head, and each one not found fell to one of:\n${tally}\n` +
      `Refusing by name rather than making a smaller change.`,
  );
};

const PASSING_FLOOR_LINE =
  /^\s*PASS\s+\d+\s+live debt ids carrying an anchor that names a step and a block(?:\s+\(up (\d+) — raise the bound to \d+\))?\s*$/m;

/**
 * How many ids stand above the anchored floor, as the register gate's own output states it.
 *
 * Throws when the output holds no passing line for that floor in a shape read here.
 */
export const anchoredCountAboveFloor = (gateOutput) => {
  const floorLine = PASSING_FLOOR_LINE.exec(gateOutput);
  if (floorLine === null) {
    throw new Error(
      "the register gate's output holds no readable passing line for the anchored floor, so the " +
        "number of items to change is unknown. Refusing by name rather than guessing it.",
    );
  }
  return Number(floorLine[1] ?? 0);
};
