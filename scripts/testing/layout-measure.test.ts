// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LayoutBox, LayoutNode } from "./layout-diff.mjs";

const SCRIPT = "scripts/testing/layout-measure.mjs";
const REFUSED = 2;
const SIZES = ["1440x900", "390x844"];

const tempFolders: string[] = [];

afterEach(() => {
  for (const folder of tempFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const makeFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), "layout-measure-test-"));
  tempFolders.push(folder);
  return folder;
};

const box = (x: number, y: number, width: number, height: number): LayoutBox => ({
  x,
  y,
  width,
  height,
});

const node = (
  tag: string,
  nodeBox: LayoutBox,
  children: LayoutNode[] = [],
  extra: Partial<LayoutNode> = {},
): LayoutNode => ({
  tag,
  id: "",
  classes: [],
  name: "",
  text: "",
  outOfFlow: false,
  box: nodeBox,
  children,
  ...extra,
});

const pageWithButtonAt = (buttonY: number): LayoutNode =>
  node("body", box(0, 0, 1440, 900), [
    node("main", box(0, 0, 1440, 400), [
      node("button", box(10, buttonY, 100, 40), [], { text: "Simpan" }),
    ]),
  ]);

// The first block grows by `growth` and pushes the second one down by as much. Both sit in a
// section that grows with them, and the body keeps its size.
const pageWithGrowingBlock = (growth: number): LayoutNode =>
  node("body", box(0, 0, 1440, 900), [
    node("section", box(0, 0, 1440, 100 + growth), [
      node("div", box(0, 0, 1440, 50 + growth), [], { classes: ["first"], text: "one" }),
      node("div", box(0, 50 + growth, 1440, 50), [], { text: "two" }),
    ]),
  ]);

const pageWithCard = (cardHeight: number, buttonHeight: number): LayoutNode =>
  node("body", box(0, 0, 1440, 900), [
    node("section", box(0, 0, 300, cardHeight), [node("button", box(16, 16, 100, buttonHeight))], {
      classes: ["card"],
    }),
  ]);

const pageWithButtonBox = (buttonBox: LayoutBox): LayoutNode =>
  node("body", box(0, 0, 1440, 900), [
    node("main", box(0, 0, 1440, 400), [node("button", buttonBox, [], { text: "Simpan" })]),
  ]);

const pageWithCardAndText = (cardWidth: number): LayoutNode =>
  node("body", box(0, 0, 1440, 900), [
    node(
      "section",
      box(0, 0, cardWidth, 60),
      [node("p", box(16, 16, 100, 20), [], { text: "one" })],
      {
        classes: ["card"],
      },
    ),
  ]);

const allowedLineOf = (output: string, pagePrefix: string) => {
  const allowedBlock = output.split("allowed:\n")[1] ?? "";
  return allowedBlock.split("\n").find((text) => text.includes(pagePrefix)) ?? "";
};

const pageWithBlocks = (secondTag: string): LayoutNode =>
  node("body", box(0, 0, 1440, 900), [
    node("h2", box(0, 0, 1440, 50), [], { text: "Title" }),
    node(secondTag, box(0, 50, 1440, 50), [], { text: "Second" }),
  ]);

interface Outcome {
  status: number;
  finalPath: string;
}

interface CaptureEntry {
  id: string;
  path: string;
  error: string | null;
  outcomes: Record<string, Outcome>;
  trees: Record<string, LayoutNode>;
}

const entryOf = (
  id: string,
  tree: LayoutNode,
  overrides: Partial<CaptureEntry> = {},
  outcomeAt: Record<string, Partial<Outcome>> = {},
): CaptureEntry => {
  const trees = Object.fromEntries(SIZES.map((size) => [size, structuredClone(tree)]));
  const outcomes = Object.fromEntries(
    SIZES.map((size) => [size, { status: 200, finalPath: `/${id}`, ...outcomeAt[size] }]),
  );
  return { id, path: `/${id}`, error: null, outcomes, trees, ...overrides };
};

