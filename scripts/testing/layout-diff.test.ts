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
  outOfFlow: false,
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

describe("compareEntry follows and origins", () => {
  const cardWithButtonAt = (cardHeight: number, buttonY: number) =>
    node("div", box(0, 0, 300, 600), [
      node("section", box(0, 0, 300, cardHeight), [node("button", box(16, buttonY, 100, 40))], {
        classes: ["card"],
      }),
    ]);

  it("reports a card whose leading space grew above an allowed button", () => {
    const allowances = parseAllowances([
      { pages: ".", size: "both", element: "button", reason: "the button moves" },
    ]);
    const { origins } = compareEntry(
      cardWithButtonAt(100, 16),
      cardWithButtonAt(140, 56),
      allowances,
    );
    expect(origins.map((origin) => origin.place)).toEqual([
      "div > section.card",
      "div > section.card > button",
    ]);
    expect(origins.map((origin) => origin.allowedBy)).toEqual([null, 0]);
  });

  it("reports a paragraph that moved further than the badge before it", () => {
    const page = (children: LayoutNode[]) => node("div", box(0, 0, 400, 700), children);
    const heading = node("h2", box(0, 0, 400, 40), [], { text: "Title" });
    const badge = node("span", box(0, 40, 400, 10), [], { text: "New" });
    const paragraphAt = (y: number) => node("p", box(0, y, 400, 100), [], { text: "Body" });

    const movedDown = compareEntry(
      page([heading, paragraphAt(40)]),
      page([heading, badge, paragraphAt(440)]),
    );
    expect(movedDown.origins.map((origin) => origin.kind)).toEqual(["added", "moved"]);
    expect(movedDown.origins[1]?.place).toContain('"Body"');

    const movedUp = compareEntry(
      page([heading, paragraphAt(440)]),
      page([heading, badge, paragraphAt(50)]),
    );
    expect(movedUp.origins.map((origin) => origin.kind)).toEqual(["added", "moved"]);
    expect(movedUp.origins[1]?.place).toContain('"Body"');
  });

  it("reports a column that dropped beside a grown column", () => {
    const columns = (leftHeight: number, rightY: number, rootHeight: number) =>
      node("div", box(0, 0, 800, rootHeight), [
        node("section", box(0, 0, 400, leftHeight), [], { text: "left" }),
        node("section", box(400, rightY, 400, 100), [], { text: "right" }),
      ]);
    const { origins } = compareEntry(columns(100, 0, 100), columns(300, 200, 300));
    expect(origins.map((origin) => origin.place)).toEqual([
      expect.stringContaining('"left"'),
      expect.stringContaining('"right"'),
    ]);
  });

  it("reports a widened card and not the table that stretched with it", () => {
    const cardWithTable = (cardWidth: number) =>
      node("div", box(0, 0, 1000, 400), [
        node(
          "section",
          box(0, 0, cardWidth, 200),
          [node("table", box(16, 16, cardWidth - 32, 100))],
          { classes: ["card"] },
        ),
      ]);
    const { origins } = compareEntry(cardWithTable(300), cardWithTable(600));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toBe("div > section.card");
    expect(origins[0]?.followerCount).toBe(1);
  });

  it("reports a text-only card that grew by more than the badge added to it", () => {
    const card = (cardHeight: number, children: LayoutNode[]) =>
      node("div", box(0, 0, 300, 600), [
        node("section", box(0, 0, 300, cardHeight), children, {
          classes: ["card"],
          text: "Hello",
        }),
      ]);
    const badge = node("span", box(0, 0, 60, 10), [], { text: "New" });
    const { origins, changedCount } = compareEntry(card(60, []), card(460, [badge]));
    expect(origins.map((origin) => origin.place)).toEqual([
      'div > section.card "Hello"',
      'div > section.card > span "New"',
    ]);
    expect(changedCount).toBe(origins.length + sumOfFollowers(origins));
  });

  it("counts what a removed tile pulls up under the tile", () => {
    const before = node("div", box(0, 0, 400, 210), [
      node("div", box(0, 0, 400, 60), [], { text: "Tile" }),
      node("h2", box(0, 60, 400, 50), [], { text: "Title" }),
      node("div", box(0, 110, 400, 100), [], { text: "Block" }),
    ]);
    const after = node("div", box(0, 0, 400, 150), [
      node("h2", box(0, 0, 400, 50), [], { text: "Title" }),
      node("div", box(0, 50, 400, 100), [], { text: "Block" }),
    ]);
    const { origins } = compareEntry(before, after);
    expect(origins).toHaveLength(1);
    expect(origins[0]?.kind).toBe("removed");
    expect(origins[0]?.followerCount).toBe(3);
  });

  it("counts a sideways push under the button that grew", () => {
    const row = (firstWidth: number) =>
      node("div", box(0, 0, 600, 40), [
        node("button", box(0, 0, firstWidth, 40), [], { text: "one" }),
        node("button", box(firstWidth, 0, 100, 40), [], { text: "two" }),
        node("button", box(firstWidth + 100, 0, 100, 40), [], { text: "three" }),
      ]);
    const { origins } = compareEntry(row(100), row(130));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toContain('"one"');
    expect(origins[0]?.followerCount).toBe(2);
    expect(origins[0]?.maxFollowerShift).toBe(30);
  });

  it("reports a text that moved inside an unchanged button", () => {
    const button = (textX: number) =>
      node("body", box(0, 0, 400, 100), [
        node("button", box(10, 10, 100, 40), [
          node("#text", box(textX, 20, 40, 20), [], { text: "Simpan" }),
        ]),
      ]);
    const { origins } = compareEntry(button(30), button(60));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toBe('body > button > #text "Simpan"');
  });

  it("ends a chain that returns to itself at one origin", () => {
    const card = (width: number, height: number, tableHeight: number, paragraphHeight: number) =>
      node("div", box(0, 0, 1000, 600), [
        node(
          "section",
          box(0, 0, width, height),
          [
            node("table", box(16, 16, width - 32, tableHeight), [
              node("p", box(16, 16, 200, paragraphHeight)),
            ]),
            node("button", box(16, 16 + tableHeight + 54, width === 300 ? 100 : 130, 40), [], {
              text: "go",
            }),
          ],
          { classes: ["card"] },
        ),
      ]);
    const result = compareEntry(card(300, 200, 100, 50), card(600, 260, 160, 110));
    const places = result.origins.map((origin) => origin.place);
    const cycleOrigins = places.filter(
      (place) => place.endsWith("section.card") || place.endsWith("table"),
    );
    expect(cycleOrigins).toHaveLength(1);
    expect(result.changedCount).toBe(result.origins.length + sumOfFollowers(result.origins));
  });
});

