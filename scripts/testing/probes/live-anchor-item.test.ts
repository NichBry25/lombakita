import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { liveAnchorItems } from "./live-anchor-item.mjs";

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
      usable("ITEM-1"),
      usable("ITEM-1", "B"),
      usable("ITEM-2"),
      usable("ITEM-3"),
    ]);

    const items = liveAnchorItems(register, 2);

    expect(items.map((item) => item.id)).toEqual(["ITEM-1", "ITEM-2"]);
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

  it("refuses, naming the count needed and the count found, when there are too few", () => {
    const register = registerHolding("too-few", [usable("ITEM-1"), usable("ITEM-2")]);

    expect(() => liveAnchorItems(register, 3)).toThrow(/needs 3 item\(s\).* found 2\./);
  });
});
