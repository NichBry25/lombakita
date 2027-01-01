import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anchoredCountAboveFloor, liveAnchorItems } from "./live-anchor-item.mjs";

let folder = "";

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "live-anchor-item-"));
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

const registerHolding = (name: string, headLines: string[]): string => {
  const path = join(folder, `${name}.md`);
  const text = ["### Open", ...headLines, ""].join("\n");
  writeFileSync(path, text);
  return path;
};

const usable = (id: string, block = "A"): string =>
  `- **${id} [LOW] → Step 1.1 Block ${block}.** A made-up item.`;

describe("liveAnchorItems", () => {
  it("returns the first items asked for, in the order of the file, each with its own id", () => {
    const register = registerHolding("order", [
      usable("ITEM-2"),
      usable("ITEM-3"),
      usable("ITEM-4"),
    ]);

    const items = liveAnchorItems(register, 2);

    expect(items.map((item) => item.id)).toEqual(["ITEM-2", "ITEM-3"]);
  });

  it("passes over both entries of an id that has one under `### Open` and one elsewhere", () => {
    const register = registerHolding("two-entries", [
      usable("ITEM-1"),
      usable("ITEM-2"),
      "### Still open",
      "- **ITEM-1 [LOW]** → Step 1.1 Block B. A made-up item.",
    ]);

    const items = liveAnchorItems(register, 1);

    expect(items.map((item) => item.id)).toEqual(["ITEM-2"]);
    expect(() => liveAnchorItems(register, 2)).toThrow(
      /1 id has more than one unmarked anchored head line/,
    );
  });

  it("passes over a marked item, an item without an anchor and a head line that stands twice", () => {
    const register = registerHolding("passed-over", [
      "- **ITEM-1 [LOW] → Step 1.1 Block A. · DISCHARGED 2000-01-01.** A made-up item.",
      "- **ITEM-2 [LOW]** A made-up item.",
      usable("ITEM-3"),
      usable("ITEM-3"),
      usable("ITEM-4"),
      usable("ITEM-5"),
    ]);

    const items = liveAnchorItems(register, 2);

    expect(items.map((item) => item.id)).toEqual(["ITEM-4", "ITEM-5"]);
  });

  it("passes over an item in a `## ` block that follows `### Open`, until `### Open` again", () => {
    const register = registerHolding("section-end", [
      "## A later block",
      usable("ITEM-1"),
      "### Open",
      usable("ITEM-2"),
    ]);

    const items = liveAnchorItems(register, 1);

    expect(items.map((item) => item.id)).toEqual(["ITEM-2"]);
  });

  it("passes over an item whose withdrawal mark is bold", () => {
    const register = registerHolding("bold-withdrawal", [
      "- **ITEM-1 [LOW] → Step 1.1 Block A. · **WITHDRAWN 2000-01-01.** A made-up item.",
      usable("ITEM-2"),
    ]);

    const items = liveAnchorItems(register, 1);

    expect(items.map((item) => item.id)).toEqual(["ITEM-2"]);
  });

  it("passes over an item whose arrow stands in its title and not after the severity", () => {
    const register = registerHolding("arrow-in-title", [
      "- **ITEM-1 [LOW] A title → Step 1.1 Block A.** A made-up item.",
      usable("ITEM-2"),
    ]);

    const items = liveAnchorItems(register, 1);

    expect(items.map((item) => item.id)).toEqual(["ITEM-2"]);
  });

  it("refuses, naming the count needed and the count found, when there are too few", () => {
    const register = registerHolding("too-few", [usable("ITEM-1"), usable("ITEM-2")]);

    expect(() => liveAnchorItems(register, 3)).toThrow(/needs 3 item\(s\).* found 2\./);
  });
});

describe("anchoredCountAboveFloor", () => {
  const floorLine = "  PASS  41  live debt ids carrying an anchor that names a step and a block";
  const raiseNote = "  (up 7 — raise the bound to 41)";

  it("reads the count above the floor from the gate's line", () => {
    const gateOutput = `obligations\n${floorLine}${raiseNote}\n`;

    expect(anchoredCountAboveFloor(gateOutput)).toBe(7);
  });

  it("reads no count above the floor from the line without the part in brackets", () => {
    const gateOutput = `obligations\n${floorLine}\n`;

    expect(anchoredCountAboveFloor(gateOutput)).toBe(0);
  });

  it("refuses a text without the line", () => {
    expect(() => anchoredCountAboveFloor("obligations\n")).toThrow(/no readable passing line/);
  });
});
