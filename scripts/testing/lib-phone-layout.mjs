/*
 * The three faults of a phone layout that are measurable rather than a matter of taste, shared by
 * the walks that open pages at phone width:
 *
 *   overflow  — the document scrolls horizontally, which nothing on a phone should do
 *   wide      — an element extends past the viewport edge (the "too close to the border" report)
 *   target    — an interactive control smaller than the 44x44px minimum touch target
 */
import { finding } from "./finding-classes.mjs";

/** Runs inside the page, so it reads nothing from this module. */
export function readPhoneLayoutInPage() {
  const vw = document.documentElement.clientWidth;
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : "";
    const cls =
      typeof el.className === "string" && el.className
        ? `.${el.className.trim().split(/\s+/).slice(0, 3).join(".")}`
        : "";
    return `${el.tagName.toLowerCase()}${id}${cls}`;
  };

  // An element wider than the screen is only a fault if it actually paints past the edge. A
  // marquee track is deliberately thousands of pixels wide inside a clipping parent, and that is
  // correct — so walk up and skip anything already clipped by an ancestor.
  const isClipped = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const o = getComputedStyle(p);
      if (o.overflowX === "hidden" || o.overflowX === "auto" || o.overflowX === "scroll") {
        return true;
      }
    }
    return false;
  };

  const wide = [];
  for (const el of document.querySelectorAll("body *")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.position === "fixed") continue;
    if (r.right <= vw + 1 && r.left >= -1) continue;
    if (isClipped(el)) continue;
    // Only report the outermost offender; a wide parent makes every child look wide too.
    if (!wide.some((w) => w.el.contains(el))) wide.push({ el, r });
  }

  const small = [];
  // The 44x44 minimum governs CONTROLS, not inline text links — a card title or a link inside a
  // sentence is prose, and padding it to 44px would wreck the typography it lives in. Buttons,
  // icon buttons, and form controls are the set the rule is about.
  const controls =
    "button, [role=button], input:not([type=hidden]), select, textarea, .ui-button, .ui-icon-button, a[class*='button']";
  for (const el of document.querySelectorAll(controls)) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    // A visually-hidden file input is driven by a visible label or button; that control is the
    // real target and gets measured on its own.
    if (el.matches(".sr-only, .pf-visually-hidden") || el.getAttribute("aria-hidden") === "true") {
      continue;
    }
    // A link drawn inline ends a sentence, so it is prose even when it carries a button class.
    if (el.matches("a") && getComputedStyle(el).display === "inline") continue;
    // A checkbox or radio inside a label is tapped through the whole label, so the label is the
    // real target. Measure that instead of the 16px box the browser draws.
    const label = el.closest("label");
    const box = label && label.contains(el) ? label.getBoundingClientRect() : r;
    // A control drawn smaller than 44px keeps its press area as an empty, absolutely placed
    // ::before or ::after band (the house pattern, see .info-hint-button), so the band is
    // measured with the box. A pseudo-element with text, such as an icon button's tooltip, is
    // not a band.
    const bands = ["::before", "::after"]
      .map((pseudo) => getComputedStyle(el, pseudo))
      .filter((band) => band.content === '""' && band.position === "absolute");
    const width = Math.max(box.width, ...bands.map((band) => parseFloat(band.width) || 0));
    const height = Math.max(box.height, ...bands.map((band) => parseFloat(band.height) || 0));
    if (width < 44 || height < 44) {
      small.push({
        descriptor: describe(el),
        width: Math.round(width),
        height: Math.round(height),
      });
    }
  }

  const uniqueSmall = [];
  const seenSmall = new Set();
  for (const entry of small) {
    const identity = `${entry.descriptor} ${entry.width}x${entry.height}`;
    if (seenSmall.has(identity)) continue;
    seenSmall.add(identity);
    uniqueSmall.push(entry);
  }

  return {
    scrollWidth: document.documentElement.scrollWidth,
    viewport: vw,
    // Both edges travel out of the browser, because the `wide` magnitude is the overshoot in
    // whichever direction it goes and only `left` can describe the one scrollWidth cannot see.
    wide: wide.map(({ el, r }) => ({
      descriptor: describe(el),
      right: Math.round(r.right),
      left: Math.round(r.left),
    })),
    small: uniqueSmall,
    smallTotal: small.length,
  };
}

/**
 * Keyed findings, collapsed. Three sibling `section.content-section` elements past the edge
 * produce the same descriptor, and three entries under one key would make the baseline unable to
 * tell them apart — a "healed" report would fire on the wrong one. One key, with how many
 * elements matched it.
 */
export const collapseByKey = () => {
  const byKey = new Map();
  const add = (built) => {
    const existing = byKey.get(built.key);
    if (!existing) {
      byKey.set(built.key, { ...built, occurrences: 1 });
      return;
    }
    existing.occurrences += 1;
    // The WORST of the collapsed siblings, not the first one measured. Keeping the first would let
    // the worst instance hide behind a better one that happened to be walked earlier.
    if (built.magnitude > existing.magnitude) existing.magnitude = built.magnitude;
  };
  return { add, findings: () => [...byKey.values()] };
};

const overflows = (page) => page.scrollWidth > page.viewport + 1;

export const hasPhoneFault = (page) =>
  overflows(page) || page.wide.length > 0 || page.small.length > 0;

/** Prints the phone faults of one page reading and hands each to `add` as a finding. */
export const reportPhoneFaults = (page, add) => {
  if (!hasPhoneFault(page)) return;

  if (overflows(page)) {
    console.log(`  OVERFLOW  scrollWidth ${page.scrollWidth} > viewport ${page.viewport}`);
    add(
      finding(
        "overflow",
        `${page.id}|${page.width}|overflow`,
        { scrollWidth: page.scrollWidth },
        { viewport: page.viewport },
      ),
    );
  }

  // THE COUNT IS THE FINDING; the listing is a convenience. Printing six of eighteen and no total
  // let a reader fix six things and believe they were done — measured at 18 undersized controls on
  // the competition editor, 16 unique, six printed, no number anywhere saying so.
  console.log(
    `  ${page.wide.length} element(s) past the viewport edge, ${page.small.length} ` +
      `undersized control(s) (${page.smallTotal} including repeats)`,
  );
  for (const w of page.wide.slice(0, 6)) {
    console.log(`  WIDE      ${w.descriptor} left=${w.left} right=${w.right}`);
  }
  if (page.wide.length > 6) console.log(`  WIDE      …and ${page.wide.length - 6} more`);
  for (const s of page.small.slice(0, 6)) {
    console.log(`  TARGET    ${s.descriptor} ${s.width}x${s.height}`);
  }
  if (page.small.length > 6) console.log(`  TARGET    …and ${page.small.length - 6} more`);

  // Keyed on the ELEMENT, with the measurement carried as a magnitude rather than folded into
  // the key. Keying on the size would churn on a pixel and nobody would re-take the baseline;
  // carrying no size at all is what let a 40x40 control shrink to 12x12 under a green run.
  for (const w of page.wide) {
    add(
      finding(
        "wide",
        `${page.id}|${page.width}|wide|${w.descriptor}`,
        { right: w.right, left: w.left, viewport: page.viewport },
        { right: w.right, left: w.left },
      ),
    );
  }
  for (const s of page.small) {
    add(
      finding(
        "target",
        `${page.id}|${page.width}|target|${s.descriptor}`,
        { width: s.width, height: s.height },
        { size: `${s.width}x${s.height}` },
      ),
    );
  }
};