const writeCapture = (entries: CaptureEntry[]) => {
  const folder = makeFolder();
  for (const entry of entries)
    writeFileSync(join(folder, `${entry.id}.json`), JSON.stringify(entry));
  return folder;
};

const writeAllowances = (allowances: unknown) => {
  const file = join(makeFolder(), "allowances.json");
  writeFileSync(file, JSON.stringify(allowances));
  return file;
};

const compare = (before: string, after: string, allowancesFile?: string) => {
  const args = [SCRIPT, "compare", before, after, ...(allowancesFile ? [allowancesFile] : [])];
  const result = spawnSync(process.execPath, args, {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 20_000,
  });
  return { status: result.status, out: result.stdout, err: result.stderr };
};

const lastLineOf = (text: string) => text.trim().split("\n").at(-1);

describe("layout-measure compare", () => {
  it("exits 0 on two equal captures", () => {
    const entries = [entryOf("01-home", pageWithButtonAt(10))];
    const result = compare(writeCapture(entries), writeCapture(entries));
    expect(result.status).toBe(0);
    expect(lastLineOf(result.out)).toBe(
      "layout-measure: 1 pages compared, 0 elements changed, 0 origins, 0 allowed, 0 findings",
    );
  });

  it("exits 1 on a moved element and 0 when it is allowed", () => {
    const before = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const after = writeCapture([entryOf("01-home", pageWithButtonAt(30))]);

    const unallowed = compare(before, after);
    expect(unallowed.status).toBe(1);
    expect(unallowed.out).toContain("01-home 1440x900");
    expect(lastLineOf(unallowed.out)).toBe(
      "layout-measure: 1 pages compared, 2 elements changed, 2 origins, 0 allowed, 2 findings",
    );

    const allowances = writeAllowances([
      { pages: "^01-home$", size: "both", element: "button", reason: "the button moves" },
    ]);
    const allowed = compare(before, after, allowances);
    expect(allowed.status).toBe(0);
    expect(lastLineOf(allowed.out)).toBe(
      "layout-measure: 1 pages compared, 2 elements changed, 2 origins, 2 allowed, 0 findings",
    );
  });

  it("prints an allowed origin with its largest follower shift", () => {
    const before = writeCapture([entryOf("02-competitions", pageWithGrowingBlock(0))]);
    const after = writeCapture([entryOf("02-competitions", pageWithGrowingBlock(20))]);
    const allowances = writeAllowances([
      { pages: "competitions", size: "1440x900", element: ".first", reason: "the block grows" },
      { pages: "competitions", size: "390x844", element: ".first", reason: "the block grows" },
    ]);
    const result = compare(before, after, allowances);
    expect(result.status).toBe(0);
    expect(result.out).toContain("allowed:");
    const line = result.out.split("\n").find((text) => text.includes("02-competitions 1440x900"));
    expect(line).toContain("moved");
    expect(line).toContain("size w+0 h+20");
    expect(line).toContain("followers 2, largest follower shift 20");
    expect(line).toContain("allowance 0");
  });

  it("prints how far an allowed element moved", () => {
    const allowances = writeAllowances([
      { pages: "^01-home$", size: "both", element: "button", reason: "the button moves" },
    ]);
    const wrappedBefore = pageWithButtonBox(box(188, 10, 100, 40));
    const wrappedAfter = pageWithButtonBox(box(10, 58, 100, 40));
    const wrapped = compare(
      writeCapture([entryOf("01-home", wrappedBefore)]),
      writeCapture([entryOf("01-home", wrappedAfter)]),
      allowances,
    );
    expect(wrapped.status).toBe(0);
    expect(allowedLineOf(wrapped.out, "01-home 1440x900")).toContain("shift x-178 y+48");

    const droppedBefore = pageWithCard(100, 40);
    const droppedAfter = pageWithCard(220, 40);
    droppedAfter.children[0].children[0].box = box(16, 136, 100, 40);
    const dropped = compare(
      writeCapture([entryOf("01-home", droppedBefore)]),
      writeCapture([entryOf("01-home", droppedAfter)]),
      allowances,
    );
    const droppedLine = allowedLineOf(dropped.out, "01-home 1440x900");
    expect(droppedLine).toContain("size w+0 h+0, shift x+0 y+120");
  });

  it("prints how much the largest follower of an allowed element was resized", () => {
    const allowances = writeAllowances([
      { pages: "^01-home$", size: "both", element: ".divider", reason: "a divider is added" },
    ]);
    const widenedBefore = pageWithCardAndText(300);
    const widenedAfter = pageWithCardAndText(600);
    widenedAfter.children[0].children.push(
      node("hr", box(0, 40, 600, 2), [], { classes: ["divider"] }),
    );
    const widened = compare(
      writeCapture([entryOf("01-home", widenedBefore)]),
      writeCapture([entryOf("01-home", widenedAfter)]),
      allowances,
    );
    const dividerLine = allowedLineOf(widened.out, "01-home 1440x900");
    expect(dividerLine).toContain("added");
    expect(dividerLine).toContain("largest follower resize 300");
  });

  it("reports a card that grew more than its content", () => {
    const before = writeCapture([entryOf("01-home", pageWithCard(100, 40))]);
    const after = writeCapture([entryOf("01-home", pageWithCard(140, 48))]);
    const result = compare(before, after);
    expect(result.status).toBe(1);
    expect(result.out).toContain("moved body > section.card\n");
    expect(result.out).toContain("moved body > section.card > button\n");
    expect(lastLineOf(result.out)).toContain("4 origins, 0 allowed, 4 findings");
  });

  it("reports an added and a removed element", () => {
    const before = writeCapture([entryOf("01-home", pageWithBlocks("p"))]);
    const after = writeCapture([entryOf("01-home", pageWithBlocks("footer"))]);
    const result = compare(before, after);
    expect(result.status).toBe(1);
    expect(result.out).toContain('removed body > p "Second"');
    expect(result.out).toContain('added body > footer "Second"');
    expect(lastLineOf(result.out)).toContain("4 origins, 0 allowed, 4 findings");
  });

  it("refuses an allowance for a class that the body of the page carries", () => {
    const page = pageWithButtonAt(10);
    page.classes = ["min-h-full"];
    const folder = writeCapture([entryOf("01-home", page)]);
    const allowances = writeAllowances([
      { pages: ".", size: "both", element: ".min-h-full", reason: "approved" },
    ]);
    const result = compare(folder, folder, allowances);
    expect(result.status).toBe(REFUSED);
    expect(result.err).toContain('allowance 0: element ".min-h-full"');
  });

  it("refuses captures of different pages", () => {
    const home = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const other = writeCapture([entryOf("02-competitions", pageWithButtonAt(10))]);
    const differentPages = compare(home, other);
    expect(differentPages.status).toBe(REFUSED);
    expect(differentPages.err).toContain("01-home is in");

    const oneSize = entryOf("01-home", pageWithButtonAt(10));
    delete oneSize.trees["390x844"];
    const differentSizes = compare(home, writeCapture([oneSize]));
    expect(differentSizes.status).toBe(REFUSED);
    expect(differentSizes.err).toContain("holds sizes");
  });

  it("refuses an empty capture", () => {
    const entries = [entryOf("01-home", pageWithButtonAt(10))];
    const empty = makeFolder();
    const result = compare(writeCapture(entries), empty);
    expect(result.status).toBe(REFUSED);
    expect(result.err).toContain("holds no entries");
  });

  it("refuses an entry with an error", () => {
    const good = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const broken = writeCapture([
      entryOf("01-home", pageWithButtonAt(10), { error: "Error: timeout", trees: {} }),
    ]);
    const result = compare(good, broken);
    expect(result.status).toBe(REFUSED);
    expect(result.err).toContain("holds an error: Error: timeout");
  });

  it("refuses a tree with no elements", () => {
    const good = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const bare = writeCapture([entryOf("01-home", node("body", box(0, 0, 1440, 900)))]);
    const result = compare(good, bare);
    expect(result.status).toBe(REFUSED);
    expect(result.err).toContain("holds no element below body");
  });

  it("refuses an allowance file it cannot read", () => {
    const entries = [entryOf("01-home", pageWithButtonAt(10))];
    const folder = writeCapture(entries);
    const invalid = writeAllowances([{ pages: ".", size: "both", element: "button" }]);
    const result = compare(folder, folder, invalid);
    expect(result.status).toBe(REFUSED);
    expect(result.err).toContain('allowance 0: missing key "reason"');
  });

  it("refuses an entry that holds no outcome for a size", () => {
    const good = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const noOutcome = entryOf("01-home", pageWithButtonAt(10));
    delete noOutcome.outcomes["390x844"];
    const result = compare(good, writeCapture([noOutcome]));
    expect(result.status).toBe(REFUSED);
    expect(result.err).toContain("holds no outcome at 390x844");
  });

  it("reports a changed final path", () => {
    const before = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const after = writeCapture([
      entryOf("01-home", pageWithButtonAt(10), {}, { "1440x900": { finalPath: "/auth/sign-in" } }),
    ]);
    const result = compare(before, after);
    expect(result.status).toBe(1);
    expect(result.out).toContain(
      "01-home 1440x900: final path /01-home before, /auth/sign-in after",
    );
    expect(lastLineOf(result.out)).toContain("1 findings");
  });

  it("reports a changed HTTP status", () => {
    const before = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const after = writeCapture([
      entryOf("01-home", pageWithButtonAt(10), {}, { "1440x900": { status: 500 } }),
    ]);
    const result = compare(before, after);
    expect(result.status).toBe(1);
    expect(result.out).toContain("01-home 1440x900: HTTP status 200 before, 500 after");
  });

  it("reports a status that differs at one size", () => {
    const before = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const after = writeCapture([
      entryOf("01-home", pageWithButtonAt(10), {}, { "390x844": { status: 500 } }),
    ]);
    const result = compare(before, after);
    expect(result.status).toBe(1);
    expect(result.out).toContain("01-home 390x844: HTTP status 200 before, 500 after");
    expect(result.out).not.toContain("01-home 1440x900: HTTP status");
    expect(lastLineOf(result.out)).toContain("1 findings");
  });

  it("lists a page that landed on another path in both captures once and counts no finding", () => {
    const redirected = () =>
      writeCapture([
        entryOf(
          "01-home",
          pageWithButtonAt(10),
          {},
          {
            "1440x900": { finalPath: "/auth/sign-in" },
            "390x844": { finalPath: "/auth/sign-in" },
          },
        ),
      ]);
    const result = compare(redirected(), redirected());
    expect(result.status).toBe(0);
    expect(result.out.match(/redirected in both:/g)).toHaveLength(1);
    expect(result.out.match(/01-home .*\/auth\/sign-in/g)).toHaveLength(1);
    expect(lastLineOf(result.out)).toContain("0 findings");
  });

  it("reports an allowance that excused nothing", () => {
    const entries = [entryOf("01-home", pageWithButtonAt(10))];
    const folder = writeCapture(entries);
    const allowances = writeAllowances([
      { pages: ".", size: "both", element: "table.ui-table", reason: "never used" },
    ]);
    const result = compare(folder, folder, allowances);
    expect(result.status).toBe(1);
    expect(result.out).toContain("allowance 0 excused nothing");
    expect(lastLineOf(result.out)).toContain("1 findings");
  });

  it("prints how many entries it skipped", () => {
    const folder = writeCapture([entryOf("01-home", pageWithButtonAt(10))]);
    const result = spawnSync(process.execPath, [SCRIPT, "capture", folder, "^01-home$"], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(result.status).toBe(0);
    expect(lastLineOf(result.stdout)).toMatch(
      /^layout-measure: 1 entries in .+, 0 with an error, 1 skipped, \d+ s$/,
    );
  });

  it("prints a usage line and exits 2 for an unknown command", () => {
    const result = spawnSync(process.execPath, [SCRIPT, "compare"], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(result.status).toBe(REFUSED);
    expect(result.stderr).toContain("usage:");
  });
});
