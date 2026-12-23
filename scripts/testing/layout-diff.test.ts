// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  LAYOUT_TOLERANCE_PX,
  compareEntry,
  parseAllowances,
  type LayoutBox,
  type LayoutNode,
} from "./layout-diff.mjs";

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
  box: nodeBox,
  children,
  ...extra,
});

const sumOfFollowers = (origins: { followerCount: number }[]) =>
  origins.reduce((sum, origin) => sum + origin.followerCount, 0);

const stackOf = (firstHeight: number, secondY: number, rootHeight: number) =>
  node("div", box(0, 0, 400, rootHeight), [
    node("div", box(0, 0, 400, firstHeight), [], { text: "first" }),
    node("div", box(0, secondY, 400, 50), [], { text: "second" }),
  ]);

const cardOf = (cardHeight: number, buttonHeight: number) =>
  node("div", box(0, 0, 300, 600), [
    node("section", box(0, 0, 300, cardHeight), [node("button", box(16, 16, 100, buttonHeight))], {
      classes: ["card"],
    }),
  ]);

describe("compareEntry", () => {
  it("reports nothing for two equal trees", () => {
    const tree = stackOf(50, 50, 100);
    const result = compareEntry(tree, structuredClone(tree));
    expect(result.origins).toHaveLength(0);
    expect(result.changedCount).toBe(0);
  });

  it("reports a 2px shift and not a 1px shift", () => {
    const before = node("body", box(0, 0, 400, 400), [node("a", box(10, 10, 80, 20))]);
    const shifted = (by: number) =>
      node("body", box(0, 0, 400, 400), [node("a", box(10, 10 + by, 80, 20))]);
    expect(LAYOUT_TOLERANCE_PX).toBe(1);
    expect(compareEntry(before, shifted(2)).origins).toHaveLength(1);
    expect(compareEntry(before, shifted(1)).origins).toHaveLength(0);
  });

  it("counts a pushed page under the element that grew", () => {
    const before = node("div", box(0, 0, 400, 150), [
      node("div", box(0, 0, 400, 50), [], { text: "first" }),
      node("div", box(0, 50, 400, 50), [], { text: "second" }),
      node("div", box(0, 100, 400, 50), [], { text: "third" }),
    ]);
    const after = node("div", box(0, 0, 400, 170), [
      node("div", box(0, 0, 400, 70), [], { text: "first" }),
      node("div", box(0, 70, 400, 50), [], { text: "second" }),
      node("div", box(0, 120, 400, 50), [], { text: "third" }),
    ]);
    const { origins } = compareEntry(before, after);
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toContain('"first"');
    expect(origins[0]?.followerCount).toBe(3);
  });

  it("counts what an added tile pushes under the tile", () => {
    const before = node("div", box(0, 0, 400, 150), [
      node("h2", box(0, 0, 400, 50), [], { text: "Title" }),
      node("div", box(0, 50, 400, 100), [], { text: "Block" }),
    ]);
    const after = node("div", box(0, 0, 400, 210), [
      node("div", box(0, 0, 400, 60), [], { text: "Tile" }),
      node("h2", box(0, 60, 400, 50), [], { text: "Title" }),
      node("div", box(0, 110, 400, 100), [], { text: "Block" }),
    ]);
    const { origins } = compareEntry(before, after);
    expect(origins).toHaveLength(1);
    expect(origins[0]?.kind).toBe("added");
    expect(origins[0]?.followerCount).toBe(3);
  });

  it("reports a sibling that moved further than the element before it grew", () => {
    const { origins } = compareEntry(stackOf(50, 50, 100), stackOf(70, 80, 130));
    expect(origins).toHaveLength(2);
    expect(origins.map((origin) => origin.place)).toEqual([
      expect.stringContaining('"first"'),
      expect.stringContaining('"second"'),
    ]);
  });

  it("keeps a control's own resize visible inside a grown card", () => {
    const { origins } = compareEntry(cardOf(100, 40), cardOf(108, 48));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toBe("div > section.card > button");
  });

  it("compares a changed label with its old element", () => {
    const before = node("div", box(0, 0, 400, 100), [
      node("button", box(10, 10, 80, 30), [], { text: "Simpan" }),
    ]);
    const after = node("div", box(0, 0, 400, 100), [
      node("button", box(10, 10, 150, 30), [], { text: "Simpan perubahan" }),
    ]);
    const { origins } = compareEntry(before, after);
    expect(origins).toHaveLength(1);
    expect(origins[0]?.kind).toBe("moved");
  });

  it("accounts for every changed element", () => {
    const before = node("div", box(0, 0, 1000, 300), [
      node("div", box(0, 0, 1000, 100), [
        node("p", box(0, 0, 1000, 50), [], { text: "a" }),
        node("p", box(0, 50, 1000, 50), [], { text: "b" }),
      ]),
      node("div", box(0, 100, 1000, 40), [
        node("button", box(0, 100, 100, 40), [], { text: "x" }),
        node("button", box(100, 100, 100, 40), [], { text: "y" }),
      ]),
      node("footer", box(0, 140, 1000, 60)),
    ]);
    const after = node("div", box(0, 0, 1000, 350), [
      node("div", box(0, 0, 1000, 150), [
        node("p", box(0, 0, 1000, 50), [], { text: "a" }),
        node("p", box(0, 50, 1000, 50), [], { text: "b" }),
        node("p", box(0, 100, 1000, 50), [], { text: "c" }),
      ]),
      node("div", box(0, 150, 1000, 40), [
        node("button", box(0, 150, 120, 40), [], { text: "x" }),
        node("button", box(120, 150, 100, 40), [], { text: "y" }),
      ]),
      node("footer", box(0, 190, 1000, 60)),
    ]);
    const result = compareEntry(before, after);
    expect(result.origins.map((origin) => origin.kind)).toEqual(["added", "moved"]);
    expect(result.changedCount).toBe(7);
    expect(result.changedCount).toBe(result.origins.length + sumOfFollowers(result.origins));
  });

  it("reports a card that grew more than its content", () => {
    const { origins } = compareEntry(cardOf(100, 40), cardOf(140, 48));
    expect(origins).toHaveLength(2);
    expect(origins[0]?.place).toBe("div > section.card");
    expect(origins[1]?.place).toBe("div > section.card > button");
  });

  it("keeps a card with spare room under its content's growth", () => {
    const { origins } = compareEntry(cardOf(100, 40), cardOf(110, 60));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toBe("div > section.card > button");
  });

  it("gives the largest shift among the elements that follow an origin", () => {
    const { origins } = compareEntry(stackOf(50, 50, 100), stackOf(70, 70, 120));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.followerCount).toBe(2);
    expect(origins[0]?.maxFollowerShift).toBe(20);
  });

  it("excuses an origin only inside the allowed element", () => {
    const withTable = (rowY: number, noteY: number) =>
      node("div", box(0, 0, 600, 400), [
        node("table", box(0, 0, 600, 200), [node("tr", box(0, rowY, 600, 40))], {
          classes: ["ui-table"],
        }),
        node("p", box(0, noteY, 600, 40)),
      ]);
    const allowances = parseAllowances([
      { pages: ".", size: "both", element: "table.ui-table", reason: "the table is redesigned" },
    ]);
    const { origins, usedAllowances } = compareEntry(
      withTable(10, 300),
      withTable(30, 330),
      allowances,
    );
    expect(origins).toHaveLength(2);
    expect(origins[0]?.allowedBy).toBe(0);
    expect(origins[1]?.allowedBy).toBeNull();
    expect(usedAllowances).toEqual([0]);
  });
});

