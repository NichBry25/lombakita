import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

type CssRule = { selectors: string[]; body: string; queries: string[] };

const PHONE_QUERY = "@media (max-width: 640px)";

const readStylesheetWithoutComments = (): string =>
  fs
    .readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");

const normaliseSpace = (text: string): string => text.replace(/\s+/g, " ").trim();

// Splits a selector list on the commas that are not inside parentheses, so :has(a, b) stays whole.
const splitSelectorList = (selectorText: string): string[] => {
  const selectors: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of selectorText) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      selectors.push(normaliseSpace(current));
      current = "";
      continue;
    }
    current += character;
  }
  selectors.push(normaliseSpace(current));
  return selectors;
};

const parseRules = (stylesheet: string): CssRule[] => {
  const parsed: CssRule[] = [];
  const openers: { header: string; start: number }[] = [];
  let headerStart = 0;
  stylesheet.split("").forEach((character, index) => {
    if (character === "{") {
      openers.push({ header: normaliseSpace(stylesheet.slice(headerStart, index)), start: index });
      headerStart = index + 1;
    }
    if (character === "}") {
      const opener = openers.pop();
      if (opener && !opener.header.startsWith("@")) {
        parsed.push({
          selectors: splitSelectorList(opener.header),
          body: stylesheet.slice(opener.start + 1, index),
          queries: openers.map((outer) => outer.header),
        });
      }
      headerStart = index + 1;
    }
  });
  return parsed;
};

const rules = parseRules(readStylesheetWithoutComments());

