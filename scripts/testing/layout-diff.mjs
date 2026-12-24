/**
 * Compares two element trees of one page at one size and reports where a layout change starts.
 * Pure: it reads no file and opens no browser.
 *
 * Elements are matched as trees, never by path, because an added or removed element shifts every
 * path after it. A changed element is reported at its origin. One that only follows another is
 * counted under that origin: carried by its parent, pushed by a sibling that stood in front of it,
 * stretched by the width of a parent that changed, or grown because of what is inside it. An element
 * whose change none of those explain is an origin itself, so nothing that changed is left out of the
 * count. An element never follows one that did not change, and when the rules would end a chain at
 * one, compareEntry throws instead of dropping the change.
 */

export const LAYOUT_TOLERANCE_PX = 1;

// Page coordinates are rounded to 2 decimals, so a difference of exactly 1 can come out as
// 1.0000000000000142 and must still count as no change.
const ROUNDING_SLACK = 1e-6;
const PLACE_TEXT_LENGTH = 40;
const PLACE_ANCESTOR_COUNT = 3;
const ALLOWANCE_KEYS = ["pages", "size", "element", "reason"];
const ALLOWANCE_SIZES = ["1440x900", "390x844", "both"];
const PAGE_TAGS = ["body", "html"];
const PAGE_WIDE_BARE_TAGS = ["main", "div", "section"];
const SELECTOR_SHAPE = /^(?:([a-z][a-z0-9-]*)|#([A-Za-z_][\w-]*))?((?:\.[A-Za-z_-][\w-]*)*)$/;

/** Thrown by compareEntry for an allowance that would excuse the whole page. */
export class AllowanceRefusal extends Error {}

const exceedsTolerance = (difference) =>
  Math.abs(difference) > LAYOUT_TOLERANCE_PX + ROUNDING_SLACK;

const equalWithinTolerance = (first, second) => !exceedsTolerance(first - second);

// ---------------------------------------------------------------- allowances

const parseElementSelector = (text) => {
  const match = SELECTOR_SHAPE.exec(text);
  if (!match) return null;
  const [, tag = null, id = null, classText] = match;
  const classes = classText.split(".").filter(Boolean);
  if (tag === null && id === null && classes.length === 0) return null;
  return { tag, id, classes };
};

const nodeMatchesSelector = (node, selector) =>
  (selector.tag === null || node.tag === selector.tag) &&
  (selector.id === null || node.id === selector.id) &&
  selector.classes.every((name) => node.classes.includes(name));

const allowanceFault = (entry) => {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return "expected an object";
  }
  const unknownKey = Object.keys(entry).find((key) => !ALLOWANCE_KEYS.includes(key));
  if (unknownKey !== undefined) return `unknown key "${unknownKey}"`;
  const missingKey = ALLOWANCE_KEYS.find((key) => !Object.hasOwn(entry, key));
  if (missingKey !== undefined) return `missing key "${missingKey}"`;
  return null;
};

const pagesFault = (pages) => {
  if (typeof pages !== "string") return "pages is not a string";
  try {
    new RegExp(pages);
    return null;
  } catch {
    return `pages "${pages}" is not a valid regular expression`;
  }
};

const isAsWideAsPage = (selector) => {
  if (PAGE_TAGS.includes(selector.tag)) return true;
  const hasNoIdOrClass = selector.id === null && selector.classes.length === 0;
  return hasNoIdOrClass && PAGE_WIDE_BARE_TAGS.includes(selector.tag);
};

const elementFault = (element) => {
  const selector = typeof element === "string" ? parseElementSelector(element) : null;
  if (selector === null) {
    return `element "${element}" is not a tag, an id, classes, or a tag or id with classes`;
  }
  if (isAsWideAsPage(selector)) return `element "${element}" is as wide as the page`;
  return null;
};

const valueFault = (entry) => {
  const pagesProblem = pagesFault(entry.pages);
  if (pagesProblem !== null) return pagesProblem;
  if (!ALLOWANCE_SIZES.includes(entry.size)) {
    return `size must be one of ${ALLOWANCE_SIZES.join(", ")}`;
  }
  const elementProblem = elementFault(entry.element);
  if (elementProblem !== null) return elementProblem;
  if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
    return "reason is empty";
  }
  return null;
};