describe("parseAllowances", () => {
  const valid = { pages: "^01-", size: "both", element: "#aksi", reason: "approved" };

  it("returns one allowance per entry", () => {
    const parsed = parseAllowances([valid, { ...valid, element: ".page-card", size: "390x844" }]);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.pages.test("01-home")).toBe(true);
    expect(parsed[1]?.size).toBe("390x844");
  });

  it("refuses an allowance it cannot classify", () => {
    expect(() => parseAllowances({ pages: "." })).toThrow("expected an array");
    expect(() => parseAllowances([valid, "text"])).toThrow(/allowance 1: /);
    expect(() => parseAllowances([valid, { ...valid, extra: 1 }])).toThrow(
      /allowance 1: unknown key "extra"/,
    );
    expect(() => parseAllowances([{ pages: ".", size: "both", element: "p" }])).toThrow(
      /allowance 0: missing key "reason"/,
    );
    expect(() => parseAllowances([valid, valid, { ...valid, pages: "(" }])).toThrow(
      /allowance 2: pages "\(" is not a valid regular expression/,
    );
    expect(() => parseAllowances([{ ...valid, size: "1024x768" }])).toThrow(/allowance 0: size/);
    expect(() => parseAllowances([valid, { ...valid, element: "div > p" }])).toThrow(
      /allowance 1: element "div > p"/,
    );
    expect(() => parseAllowances([{ ...valid, element: "" }])).toThrow(/allowance 0: element/);
    expect(() => parseAllowances([valid, { ...valid, reason: "  " }])).toThrow(
      /allowance 1: reason is empty/,
    );
  });
});
