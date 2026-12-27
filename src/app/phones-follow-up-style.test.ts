import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

type CssRule = { selectors: string[]; body: string; queries: string[] };

const PHONE_QUERY = "@media (max-width: 640px)";

const stylesheet = fs
  .readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "");

const normaliseSpace = (text: string): string => text.replace(/\s+/g, " ").trim();

const parseRules = (text: string): CssRule[] => {
  const parsed: CssRule[] = [];
  const openers: { header: string; start: number }[] = [];
  let headerStart = 0;
  text.split("").forEach((character, index) => {
    if (character === "{") {
      openers.push({ header: normaliseSpace(text.slice(headerStart, index)), start: index });
      headerStart = index + 1;
    }
    if (character === "}") {
      const opener = openers.pop();
      if (opener && !opener.header.startsWith("@")) {
        parsed.push({
          selectors: opener.header.split(",").map(normaliseSpace),
          body: text.slice(opener.start + 1, index),
          queries: openers.map((outer) => outer.header),
        });
      }
      headerStart = index + 1;
    }
  });
  return parsed;
};

const rules = parseRules(stylesheet);

const bodiesOf = (selector: string, queries: string[]): string[] =>
  rules
    .filter(
      (rule) =>
        rule.selectors.includes(selector) &&
        rule.queries.length === queries.length &&
        queries.every((query) => rule.queries.includes(query)),
    )
    .map((rule) => rule.body);

const allBodiesOf = (selector: string): string[] =>
  rules.filter((rule) => rule.selectors.includes(selector)).map((rule) => rule.body);