const lastPhoneRuleBody = (selector: string): string => {
  const bodies = rules
    .filter((rule) => rule.queries.includes(PHONE_QUERY) && rule.selectors.includes(selector))
    .map((rule) => rule.body);
  expect(bodies.length, `no rule for ${selector} inside ${PHONE_QUERY}`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

const WIDE_QUERY = "@media (min-width: 641px)";

const lastWideRuleBody = (selector: string): string => {
  const bodies = rules
    .filter((rule) => rule.queries.includes(WIDE_QUERY) && rule.selectors.includes(selector))
    .map((rule) => rule.body);
  expect(bodies.length, `no rule for ${selector} inside ${WIDE_QUERY}`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

const lastBaseRuleBody = (selector: string): string => {
  const bodies = rules
    .filter((rule) => rule.queries.length === 0 && rule.selectors.includes(selector))
    .map((rule) => rule.body);
  expect(bodies.length, `no rule for ${selector} outside a media query`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

const declarationOf = (body: string, property: string): string | null => {
  const match = body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`));
  return match?.[1] ? normaliseSpace(match[1]) : null;
};

const NAV_ITEM = '.competition-edit-nav[data-kind="steps"] > ol > li';
const NAV_LABEL = '.competition-edit-nav[data-kind="steps"] .competition-edit-nav-label';
const EDIT_HEADING =
  '.competition-form-page[data-layout="steps"] .competition-edit-content .section-heading';
const ADD_ROW = ".cabang-row:has(> .cabang-row-fields .list-editor-add)";
const MANAGEMENT_HEAD = ".competition-management-page .page-card-head";

describe("the editor step row on a phone (step 1)", () => {
  it(`${NAV_ITEM} keeps its width instead of shrinking`, () => {
    expect(declarationOf(lastPhoneRuleBody(NAV_ITEM), "flex")).toBe("none");
  });

  it(`${NAV_LABEL} keeps the name on one line`, () => {
    const body = lastPhoneRuleBody(NAV_LABEL);

    expect(declarationOf(body, "flex-wrap")).toBe("nowrap");
    expect(declarationOf(body, "white-space")).toBe("nowrap");
  });
});

describe("the image order buttons (step 2)", () => {
  it(".repost-image-move-desktop is hidden on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".repost-image-move-desktop"), "display")).toBe("none");
  });

  it(".repost-image-move-phone is hidden above a phone", () => {
    expect(declarationOf(lastWideRuleBody(".repost-image-move-phone"), "display")).toBe("none");
  });

  it(".repost-image-tile-actions puts the buttons at the end of the row", () => {
    const body = lastPhoneRuleBody(".repost-image-tile-actions");

    expect(declarationOf(body, "justify-content")).toBe("flex-end");
  });

  it(".repost-image-tile-actions > .ui-icon-button is drawn at the heading action size", () => {
    const body = lastPhoneRuleBody(".repost-image-tile-actions > .ui-icon-button");

    expect(declarationOf(body, "--icon-button-box")).toBe("var(--space-9)");
  });
});

describe("heading actions (steps 3 and 4)", () => {
  it(`${EDIT_HEADING} centres its action on a heading of the card title size`, () => {
    const body = lastPhoneRuleBody(EDIT_HEADING);

    expect(declarationOf(body, "--hint-line")).toBe(
      "calc(var(--text-bagian) * var(--leading-heading))",
    );
  });

  it(`${ADD_ROW} is the box its + is placed in`, () => {
    expect(declarationOf(lastPhoneRuleBody(ADD_ROW), "position")).toBe("relative");
  });

  it(`${ADD_ROW} > .cabang-row-label is as tall as the + and centres the label on it`, () => {
    const body = lastPhoneRuleBody(`${ADD_ROW} > .cabang-row-label`);

    expect(declarationOf(body, "align-items")).toBe("center");
    expect(declarationOf(body, "min-block-size")).toBe("var(--space-9)");
  });

  it(`${ADD_ROW} .list-editor-add sits at the end of the label row`, () => {
    const body = lastPhoneRuleBody(`${ADD_ROW} .list-editor-add`);

    expect(declarationOf(body, "position")).toBe("absolute");
    expect(declarationOf(body, "inset-inline-end")).toBe("var(--space-0)");
  });

  it(".list-editor-add > .ui-icon-button is drawn at the heading action size", () => {
    const body = lastPhoneRuleBody(".list-editor-add > .ui-icon-button");

    expect(declarationOf(body, "--icon-button-box")).toBe("var(--space-9)");
  });
});

describe("the cancellation checkbox (step 5)", () => {
  it(".competition-policy-fieldset .checkbox-field keeps its panel padding and the field label size", () => {
    const body = lastPhoneRuleBody(".competition-policy-fieldset .checkbox-field");

    expect(declarationOf(body, "margin-block")).toBe("var(--space-0)");
    expect(declarationOf(body, "font-size")).toBe("var(--text-body-sm)");
  });
});

describe("the management page (step 7)", () => {
  it(".public-link-row holds the address and the copy button on one row", () => {
    const body = lastPhoneRuleBody(".public-link-row");

    expect(declarationOf(body, "display")).toBe("grid");
    expect(declarationOf(body, "grid-template-columns")).toBe("minmax(0, 1fr) auto");
    expect(declarationOf(body, "gap")).toBe("var(--space-2) var(--space-4)");
  });

  it(".public-link-actions hands its two controls to the row", () => {
    expect(declarationOf(lastPhoneRuleBody(".public-link-actions"), "display")).toBe("contents");
  });

  it(".public-link-actions > .ui-button takes the row under the address", () => {
    const body = lastPhoneRuleBody(".public-link-actions > .ui-button");

    expect(declarationOf(body, "grid-column")).toBe("1 / -1");
  });

  it(`${MANAGEMENT_HEAD} puts the heading and its action on the top row`, () => {
    const body = lastPhoneRuleBody(MANAGEMENT_HEAD);

    expect(declarationOf(body, "display")).toBe("grid");
    expect(declarationOf(body, "align-items")).toBe("start");
  });

  it(`${MANAGEMENT_HEAD} > h2 is on the top row`, () => {
    expect(declarationOf(lastPhoneRuleBody(`${MANAGEMENT_HEAD} > h2`), "grid-row")).toBe("1");
  });

  it(`${MANAGEMENT_HEAD} > .page-card-head-note moves to the row under the heading`, () => {
    const body = lastPhoneRuleBody(`${MANAGEMENT_HEAD} > .page-card-head-note`);

    expect(declarationOf(body, "grid-row")).toBe("2");
    expect(declarationOf(body, "grid-column")).toBe("1 / -1");
  });

  it(`${MANAGEMENT_HEAD} > .page-card-head-action is at the end of the top row`, () => {
    const body = lastPhoneRuleBody(`${MANAGEMENT_HEAD} > .page-card-head-action`);

    expect(declarationOf(body, "grid-column")).toBe("2");
    expect(declarationOf(body, "grid-row")).toBe("1");
  });

  it(`${MANAGEMENT_HEAD} > .page-card-head-action centres on the heading's first line`, () => {
    const body = lastPhoneRuleBody(`${MANAGEMENT_HEAD} > .page-card-head-action`);

    expect(declarationOf(body, "margin-block")).toBe(
      "calc((var(--hint-line) - var(--space-9)) / 2)",
    );
  });

  it('.cabang-manage-link[data-variant="outline"] pads with space tokens only', () => {
    const body = lastPhoneRuleBody('.cabang-manage-link[data-variant="outline"]');

    expect(declarationOf(body, "padding-inline")).toBe("var(--space-2)");
    expect(declarationOf(body, "text-underline-offset")).toBe("var(--space-1)");
  });

  it('.cabang-manage-link[data-variant="outline"] is drawn as an underlined link', () => {
    const body = lastPhoneRuleBody('.cabang-manage-link[data-variant="outline"]');

    expect(declarationOf(body, "text-decoration")).toBe("underline");
    expect(declarationOf(body, "border-color")).toBe("transparent");
  });

  it(".public-link-row .ui-icon-button is drawn at the heading action size", () => {
    const body = lastPhoneRuleBody(".public-link-row .ui-icon-button");

    expect(declarationOf(body, "--icon-button-box")).toBe("var(--space-9)");
  });
});

describe("the payment detail (step 8)", () => {
  it(".payment-proof-head stacks the heading and the pill from the start", () => {
    const body = lastPhoneRuleBody(".payment-proof-head");

    expect(declarationOf(body, "flex-direction")).toBe("column");
    expect(declarationOf(body, "align-items")).toBe("flex-start");
    expect(declarationOf(body, "gap")).toBe("var(--space-1)");
  });

  it(".payment-proof-head > .page-card-head-action starts at the heading's edge", () => {
    const body = lastPhoneRuleBody(".payment-proof-head > .page-card-head-action");

    expect(declarationOf(body, "margin-inline-start")).toBe("var(--space-0)");
  });
});

describe("the fee rule tables (step 8b)", () => {
  it(".fee-rule-scope-slug is never broken inside itself", () => {
    const body = lastPhoneRuleBody(".fee-rule-scope-slug");

    expect(declarationOf(body, "white-space")).toBe("nowrap");
    expect(declarationOf(body, "overflow-wrap")).toBe("normal");
  });
});