describe("compareEntry follows only what changed and counts only what can explain a size", () => {
  const allowOnly = (element: string) =>
    parseAllowances([{ pages: ".", size: "both", element, reason: "approved" }]);

  it("does not let a box follow a parent that stayed within the tolerance", () => {
    const boxInBox = (parentWidth: number, childWidth: number) =>
      node("body", box(0, 0, 400, 400), [
        node("div", box(0, 0, parentWidth, 40), [node("div", box(0, 0, childWidth, 20))]),
      ]);
    const result = compareEntry(boxInBox(300, 300), boxInBox(300.9, 301.8));
    expect(result.changedCount).toBe(1);
    expect(result.origins).toHaveLength(1);
    expect(result.origins[0]?.place).toBe("body > div > div");
  });

  it("reports a card that widened by more than the badge in it grew", () => {
    const card = (cardWidth: number, badgeWidth: number) =>
      node("body", box(0, 0, 1440, 600), [
        node(
          "section",
          box(0, 0, cardWidth, 60),
          [
            node("h2", box(0, 0, cardWidth, 30), [], { text: "Title" }),
            node("span", box(0, 30, badgeWidth, 20), [], { classes: ["badge"], text: "New" }),
          ],
          { classes: ["card"] },
        ),
      ]);
    const { origins } = compareEntry(card(400, 40), card(700, 42), allowOnly(".badge"));
    expect(origins.map((origin) => origin.place)).toEqual([
      "body > section.card",
      'body > section.card > span.badge "New"',
    ]);
    expect(origins.map((origin) => origin.allowedBy)).toEqual([null, 0]);
  });

  describe("a card whose top padding grew above an allowed button", () => {
    const cardWith = (topPadding: number, leftOver: LayoutNode) =>
      node("body", box(0, 0, 300, 600), [
        node(
          "section",
          box(0, 0, 300, 48 + topPadding),
          [node("button", box(16, topPadding, 100, 40)), leftOver],
          { classes: ["card"] },
        ),
      ]);
    const expectCardAndAllowedButton = (leftOver: LayoutNode) => {
      const { origins } = compareEntry(
        cardWith(8, leftOver),
        cardWith(48, leftOver),
        allowOnly("button"),
      );
      expect(origins.map((origin) => origin.place)).toEqual([
        "body > section.card",
        "body > section.card > button",
      ]);
      expect(origins.map((origin) => origin.allowedBy)).toEqual([null, 0]);
    };

    it("is reported when the card has an ::after", () => {
      expectCardAndAllowedButton(node("::after", box(0, 0, 300, 0), [], { text: '""' }));
    });

    it("is reported when the card has an absolute mark at its top", () => {
      expectCardAndAllowedButton(node("i", box(0, 0, 6, 6), [], { outOfFlow: true }));
    });
  });

  it("reports a card that grew while only an out-of-flow child of it changed", () => {
    const card = (cardHeight: number, markHeight: number) =>
      node("body", box(0, 0, 300, 600), [
        node("section", box(0, 0, 300, cardHeight), [
          node("i", box(0, 0, 6, markHeight), [], { outOfFlow: true }),
        ]),
      ]);
    const { origins } = compareEntry(card(100, 6), card(140, 46));
    expect(origins.map((origin) => origin.place)).toEqual(["body > section", "body > section > i"]);
  });

  describe("a paragraph that moved further than a badge with a large margin above it", () => {
    const page = (children: LayoutNode[]) => node("div", box(0, 0, 400, 700), children);
    const heading = node("h2", box(0, 0, 400, 40), [], { text: "Title" });
    const farBadge = node("span", box(0, 440, 400, 10), [], { text: "New" });
    const paragraphAt = (y: number) => node("p", box(0, y, 400, 100), [], { text: "Body" });

    it("is reported when the badge is added", () => {
      const { origins } = compareEntry(
        page([heading, paragraphAt(40)]),
        page([heading, farBadge, paragraphAt(450)]),
      );
      expect(origins.map((origin) => origin.kind)).toEqual(["added", "moved"]);
    });

    it("is reported when the badge is removed", () => {
      const { origins } = compareEntry(
        page([heading, farBadge, paragraphAt(450)]),
        page([heading, paragraphAt(40)]),
      );
      expect(origins.map((origin) => origin.kind)).toEqual(["removed", "moved"]);
    });
  });

  it("reports the content of a form control that moved inside an unchanged input", () => {
    const input = (paddingLeft: number) =>
      node("body", box(0, 0, 400, 100), [
        node("input", box(10, 10, 300, 44), [
          node("#control", box(10 + paddingLeft, 10, 300 - paddingLeft, 44)),
        ]),
      ]);
    const { origins } = compareEntry(input(8), input(40));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toBe("body > input > #control");
  });

  it("reports a pseudo element that moved inside an unchanged element", () => {
    const knob = (offset: number) =>
      node("body", box(0, 0, 400, 100), [
        node("span", box(0, 0, 60, 24), [node("::after", box(2 + offset, 2, 20, 20))]),
      ]);
    const { origins } = compareEntry(knob(0), knob(30));
    expect(origins).toHaveLength(1);
    expect(origins[0]?.place).toBe("body > span > ::after");
  });

  describe("an allowance for a class or an id that the body of the page carries", () => {
    const page = (id: string, classes: string[]) =>
      node("body", box(0, 0, 400, 400), [node("div", box(0, 0, 100, 40))], { id, classes });

    it("is refused when the body carries the class in the before tree", () => {
      expect(() =>
        compareEntry(page("", ["min-h-full"]), page("", []), allowOnly(".min-h-full")),
      ).toThrow('allowance 0: element ".min-h-full"');
    });

    it("is refused when the body carries the id in the after tree", () => {
      expect(() => compareEntry(page("", []), page("top", []), allowOnly("#top"))).toThrow(
        'allowance 0: element "#top"',
      );
    });

    it("is kept when the body carries neither", () => {
      expect(() =>
        compareEntry(page("", ["min-h-full"]), page("", ["min-h-full"]), allowOnly(".card")),
      ).not.toThrow();
    });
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

  it("refuses an allowance as wide as the page", () => {
    for (const element of ["body", "html", "main", "div", "section"]) {
      expect(() => parseAllowances([valid, { ...valid, element }])).toThrow(
        new RegExp(`allowance 1: element "${element}"`),
      );
    }
    expect(() => parseAllowances([{ ...valid, element: "div.card" }])).not.toThrow();
    expect(() => parseAllowances([{ ...valid, element: "#hero" }])).not.toThrow();
  });

  it("refuses an allowance for body or html whatever classes it has", () => {
    for (const element of ["body.min-h-full", "html.dark", "body#top"]) {
      expect(() => parseAllowances([valid, { ...valid, element }])).toThrow(
        new RegExp(`allowance 1: element "${element}"`),
      );
    }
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