const declarationOf = (body: string, property: string): string | null => {
  const match = body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`));
  return match?.[1] ? normaliseSpace(match[1]) : null;
};

describe("the slide hint on a row that slides sideways", () => {
  it('[data-more-after="true"] fades the end edge by var(--space-9)', () => {
    const [body] = bodiesOf('[data-more-after="true"]', []);

    expect(declarationOf(body ?? "", "mask-image")).toBe(
      "linear-gradient(to right, #000 calc(100% - var(--space-9)), transparent)",
    );
    expect(declarationOf(body ?? "", "-webkit-mask-image")).toContain("var(--space-9)");
  });

  it('[data-more-before="true"] fades the start edge by var(--space-9)', () => {
    const [body] = bodiesOf('[data-more-before="true"]', []);

    expect(declarationOf(body ?? "", "mask-image")).toBe(
      "linear-gradient(to left, #000 calc(100% - var(--space-9)), transparent)",
    );
    expect(declarationOf(body ?? "", "-webkit-mask-image")).toContain("var(--space-9)");
  });

  it("a row with more on both sides fades both edges in one gradient", () => {
    const [body] = bodiesOf('[data-more-before="true"][data-more-after="true"]', []);
    const mask = declarationOf(body ?? "", "mask-image") ?? "";

    expect(mask).toContain("transparent, #000 var(--space-9)");
    expect(mask).toContain("#000 calc(100% - var(--space-9)), transparent");
    expect(declarationOf(body ?? "", "-webkit-mask-image")).toBe(mask);
  });

  it(".section-tabs keeps no mask-image of its own", () => {
    const bodies = allBodiesOf(".section-tabs");

    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.every((body) => !body.includes("mask-image"))).toBe(true);
  });

  it(".admin-nav-links keeps no mask-image of its own", () => {
    const bodies = allBodiesOf(".admin-nav-links");

    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.every((body) => !body.includes("mask-image"))).toBe(true);
  });
});

describe("the poster slider", () => {
  it(".detail-poster-links is gone", () => {
    expect(stylesheet).not.toContain(".detail-poster-links");
  });
});

describe("the timeline arrows on a phone", () => {
  it(".ui-icon-button.deadline-timeline-nav-phone is drawn at var(--space-8) inside the panel", () => {
    const [body] = bodiesOf(".ui-icon-button.deadline-timeline-nav-phone", [PHONE_QUERY]);

    expect(declarationOf(body ?? "", "--icon-button-box")).toBe("var(--space-8)");
    expect(declarationOf(body ?? "", "--icon-button-glyph")).toBe("var(--icon-sm)");
    expect(declarationOf(body ?? "", "position")).toBe("absolute");
  });

  it(".deadline-timeline-nav-phone::before presses over var(--control-height-sm)", () => {
    const [body] = bodiesOf(".deadline-timeline-nav-phone::before", [PHONE_QUERY]);

    expect(declarationOf(body ?? "", "inline-size")).toBe("var(--control-height-sm)");
    expect(declarationOf(body ?? "", "block-size")).toBe("var(--control-height-sm)");
  });

  it(".deadline-timeline-rows-frame > .deadline-timeline-rows keeps a strip the height of the tap area", () => {
    const [body] = bodiesOf(".deadline-timeline-rows-frame > .deadline-timeline-rows", [
      PHONE_QUERY,
    ]);

    expect(declarationOf(body ?? "", "padding-block")).toBe("var(--control-height-sm)");
  });

  it(".deadline-timeline-rows-frame keeps the panel corners at var(--radius-feature)", () => {
    const [body] = bodiesOf(".deadline-timeline-rows-frame", [PHONE_QUERY]);

    expect(declarationOf(body ?? "", "border-radius")).toBe("var(--radius-feature)");
  });
});

describe("Hapus Draf of the repost form", () => {
  it("leaves the bar on a phone and stands at the left where the form ends", () => {
    const [bar] = bodiesOf(".repost-delete-draft-desktop", [PHONE_QUERY]);
    const [end] = bodiesOf(".repost-delete-draft-phone", [PHONE_QUERY]);

    expect(declarationOf(bar ?? "", "display")).toBe("none");
    expect(declarationOf(end ?? "", "justify-self")).toBe("start");
  });

  it("stands in the bar alone on a wider screen", () => {
    const [end] = bodiesOf(".repost-delete-draft-phone", ["@media (min-width: 641px)"]);

    expect(declarationOf(end ?? "", "display")).toBe("none");
  });
});

describe("a pinned table cell that holds an open menu", () => {
  it("rises to var(--z-dropdown) above the pinned cells of the rows below", () => {
    const selector =
      '.ui-table > tbody > tr:not([data-band-row]) > td[data-pin="end"]:has(.menu-button-panel)';
    const [body] = bodiesOf(selector, []);

    expect(declarationOf(body ?? "", "z-index")).toBe("var(--z-dropdown)");
  });
});

describe("the footer line of a table that became cards", () => {
  it("turns transparent below 760 px and keeps its width", () => {
    const [body] = bodiesOf('.ui-table-frame[data-stacked="true"] .ui-table-footer', [
      "@media (max-width: 760px)",
    ]);

    expect(declarationOf(body ?? "", "border-block-start-color")).toBe("transparent");
    expect(body ?? "").not.toContain("border-block-start-width");
    expect(body ?? "").not.toContain("border-block-start:");
  });

  it("a flat stacked table draws no frame of its own", () => {
    const [body] = bodiesOf('.ui-table-frame[data-flat="true"]', []);

    expect(declarationOf(body ?? "", "border")).toBe("0");
    expect(declarationOf(body ?? "", "background")).toBe("transparent");
  });
});

describe("a section that stands straight on a page of cards", () => {
  it("sits 32 px under what stands above it, the 16 px gap plus the rest of the section space", () => {
    const [body] = bodiesOf(".card-stack-page > .ui-page-section", []);

    expect(declarationOf(body ?? "", "margin-block-start")).toBe(
      "calc(var(--space-8) - var(--space-4))",
    );
  });
});

describe("an icon button inside a panel", () => {
  const declaringBodyOf = (selector: string, property: string): string | undefined =>
    allBodiesOf(selector).find((body) => declarationOf(body, property) !== null);

  const panelButtonSelectors = [
    ".remove-row-button",
    ".section-heading > .ui-icon-button",
    ".moderation-note-content > .ui-icon-button",
  ];

  it.each(panelButtonSelectors)("%s is drawn 36 px square at every width", (selector) => {
    const body = declaringBodyOf(selector, "--icon-button-box");

    expect(declarationOf(body ?? "", "--icon-button-box")).toBe("var(--space-9)");
  });

  it.each(panelButtonSelectors)("%s keeps a 44 px press area band", (selector) => {
    const body = declaringBodyOf(`${selector}::before`, "inline-size");

    expect(declarationOf(body ?? "", "inline-size")).toBe("var(--touch-target)");
    expect(declarationOf(body ?? "", "block-size")).toBe("var(--touch-target)");
  });

  it("the row button of an editor list keeps the 44 px it lays out, on a phone too", () => {
    const body = declaringBodyOf(".remove-row-button", "margin");

    expect(declarationOf(body ?? "", "margin")).toBe("var(--icon-button-inset)");
  });

  it("the pen of the staff institutions table is not part of the rule", () => {
    const selectors = rules.flatMap((rule) => rule.selectors);

    expect(
      selectors.some(
        (selector) =>
          selector.includes("institution-row-actions") && selector.includes("icon-button-box"),
      ),
    ).toBe(false);
  });
});

describe("the arrows of a timeline", () => {
  it("are drawn 32 px, as the arrows of the candidate dashboard are", () => {
    const body = allBodiesOf(".arrow-track-arrow").find((candidate) =>
      candidate.includes("--icon-button-box"),
    );

    expect(declarationOf(body ?? "", "--icon-button-box")).toBe("var(--space-8)");
  });

  it("keep a 44 px press area band", () => {
    const [body] = bodiesOf(".arrow-track-arrow::before", []);

    expect(declarationOf(body ?? "", "inline-size")).toBe("var(--touch-target)");
    expect(declarationOf(body ?? "", "block-size")).toBe("var(--touch-target)");
  });
});

describe("an icon button that takes the place of a word control", () => {
  it("is drawn 36 px square and keeps the layout box of the control it replaced", () => {
    const [body] = bodiesOf(".panel-icon-button", []);

    expect(declarationOf(body ?? "", "--icon-button-box")).toBe("var(--space-9)");
    expect(declarationOf(body ?? "", "margin")).toBe("var(--icon-button-inset)");
    expect(declarationOf(body ?? "", "--icon-button-inset")).toBe(
      "calc((var(--touch-target) - var(--space-9)) / 2)",
    );
  });

  it("is pressed over 44 px", () => {
    const [body] = bodiesOf(".panel-icon-button::before", []);

    expect(declarationOf(body ?? "", "inline-size")).toBe("var(--touch-target)");
    expect(declarationOf(body ?? "", "block-size")).toBe("var(--touch-target)");
  });
});

describe("a chip that can be removed", () => {
  it("is light, drawn with the label tone", () => {
    const [body] = bodiesOf(".removable-chip", []);

    expect(declarationOf(body ?? "", "background")).toBe("var(--tone-label-fill)");
    expect(declarationOf(body ?? "", "color")).toBe("var(--tone-label-ink)");
  });

  it("takes the width of the chip it replaced in each place it stands", () => {
    const chip = allBodiesOf(".removable-chip").join(";");
    const topicField = allBodiesOf(".topic-picker-chips .removable-chip").join(";");
    const filterList = allBodiesOf(".filter-active-chips > .removable-chip").join(";");
    const phoneRow = allBodiesOf(".filter-phone-row > .removable-chip").join(";");

    expect(declarationOf(chip, "padding-inline")).toBe("var(--space-3) var(--space-1)");
    expect(declarationOf(topicField, "padding-inline-start")).toBe("var(--space-1)");
    expect(declarationOf(filterList, "padding-inline-end")).toBe("var(--space-2)");
    expect(declarationOf(phoneRow, "padding-inline")).toBe("var(--space-4) var(--space-3)");
  });

  it("adds no height of its own through the list item of the topic field", () => {
    const item = allBodiesOf(".topic-picker-chips > li").join(";");

    expect(declarationOf(item, "display")).toBe("flex");
  });

  it("keeps a 44 px press area band on its close button", () => {
    const [body] = bodiesOf(".removable-chip-remove::after", []);

    expect(declarationOf(body ?? "", "inline-size")).toBe("var(--touch-target)");
    expect(declarationOf(body ?? "", "block-size")).toBe("var(--touch-target)");
  });
});

describe("the stylesheet", () => {
  it("writes a label in capitals only for the Baru label of the dashboard tables", () => {
    const capitalRules = rules.filter((rule) => /text-transform:\s*uppercase/.test(rule.body));
    const selectors = capitalRules.flatMap((rule) => rule.selectors);

    expect(selectors).toEqual([".registration-table-new"]);
  });
});

describe("the sign that a page of a list is being read", () => {
  it("stands out of the flow of the paging bar, so nothing beside it moves", () => {
    const [body] = bodiesOf(".registration-table-paging-wait", []);

    expect(declarationOf(body ?? "", "position")).toBe("absolute");
  });
});