const parseAllowanceEntry = (entry, index) => {
  const fault = allowanceFault(entry) ?? valueFault(entry);
  if (fault !== null) throw new Error(`allowance ${index}: ${fault}`);
  return {
    pages: new RegExp(entry.pages),
    size: entry.size,
    element: entry.element,
    reason: entry.reason,
  };
};

export const parseAllowances = (json) => {
  if (!Array.isArray(json)) throw new Error("allowances: expected an array of entries");
  return json.map(parseAllowanceEntry);
};

// ---------------------------------------------------------------- matching

const signatureOf = (node) => [node.tag, node.id, node.name, node.text].join("\u0000");

// Index pairs of the longest common subsequence of the two signature lists, in order.
const alignBySignature = (beforeNodes, afterNodes) => {
  const beforeSignatures = beforeNodes.map(signatureOf);
  const afterSignatures = afterNodes.map(signatureOf);
  const rows = beforeSignatures.length;
  const columns = afterSignatures.length;
  const lengths = Array.from({ length: rows + 1 }, () => new Array(columns + 1).fill(0));
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      lengths[row][column] =
        beforeSignatures[row] === afterSignatures[column]
          ? lengths[row + 1][column + 1] + 1
          : Math.max(lengths[row + 1][column], lengths[row][column + 1]);
    }
  }
  const pairs = [];
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    if (beforeSignatures[row] === afterSignatures[column]) {
      pairs.push([row, column]);
      row += 1;
      column += 1;
    } else if (lengths[row + 1][column] >= lengths[row][column + 1]) {
      row += 1;
    } else {
      column += 1;
    }
  }
  return pairs;
};

// Between two aligned neighbours, leftovers of the same tag are paired in order, so a changed
// label is compared with its old element instead of being reported as removed and added.
const mergeGap = (beforeGap, afterGap) => {
  const entries = [];
  let afterCursor = 0;
  for (const before of beforeGap) {
    const found = afterGap.findIndex(
      (after, index) => index >= afterCursor && after.tag === before.tag,
    );
    if (found === -1) {
      entries.push({ before, after: null });
      continue;
    }
    for (const added of afterGap.slice(afterCursor, found)) {
      entries.push({ before: null, after: added });
    }
    entries.push({ before, after: afterGap[found] });
    afterCursor = found + 1;
  }
  for (const added of afterGap.slice(afterCursor)) {
    entries.push({ before: null, after: added });
  }
  return entries;
};

const alignChildren = (beforeChildren, afterChildren) => {
  const entries = [];
  let beforeStart = 0;
  let afterStart = 0;
  for (const [beforeIndex, afterIndex] of alignBySignature(beforeChildren, afterChildren)) {
    entries.push(
      ...mergeGap(
        beforeChildren.slice(beforeStart, beforeIndex),
        afterChildren.slice(afterStart, afterIndex),
      ),
    );
    entries.push({ before: beforeChildren[beforeIndex], after: afterChildren[afterIndex] });
    beforeStart = beforeIndex + 1;
    afterStart = afterIndex + 1;
  }
  entries.push(...mergeGap(beforeChildren.slice(beforeStart), afterChildren.slice(afterStart)));
  return entries;
};

// ---------------------------------------------------------------- the merged tree

const boxDifference = (beforeBox, afterBox) => ({
  x: afterBox.x - beforeBox.x,
  y: afterBox.y - beforeBox.y,
  width: afterBox.width - beforeBox.width,
  height: afterBox.height - beforeBox.height,
});

const buildChildItem = (entry, parent, index) => {
  if (entry.before && entry.after) return buildPair(entry.before, entry.after, parent, index);
  const kind = entry.before ? "removed" : "added";
  return { kind, node: entry.before ?? entry.after, parent, index };
};

