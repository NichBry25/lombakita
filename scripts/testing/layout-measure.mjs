/**
 * Layout measurement: proves which elements of the site moved or changed size between two captures.
 *
 *   node layout-measure.mjs capture FOLDER [REGEX]
 *       Records the box of every visible element of every gallery entry (PAGES and STATE_PAGES,
 *       filtered by REGEX on id or path) at 1440x900 and 390x844 in the light theme. One JSON file
 *       per entry lands in FOLDER and nothing else does, so captures of entries that share none may
 *       run at the same time into one folder. Resumable: an entry whose file exists and holds no
 *       error is skipped, and the last line says how many were.
 *
 *   node layout-measure.mjs compare BEFORE AFTER [ALLOWANCES_FILE]
 *       Reports where a layout change starts. Exit 0 with no finding, 1 with a finding, 2 when it
 *       refuses to compare.
 *
 * The comparison itself is layout-diff.mjs. No option widens its tolerance or skips a page.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { AllowanceRefusal, compareEntry, parseAllowances } from "./layout-diff.mjs";
import { readTreeInPage } from "./lib-layout-tree.mjs";

const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];
const THEME = "light";
// The gallery's wait after it replays an interaction.
const AFTER_INTERACT_MS = 500;
const REFUSED_EXIT = 2;
const STATE_FOLDER_PREFIX = "layout-measure-";

class Refusal extends Error {}

const sizeLabel = (size) => `${size.width}x${size.height}`;

const entryFileOf = (folder, id) => join(folder, `${id}.json`);

// ---------------------------------------------------------------- capture

const loadCaptureTools = async () => {
  const browser = await import("./lib-browser.mjs");
  const run = await import("./lib-gallery-run.mjs");
  const fingerprint = await import("./lib-css-fingerprint.mjs");
  const pages = await import("./pages.mjs");
  const statePages = await import("./state-pages.mjs");
  return { browser, run, fingerprint, entries: [...pages.PAGES, ...statePages.STATE_PAGES] };
};

const writeEntryFile = (folder, entry) => {
  writeFileSync(entryFileOf(folder, entry.id), JSON.stringify(entry));
};

const finalPathOf = (url) => (url ? new URL(url).pathname : "");

const ownPathOf = (entryPath) => entryPath.split("?")[0];

const loadPageAtSize = async (page, tools, entry, size) => {
  await page.setViewportSize(size);
  // Set before the visit: the home hero swaps random tiles on a timer until it sees reduced motion,
  // and a swap that ran before the query changed leaves a different page on every load.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const visited = await tools.browser.visit(page, entry.path);
  await tools.browser.settle(page);
  if (entry.interact) {
    await entry.interact(page);
    await page.waitForTimeout(AFTER_INTERACT_MS);
  }
  await tools.browser.setTheme(page, THEME);
  return visited;
};

const makeEntryCapturer = (folder, tools) => {
  let preflightDone = false;
  const preflightOnce = async (page) => {
    if (preflightDone) return;
    await tools.fingerprint.preflightOrRefuse(page, "layout-measure");
    preflightDone = true;
  };
  return async (browserInstance, contexts, entry) => {
    const context = await tools.run.contextOf(browserInstance, contexts, entry);
    const { page, consoleErrors } = await tools.run.openPage(context);
    try {
      const trees = {};
      const outcomes = {};
      let firstVisit = null;
      for (const size of SIZES) {
        const label = sizeLabel(size);
        const visited = await loadPageAtSize(page, tools, entry, size);
        firstVisit ??= visited;
        await preflightOnce(page);
        outcomes[label] = { status: visited.status, finalPath: finalPathOf(visited.url) };
        trees[label] = await page.evaluate(readTreeInPage);
      }
      const outcome = tools.run.visitOutcome(entry, firstVisit, consoleErrors);
      writeEntryFile(folder, {
        id: entry.id,
        path: entry.path,
        error: null,
        outcomes,
        trees,
      });
      return { ...entry, ...outcome };
    } finally {
      await page.close().catch(() => {});
    }
  };
};

const writeErrorEntryFile = (folder, row) => {
  writeEntryFile(folder, {
    id: row.id,
    path: row.path,
    error: row.error,
    outcomes: {},
    trees: {},
  });
};

const filterOf = (regexText) => {
  const only = regexText ? new RegExp(regexText) : null;
  return (entry) => !only || only.test(entry.id) || only.test(entry.path);
};

// The run loop writes a state file after every entry. It lives in a folder of its own, removed when
// the process ends however it ends, so no file in the capture folder is shared between processes.
const makeStateFolder = () => {
  const stateFolder = mkdtempSync(join(tmpdir(), STATE_FOLDER_PREFIX));
  process.on("exit", () => rmSync(stateFolder, { recursive: true, force: true }));
  return stateFolder;
};

const holdsNoError = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8")).error === null;
  } catch {
    return false;
  }
};

const runCapture = async (folderArgument, regexText) => {
  const folder = resolve(folderArgument);
  const tools = await loadCaptureTools();
  const targets = tools.entries.filter(filterOf(regexText));
  if (targets.length === 0) throw new Refusal("no gallery entry matches the regular expression");

  mkdirSync(folder, { recursive: true });
  const statePath = join(makeStateFolder(), "state.json");
  const state = tools.run.loadState(statePath);
  const isDone = (entry) => holdsNoError(entryFileOf(folder, entry.id));
  const pending = targets.filter((entry) => !isDone(entry));
  const skipped = targets.length - pending.length;
  const capture = makeEntryCapturer(folder, tools);
  const startedAt = Date.now();
  if (pending.length > 0) {
    await tools.run.captureAll(pending, state, { statePath, isDone, capture });
  }

  const failed = pending.map((entry) => state.get(entry.id)).filter((row) => row?.error);
  for (const row of failed) writeErrorEntryFile(folder, row);
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  console.log(
    `layout-measure: ${targets.length} entries in ${folder}, ${failed.length} with an error, ${skipped} skipped, ${seconds} s`,
  );
  return failed.length === 0 ? 0 : 1;
};

// ---------------------------------------------------------------- reading the captures

const readJsonFile = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Refusal(`${file} cannot be read: ${error.message}`);
  }
};

const readCapture = (folder) => {
  const files = existsSync(folder)
    ? readdirSync(folder).filter((name) => name.endsWith(".json"))
    : [];
  if (files.length === 0) throw new Refusal(`${folder} holds no entries`);
  const entries = files.map((name) => readJsonFile(join(folder, name)));
  return new Map(entries.map((entry) => [entry.id, entry]));
};

const refuseUnlessSameEntries = (before, after, folders) => {
  for (const id of before.keys()) {
    if (!after.has(id))
      throw new Refusal(`${id} is in ${folders.before} and not in ${folders.after}`);
  }
  for (const id of after.keys()) {
    if (!before.has(id))
      throw new Refusal(`${id} is in ${folders.after} and not in ${folders.before}`);
  }
};

const holdsAnElement = (tree) => Array.isArray(tree?.children) && tree.children.length > 0;

const holdsAnOutcome = (outcome) =>
  typeof outcome?.status === "number" && typeof outcome?.finalPath === "string";

const refuseUnlessMeasured = (entry, folder) => {
  if (entry.error) throw new Refusal(`${entry.id} in ${folder} holds an error: ${entry.error}`);
  const labels = Object.keys(entry.trees ?? {});
  if (labels.length === 0) throw new Refusal(`${entry.id} in ${folder} holds no tree`);
  for (const label of labels) {
    if (!holdsAnElement(entry.trees[label])) {
      throw new Refusal(`${entry.id} at ${label} in ${folder} holds no element below body`);
    }
    if (!holdsAnOutcome(entry.outcomes?.[label])) {
      throw new Refusal(`${entry.id} in ${folder} holds no outcome at ${label}`);
    }
  }
};

const sizesOf = (entry) => Object.keys(entry.trees).sort().join(",");

const refuseUnlessSameSizes = (before, after) => {
  for (const [id, entry] of before) {
    if (sizesOf(entry) !== sizesOf(after.get(id))) {
      throw new Refusal(
        `${id} holds sizes ${sizesOf(entry)} before and ${sizesOf(after.get(id))} after`,
      );
    }
  }
};

const refuseUnlessComparable = (before, after, folders) => {
  refuseUnlessSameEntries(before, after, folders);
  for (const entry of before.values()) refuseUnlessMeasured(entry, folders.before);
  for (const entry of after.values()) refuseUnlessMeasured(entry, folders.after);
  refuseUnlessSameSizes(before, after);
};

const readAllowances = (file) => {
  if (file === undefined) return [];
  try {
    return parseAllowances(readJsonFile(resolve(file)));
  } catch (error) {
    throw new Refusal(error.message);
  }
};

// ---------------------------------------------------------------- comparing

const allowanceAppliesTo = (allowance, entry, label) => {
  const onPage = allowance.pages.test(entry.id) || allowance.pages.test(entry.path);
  return onPage && (allowance.size === "both" || allowance.size === label);
};

const outcomeFindings = (beforeEntry, afterEntry, label) => {
  const before = beforeEntry.outcomes[label];
  const after = afterEntry.outcomes[label];
  const findings = [];
  if (before.status !== after.status) {
    findings.push(
      `${beforeEntry.id} ${label}: HTTP status ${before.status} before, ${after.status} after`,
    );
  }
  if (before.finalPath !== after.finalPath) {
    findings.push(
      `${beforeEntry.id} ${label}: final path ${before.finalPath} before, ${after.finalPath} after`,
    );
  }
  return findings;
};

// A page that lands on another path in both captures is measured as that other page, which says
// nothing against the change. It is listed so the landing page is not mistaken for the entry.
const redirectedInBothLines = (beforeEntry, afterEntry) => {
  const ownPath = ownPathOf(beforeEntry.path);
  const landedOn = Object.keys(beforeEntry.trees)
    .map((label) => ({ before: beforeEntry.outcomes[label], after: afterEntry.outcomes[label] }))
    .filter(({ before, after }) => before.finalPath === after.finalPath)
    .map(({ before }) => before.finalPath)
    .filter((finalPath) => finalPath !== ownPath);
  if (landedOn.length === 0) return [];
  return [`  ${beforeEntry.id} ${ownPath} lands on ${[...new Set(landedOn)].join(" and ")}`];
};

const boxText = (box) => (box ? `x=${box.x} y=${box.y} w=${box.width} h=${box.height}` : "none");

const rounded = (value) => Math.round(value * 100) / 100;

const signed = (value) => (value >= 0 ? `+${rounded(value)}` : `${rounded(value)}`);

// An added element grew from nothing and a removed one shrank to nothing.
const sizeDifferenceText = (origin) => {
  const before = origin.before ?? { width: 0, height: 0 };
  const after = origin.after ?? { width: 0, height: 0 };
  return `w${signed(after.width - before.width)} h${signed(after.height - before.height)}`;
};

// An added or removed element has no earlier or later place to have moved from.
const ownShiftText = (origin) => {
  if (!origin.before || !origin.after) return null;
  return `shift x${signed(origin.after.x - origin.before.x)} y${signed(origin.after.y - origin.before.y)}`;
};

const followerText = (origin) =>
  `followers ${origin.followerCount}, largest follower shift ${rounded(origin.maxFollowerShift)}, largest follower resize ${rounded(origin.maxFollowerResize)}`;

const openOriginLines = (origin) => [
  `  ${origin.kind} ${origin.place}`,
  `    before ${boxText(origin.before)}`,
  `    after  ${boxText(origin.after)}`,
  `    ${followerText(origin)}`,
];

const allowedOriginLine = (origin, entry, label) => {
  const parts = [
    `  ${entry.id} ${label} ${origin.kind} ${origin.place}`,
    `size ${sizeDifferenceText(origin)}`,
    ownShiftText(origin),
    followerText(origin),
    `allowance ${origin.allowedBy}`,
  ];
  return parts.filter((part) => part !== null).join(", ");
};

const compareTrees = (beforeTree, afterTree, allowances) => {
  try {
    return compareEntry(beforeTree, afterTree, allowances);
  } catch (error) {
    if (error instanceof AllowanceRefusal) throw new Refusal(error.message);
    throw error;
  }
};

const compareSize = (beforeEntry, afterEntry, label, allowances, report) => {
  const applicable = allowances.map((allowance) =>
    allowanceAppliesTo(allowance, beforeEntry, label) ? allowance : null,
  );
  const result = compareTrees(beforeEntry.trees[label], afterEntry.trees[label], applicable);
  for (const index of result.usedAllowances) report.usedAllowances.add(index);
  const open = result.origins.filter((origin) => origin.allowedBy === null);
  const allowed = result.origins.filter((origin) => origin.allowedBy !== null);
  report.changed += result.changedCount;
  report.origins += result.origins.length;
  report.allowed += allowed.length;
  report.findings += open.length;
  report.allowedLines.push(
    ...allowed.map((origin) => allowedOriginLine(origin, beforeEntry, label)),
  );
  if (open.length === 0) return;
  report.lines.push(`${beforeEntry.id} ${label}`, ...open.flatMap(openOriginLines));
};

const compareEntries = (before, after, allowances) => {
  const report = {
    changed: 0,
    origins: 0,
    allowed: 0,
    findings: 0,
    usedAllowances: new Set(),
    lines: [],
    allowedLines: [],
    redirectedLines: [],
  };
  const ids = [...before.keys()].sort();
  for (const id of ids) {
    report.redirectedLines.push(...redirectedInBothLines(before.get(id), after.get(id)));
    for (const label of Object.keys(before.get(id).trees).sort()) {
      const outcome = outcomeFindings(before.get(id), after.get(id), label);
      report.findings += outcome.length;
      report.lines.push(...outcome);
      compareSize(before.get(id), after.get(id), label, allowances, report);
    }
  }
  return { report, pages: ids.length };
};

const unusedAllowanceLines = (allowances, usedAllowances) =>
  allowances
    .map((allowance, index) => ({ allowance, index }))
    .filter(({ index }) => !usedAllowances.has(index))
    .map(
      ({ allowance, index }) =>
        `allowance ${index} excused nothing: pages ${allowance.pages.source}, size ${allowance.size}, element ${allowance.element}`,
    );

const headedBlock = (heading, lines) => (lines.length > 0 ? [heading, ...lines] : []);

const runCompare = (beforeArgument, afterArgument, allowancesFile) => {
  const folders = { before: resolve(beforeArgument), after: resolve(afterArgument) };
  const before = readCapture(folders.before);
  const after = readCapture(folders.after);
  refuseUnlessComparable(before, after, folders);
  const allowances = readAllowances(allowancesFile);

  const { report, pages } = compareEntries(before, after, allowances);
  const unused = unusedAllowanceLines(allowances, report.usedAllowances);
  const findings = report.findings + unused.length;
  const redirectedBlock = headedBlock("redirected in both:", report.redirectedLines);
  const allowedBlock = headedBlock("allowed:", report.allowedLines);
  for (const line of [...report.lines, ...unused, ...redirectedBlock, ...allowedBlock]) {
    console.log(line);
  }
  console.log(
    `layout-measure: ${pages} pages compared, ${report.changed} elements changed, ${report.origins} origins, ${report.allowed} allowed, ${findings} findings`,
  );
  return findings === 0 ? 0 : 1;
};

// ---------------------------------------------------------------- command line

const USAGE =
  "usage: layout-measure.mjs capture FOLDER [REGEX] | layout-measure.mjs compare BEFORE AFTER [ALLOWANCES_FILE]";

const runCommand = async ([command, ...args]) => {
  if (command === "capture" && args.length >= 1 && args.length <= 2) return runCapture(...args);
  if (command === "compare" && args.length >= 2 && args.length <= 3) return runCompare(...args);
  throw new Refusal(USAGE);
};

const main = async () => {
  try {
    process.exit(await runCommand(process.argv.slice(2)));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(`layout-measure: refused, ${error.message}`);
    process.exit(REFUSED_EXIT);
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
