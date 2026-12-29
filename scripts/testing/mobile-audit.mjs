/*
 * Mobile layout audit. Walks the page inventory at phone width and reports the three faults that
 * are measurable rather than a matter of taste:
 *
 *   overflow  — the document scrolls horizontally, which nothing on a phone should do
 *   wide      — an element extends past the viewport edge (the "too close to the border" report)
 *   target    — an interactive control smaller than the 44x44px minimum touch target
 *
 * Taste still needs eyes; this finds the things eyes miss and proves the fixes landed.
 *
 * It walks the inventory once per width in MOBILE_VIEWPORTS (lib-browser.mjs), because one width
 * is not mobile. See that declaration for what the single width was hiding.
 *
 * Three things it does before it will report anything, each of which it used to skip:
 *   - refuses outright unless the browser is loading the stylesheet on disk (lib-css-fingerprint)
 *   - opens collapsed sections, whose contents are ABSENT from the DOM rather than hidden
 *   - fails the run on a page it could not measure, instead of counting it toward the total
 */
import {
  launch,
  contextFor,
  MOBILE_VIEWPORTS,
  settle,
  expandCollapsibles,
  orGiveUp,
  CLOSE_PAGE_BUDGET_MS,
  CLOSE_BROWSER_BUDGET_MS,
} from "./lib-browser.mjs";
import { preflightOrRefuse } from "./lib-css-fingerprint.mjs";
import { finishAudit } from "./lib-audit-baseline.mjs";
import {
  readPhoneLayoutInPage,
  collapseByKey,
  hasPhoneFault,
  reportPhoneFaults,
} from "./lib-phone-layout.mjs";
import { PAGES } from "./pages.mjs";
import { BASE, USERS } from "./seeds.mjs";

const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const targets = PAGES.filter((p) => !filter || filter.test(p.id));

const browser = await launch();
const contexts = new Map();
const measured = [];
const unmeasurable = [];
let preflightDone = false;

for (const spec of targets) {
  const key = spec.as ?? "anon";
  if (!contexts.has(key)) {
    contexts.set(key, await contextFor(browser, spec.as ? USERS[spec.as].email : null));
  }
  const page = await contexts.get(key).newPage();
  // A fresh NAVIGATION per width, not one load measured three times. A component that sizes itself
  // on mount keeps the decision it made at the width it mounted at, so a page that was resized
  // under the measurement would report the 390px layout under a 360px key. The viewport is set
  // first and the document is loaded after it, so every reading describes a document that rendered
  // at the width it is filed under. Three navigations per page is what that costs.
  for (const viewport of MOBILE_VIEWPORTS) {
    await page.setViewportSize(viewport);
    try {
      await page.goto(`${BASE}${spec.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
      // Heavy forms measure mid-layout at shorter waits and report phantom 25px-tall inputs.
      await settle(page);
      // Once, on the first page that loads: everything after this depends on the browser seeing the
      // stylesheet the working tree holds, and there is no point measuring 104 more pages against a
      // stylesheet that is not the one under test.
      if (!preflightDone) {
        await preflightOrRefuse(page, "mobile-audit");
        preflightDone = true;
      }
      await expandCollapsibles(page);
      const reading = await page.evaluate(readPhoneLayoutInPage);
      // The key this reading gets filed under names the width it was taken at, so it has to be the
      // width that was set. A document reporting a different clientWidth means something took the
      // viewport away from the audit, and a reading filed under a width it was not measured at is
      // worse than no reading.
      if (reading.viewport !== viewport.width) {
        unmeasurable.push({
          id: `${spec.id}@${viewport.width}`,
          reason: `viewport set to ${viewport.width}px, document reports ${reading.viewport}px`,
        });
      } else {
        measured.push({ id: spec.id, path: spec.path, width: viewport.width, ...reading });
      }
    } catch (error) {
      unmeasurable.push({
        id: `${spec.id}@${viewport.width}`,
        reason: String(error).slice(0, 160),
      });
    }
  }
  await orGiveUp(page.close(), CLOSE_PAGE_BUDGET_MS);
}

await orGiveUp(browser.close(), CLOSE_BROWSER_BUDGET_MS);

/**
 * Prints the report and returns its findings. Called by `finishAudit` only once the run has been
 * established as one that measured everything it claims to describe.
 */
const measure = () => {
  const collected = collapseByKey();
  for (const page of measured) {
    if (!hasPhoneFault(page)) continue;
    console.log(`\n${page.id} @ ${page.width}px  (${page.path})`);
    reportPhoneFaults(page, collected.add);
  }

  const findings = collected.findings();
  // One line per width. A single combined total would let a width with nothing wrong carry one that
  // is broken on every page, which is the arithmetic that made 390 look like an answer.
  for (const { width } of MOBILE_VIEWPORTS) {
    const atWidth = measured.filter((page) => page.width === width);
    const dirty = new Set(
      findings.filter((f) => f.key.split("|")[1] === String(width)).map((f) => f.key.split("|")[0]),
    );
    console.log(`\n${atWidth.length - dirty.size}/${atWidth.length} pages clean at ${width}px.`);
  }
  return findings;
};

finishAudit({
  name: "mobile-audit",
  measure,
  unmeasurable,
  note: `${MOBILE_VIEWPORTS.map((v) => v.width).join("/")}px viewports, ${targets.length} pages`,
});