const buildPair = (before, after, parent, index) => {
  const diff = boxDifference(before.box, after.box);
  const pair = {
    kind: "pair",
    before,
    after,
    parent,
    index,
    diff,
    changed: Object.values(diff).some(exceedsTolerance),
    children: [],
  };
  const entries = alignChildren(before.children, after.children);
  pair.children = entries.map((entry, childIndex) => buildChildItem(entry, pair, childIndex));
  return pair;
};

const itemsInOrder = (root) => {
  const items = [root];
  const addChildrenOf = (pair) => {
    for (const child of pair.children) {
      items.push(child);
      if (child.kind === "pair") addChildrenOf(child);
    }
  };
  addChildrenOf(root);
  return items;
};

const countNodes = (node) => 1 + node.children.reduce((sum, child) => sum + countNodes(child), 0);

const isChangedItem = (item) => item.kind !== "pair" || item.changed;

// ---------------------------------------------------------------- who follows whom

const keepsItsSize = (pair) =>
  !exceedsTolerance(pair.diff.width) && !exceedsTolerance(pair.diff.height);

const keepsItsPlace = (pair) => !exceedsTolerance(pair.diff.x) && !exceedsTolerance(pair.diff.y);

const movesLikeItsParent = (pair) =>
  pair.parent !== null &&
  equalWithinTolerance(pair.diff.x, pair.parent.diff.x) &&
  equalWithinTolerance(pair.diff.y, pair.parent.diff.y);

const isCarried = (pair) =>
  pair.parent !== null && pair.parent.changed && keepsItsSize(pair) && movesLikeItsParent(pair);

// Each direction an element can be pushed in, with the size it is measured by. Vertical is the
// stacking direction, horizontal the one of a row.
const VERTICAL = {
  size: "height",
  start: (box) => box.y,
  end: (box) => box.y + box.height,
  along: (diff) => diff.y,
  across: (diff) => diff.x,
};
const HORIZONTAL = {
  size: "width",
  start: (box) => box.x,
  end: (box) => box.x + box.width,
  along: (diff) => diff.x,
  across: (diff) => diff.y,
};
const DIRECTIONS = [VERTICAL, HORIZONTAL];

const isNoLaterThan = (edge, limit) => edge - limit <= LAYOUT_TOLERANCE_PX + ROUNDING_SLACK;

const endEdgeShift = (direction, pair) =>
  direction.end(pair.after.box) - direction.end(pair.before.box);

const movesAcrossLikeItsParent = (pair, direction) =>
  equalWithinTolerance(direction.across(pair.diff), direction.across(pair.parent.diff));

// A pair is pushed only by a sibling that stood in front of it before the change, so a column that
// grew beside it is never the reason it dropped.
const isPushedByMatchedSibling = (pair, sibling, direction) =>
  movesAcrossLikeItsParent(pair, direction) &&
  equalWithinTolerance(direction.along(pair.diff), endEdgeShift(direction, sibling)) &&
  isNoLaterThan(direction.end(sibling.before.box), direction.start(pair.before.box));

const nearestMatchedSiblingBefore = (pair) => {
  for (let index = pair.index - 1; index >= 0; index -= 1) {
    const sibling = pair.parent.children[index];
    if (sibling.kind === "pair") return sibling;
  }
  return null;
};

// Where the content in front of the pair ends in one tree: the end edge of the nearest matched
// sibling, or the parent's own start edge when there is none.
const leadEdgeOf = (pair, direction, side) => {
  const lead = nearestMatchedSiblingBefore(pair);
  if (lead === null) return direction.start(pair.parent[side].box);
  return direction.end(lead[side].box);
};

const gapInOtherTree = (pair, direction, otherSide) =>
  direction.start(pair[otherSide].box) - leadEdgeOf(pair, direction, otherSide);

// An added or removed sibling explains a push only when the gap between it and the pair is the same
// as the gap in front of the pair in the other tree, and the sibling does not stand further from its
// lead than that gap, so a pair that moved further than the sibling is tall is not credited to it.
const isPushedByAddedOrRemovedSibling = (pair, sibling, direction) => {
  if (!movesAcrossLikeItsParent(pair, direction)) return false;
  const [holdingSide, otherSide] =
    sibling.kind === "added" ? ["after", "before"] : ["before", "after"];
  const siblingEnd = direction.end(sibling.node.box);
  const pairStart = direction.start(pair[holdingSide].box);
  if (!isNoLaterThan(siblingEnd, pairStart)) return false;
  const otherGap = gapInOtherTree(pair, direction, otherSide);
  if (!equalWithinTolerance(pairStart - siblingEnd, otherGap)) return false;
  const gapInFrontOfSibling =
    direction.start(sibling.node.box) - leadEdgeOf(pair, direction, holdingSide);
  return isNoLaterThan(gapInFrontOfSibling, otherGap);
};

const isPushedBy = (pair, sibling, direction) =>
  sibling.kind === "pair"
    ? isPushedByMatchedSibling(pair, sibling, direction)
    : isPushedByAddedOrRemovedSibling(pair, sibling, direction);

const itemBefore = (pair) => (pair.index > 0 ? pair.parent.children[pair.index - 1] : null);

// The item that sits right before the pair among its siblings, whether that is a matched sibling
// or an added or removed one.
const sourceOfPushedPlace = (pair) => {
  if (pair.parent === null) return null;
  const sibling = itemBefore(pair);
  if (sibling === null) return null;
  if (sibling.kind === "pair" && !sibling.changed) return null;
  return DIRECTIONS.some((direction) => isPushedBy(pair, sibling, direction)) ? sibling : null;
};

const pusherOf = (pair) => (keepsItsSize(pair) ? sourceOfPushedPlace(pair) : null);

const hasExplainedPlace = (pair) =>
  keepsItsPlace(pair) || movesLikeItsParent(pair) || sourceOfPushedPlace(pair) !== null;

// A pair whose width changed by as much as its parent's, at the parent's left edge, was stretched
// by a parent that itself changed.
const isStretched = (pair) =>
  pair.parent !== null &&
  pair.parent.changed &&
  exceedsTolerance(pair.diff.width) &&
  equalWithinTolerance(pair.diff.width, pair.parent.diff.width) &&
  equalWithinTolerance(pair.diff.x, pair.parent.diff.x);

const isPseudoElement = (node) => node.tag === "::before" || node.tag === "::after";

const nodeOnSide = (item, side) => {
  if (item.kind === "pair") return item[side];
  const holdingSide = item.kind === "added" ? "after" : "before";
  return holdingSide === side ? item.node : null;
};

const nodesOf = (item) => (item.kind === "pair" ? [item.before, item.after] : [item.node]);

// A pseudo element is only approximated and an out-of-flow child takes no room in its parent, and on
// the width axis a child stretched by the parent only repeats the parent's width. None of them can
// explain the size of the parent.
const canExplainSizeOn = (child, direction) => {
  if (nodesOf(child).some((node) => isPseudoElement(node) || node.outOfFlow)) return false;
  return !(direction === HORIZONTAL && child.kind === "pair" && isStretched(child));
};

// The space between an edge of the element and the nearest edge of the children that can explain its
// size, on both sides of one axis. Null when no such child is recorded on that side.
const innerSpacesOf = (pair, direction, side) => {
  const boxes = pair.children
    .filter((child) => canExplainSizeOn(child, direction))
    .map((child) => nodeOnSide(child, side)?.box)
    .filter((childBox) => childBox !== undefined);
  if (boxes.length === 0) return null;
  const nearestStart = Math.min(...boxes.map(direction.start));
  const furthestEnd = Math.max(...boxes.map(direction.end));
  const ownBox = pair[side].box;
  return {
    leading: nearestStart - direction.start(ownBox),
    trailing: direction.end(ownBox) - furthestEnd,
  };
};

// An element that got bigger is explained by its content only when neither inner space grew, and one
// that got smaller only when neither shrank. With no child that can explain the size on one side the
// content explains nothing.
const innerSpacesFollowSize = (pair, direction) => {
  const before = innerSpacesOf(pair, direction, "before");
  const after = innerSpacesOf(pair, direction, "after");
  if (before === null || after === null) return false;
  const sizeSign = Math.sign(pair.diff[direction.size]);
  return ["leading", "trailing"].every((side) => {
    const change = after[side] - before[side];
    return !exceedsTolerance(change) || Math.sign(change) !== sizeSign;
  });
};

const canCauseParentChange = (child) =>
  child.kind !== "pair" || (child.changed && !isCarried(child));

const isCauseOnAxis = (child, direction) =>
  canCauseParentChange(child) && canExplainSizeOn(child, direction);

const explainingChildOn = (pair, direction) => {
  if (!innerSpacesFollowSize(pair, direction)) return null;
  return pair.children.find((child) => isCauseOnAxis(child, direction)) ?? null;
};

const changedDirectionsOf = (pair) =>
  DIRECTIONS.filter((direction) => exceedsTolerance(pair.diff[direction.size]));

const earlierChild = (first, second) => (first.index <= second.index ? first : second);

// Every axis the pair changed on needs its own explaining child, and the pair follows the first.
const growthCauseOf = (pair) => {
  if (!hasExplainedPlace(pair)) return null;
  const directions = changedDirectionsOf(pair);
  if (directions.length === 0) return null;
  const causes = directions.map((direction) => explainingChildOn(pair, direction));
  if (causes.includes(null)) return null;
  return causes.reduce(earlierChild);
};

const keepsOrExplainsItsHeight = (pair) =>
  !exceedsTolerance(pair.diff.height) || explainingChildOn(pair, VERTICAL) !== null;

const stretcherOf = (pair) => {
  if (!isStretched(pair) || !hasExplainedPlace(pair)) return null;
  return keepsOrExplainsItsHeight(pair) ? pair.parent : null;
};

const followedItemOf = (item) => {
  if (item.kind !== "pair") return null;
  if (isCarried(item)) return item.parent;
  return pusherOf(item) ?? stretcherOf(item) ?? growthCauseOf(item);
};

// Walks each chain from the first unresolved item in document order. A chain that returns to an
// item already on it has no explained end, so the item where it closes is an origin.
const resolveOrigins = (changedItems) => {
  const originOf = new Map();
  for (const start of changedItems) {
    if (originOf.has(start)) continue;
    const path = [];
    const onPath = new Set();
    let current = start;
    let origin = null;
    while (origin === null) {
      if (originOf.has(current)) {
        origin = originOf.get(current);
        break;
      }
      path.push(current);
      onPath.add(current);
      const next = followedItemOf(current);
      if (next === null || onPath.has(next)) {
        origin = current;
      } else {
        current = next;
      }
    }
    for (const item of path) originOf.set(item, origin);
  }
  return originOf;
};

const largestShiftOf = (pair) => Math.max(Math.abs(pair.diff.x), Math.abs(pair.diff.y));

const largestResizeOf = (pair) => Math.max(Math.abs(pair.diff.width), Math.abs(pair.diff.height));

const followerStatsOf = (changedItems, originOf) => {
  const stats = new Map();
  const statsOf = (origin) => {
    if (!stats.has(origin)) stats.set(origin, { count: 0, maxShift: 0, maxResize: 0 });
    return stats.get(origin);
  };
  for (const item of changedItems) {
    const origin = originOf.get(item);
    if (origin !== item) {
      const originStats = statsOf(origin);
      originStats.count += 1;
      originStats.maxShift = Math.max(originStats.maxShift, largestShiftOf(item));
      originStats.maxResize = Math.max(originStats.maxResize, largestResizeOf(item));
    }
    if (item.kind !== "pair") statsOf(item).count += countNodes(item.node) - 1;
  }
  return stats;
};

// ---------------------------------------------------------------- the report

const ancestorPairsOf = (item) => {
  const ancestors = [];
  for (let pair = item.parent; pair !== null; pair = pair.parent) ancestors.push(pair);
  return ancestors;
};

const nodeLabel = (node) => {
  const id = node.id ? `#${node.id}` : "";
  const classes = node.classes.map((name) => `.${name}`).join("");
  return `${node.tag}${id}${classes}`;
};

const nodeOf = (item) => {
  if (item.kind === "pair") return item.after;
  return item.node;
};

const placeOf = (item) => {
  const side = item.kind === "removed" ? "before" : "after";
  const nearest = ancestorPairsOf(item).slice(0, PLACE_ANCESTOR_COUNT);
  const labels = nearest.reverse().map((pair) => nodeLabel(pair[side]));
  labels.push(nodeLabel(nodeOf(item)));
  const text = nodeOf(item).text.slice(0, PLACE_TEXT_LENGTH);
  return text === "" ? labels.join(" > ") : `${labels.join(" > ")} "${text}"`;
};

const nodesToMatchAgainst = (item) => {
  const own = item.kind === "pair" ? [item.before, item.after] : [item.node];
  const ancestors = ancestorPairsOf(item).flatMap((pair) => [pair.before, pair.after]);
  return [...own, ...ancestors];
};

const selectorsOf = (allowances) =>
  allowances.map((allowance, index) => {
    if (allowance === null) return null;
    const selector = parseElementSelector(allowance.element);
    if (selector === null) throw new Error(`allowance ${index}: element "${allowance.element}"`);
    return selector;
  });

const excusingAllowanceOf = (item, selectors) => {
  const nodes = nodesToMatchAgainst(item);
  const index = selectors.findIndex(
    (selector) => selector !== null && nodes.some((node) => nodeMatchesSelector(node, selector)),
  );
  return index === -1 ? null : index;
};

const beforeBoxOf = (item) => {
  if (item.kind === "pair") return item.before.box;
  return item.kind === "removed" ? item.node.box : null;
};

const afterBoxOf = (item) => {
  if (item.kind === "pair") return item.after.box;
  return item.kind === "added" ? item.node.box : null;
};

const describeOrigin = (item, followerStats, selectors) => {
  const stats = followerStats.get(item);
  return {
    kind: item.kind === "pair" ? "moved" : item.kind,
    place: placeOf(item),
    before: beforeBoxOf(item),
    after: afterBoxOf(item),
    followerCount: stats?.count ?? 0,
    maxFollowerShift: stats?.maxShift ?? 0,
    maxFollowerResize: stats?.maxResize ?? 0,
    allowedBy: excusingAllowanceOf(item, selectors),
  };
};

const refuseUnchangedOrigins = (changedItems, originOf) => {
  for (const item of changedItems) {
    const origin = originOf.get(item);
    if (isChangedItem(origin)) continue;
    throw new Error(
      `layout-diff: the origin of ${placeOf(item)} is ${placeOf(origin)}, which did not change`,
    );
  }
};

const refuseAllowancesCarriedByBody = (roots, selectors, allowances) => {
  selectors.forEach((selector, index) => {
    if (selector === null || selector.tag !== null) return;
    if (!roots.some((root) => nodeMatchesSelector(root, selector))) return;
    throw new AllowanceRefusal(
      `allowance ${index}: element "${allowances[index].element}" is carried by the body of the page`,
    );
  });
};

const changedCountOf = (changedItems) =>
  changedItems.reduce((sum, item) => sum + (item.kind === "pair" ? 1 : countNodes(item.node)), 0);

/**
 * `allowances` holds, per entry of the allowance file, the entry when it applies to this page and
 * size and null when it does not, so an index here is an index of the file.
 */
export const compareEntry = (before, after, allowances = []) => {
  const root = buildPair(before, after, null, 0);
  const changedItems = itemsInOrder(root).filter(isChangedItem);
  const originOf = resolveOrigins(changedItems);
  refuseUnchangedOrigins(changedItems, originOf);
  const followerStats = followerStatsOf(changedItems, originOf);
  const selectors = selectorsOf(allowances);
  refuseAllowancesCarriedByBody([before, after], selectors, allowances);
  const origins = changedItems
    .filter((item) => originOf.get(item) === item)
    .map((item) => describeOrigin(item, followerStats, selectors));
  const usedAllowances = [...new Set(origins.map((origin) => origin.allowedBy))]
    .filter((index) => index !== null)
    .sort((first, second) => first - second);
  return { origins, changedCount: changedCountOf(changedItems), usedAllowances };
};
