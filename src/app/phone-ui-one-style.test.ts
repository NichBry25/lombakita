import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

type CssRule = { selectors: string[]; body: string; inPhoneQuery: boolean };

// The shared table turns into cards below 760px, so its rules live in that query.
const PHONE_QUERIES = ["@media (max-width: 640px)", "@media (max-width: 760px)"];

const readStylesheetWithoutComments = (): string =>
  fs
    .readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");

const normaliseSpace = (text: string): string => text.replace(/\s+/g, " ").trim();

// Splits a selector list on the commas that are not inside parentheses, so :is(a, b) stays whole.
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
  const rules: CssRule[] = [];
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
        const inPhoneQuery = openers.some((outer) => PHONE_QUERIES.includes(outer.header));
        rules.push({
          selectors: splitSelectorList(opener.header),
          body: stylesheet.slice(opener.start + 1, index),
          inPhoneQuery,
        });
      }
      headerStart = index + 1;
    }
  });
  return rules;
};

const rules = parseRules(readStylesheetWithoutComments());

const phoneRuleBodies = (selector: string): string[] =>
  rules
    .filter((rule) => rule.inPhoneQuery && rule.selectors.includes(selector))
    .map((rule) => rule.body);

const lastPhoneRuleBody = (selector: string): string => {
  const bodies = phoneRuleBodies(selector);
  expect(bodies.length, `no phone rule for ${selector}`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

const declarationOf = (body: string, property: string): string | null => {
  const match = body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`));
  return match?.[1] ? normaliseSpace(match[1]) : null;
};

const SECTION_HEADING_ACTION =
  ".section-heading:has(> :last-child:is(.ui-icon-button, .status-badge, .cabang-card-actions))";
const STACKED_VALUE_CELL =
  '.ui-table-frame[data-stacked="true"] > .ui-table-scroll > .ui-table > tbody > tr > td:not([data-kind="name"], [data-kind="control"])';
const HEADING_ICON_BUTTONS = [
  ".section-heading > .ui-icon-button",
  ".page-card-head > .ui-icon-button",
  ".cabang-card-actions > .ui-icon-button",
];

describe("the phone styles of phone-ui-one", () => {
  it(".modal-backdrop centres the pop-up on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".modal-backdrop"), "align-items")).toBe("center");
  });

  it(".modal-backdrop keeps the safe-area padding on a phone", () => {
    const body = lastPhoneRuleBody(".modal-backdrop");

    expect(declarationOf(body, "padding-block-end")).toContain("env(safe-area-inset-bottom)");
  });

  it(".auth-page no longer top-aligns its card on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".auth-page"), "align-content")).toBeNull();
  });

  it(".ui-icon-button[data-tooltip]::after wraps and stays inside the screen width", () => {
    const body = lastPhoneRuleBody(".ui-icon-button[data-tooltip]::after");

    expect(declarationOf(body, "max-inline-size")).toBe(
      "calc(100vw - 2 * var(--page-padding-mobile))",
    );
    expect(declarationOf(body, "white-space")).toBe("normal");
  });

  it('.ui-icon-button[data-tooltip][data-tooltip-align="start"]::after draws from the start edge', () => {
    const body = lastPhoneRuleBody(
      '.ui-icon-button[data-tooltip][data-tooltip-align="start"]::after',
    );

    expect(declarationOf(body, "inset-inline-start")).toBe("var(--space-0)");
    expect(declarationOf(body, "inset-inline-end")).toBe("auto");
  });

  it('.ui-icon-button[data-tooltip][data-tooltip-align="end"]::after draws from the end edge', () => {
    const body = lastPhoneRuleBody(
      '.ui-icon-button[data-tooltip][data-tooltip-align="end"]::after',
    );

    expect(declarationOf(body, "inset-inline-start")).toBe("auto");
    expect(declarationOf(body, "inset-inline-end")).toBe("var(--space-0)");
  });

  it('.ui-icon-button[data-tooltip][data-tooltip-shown="true"][data-tooltip-align]::after shows without the centring shift', () => {
    const body = lastPhoneRuleBody(
      '.ui-icon-button[data-tooltip][data-tooltip-shown="true"][data-tooltip-align]::after',
    );

    expect(declarationOf(body, "transform")).toBe("translateX(0) scale(1)");
  });

  it(".toast-item takes the smaller padding and never grows past the region on a phone", () => {
    const body = lastPhoneRuleBody(".toast-item");

    expect(declarationOf(body, "padding")).toBe(
      "var(--space-3) var(--notice-close-reserve) var(--space-3) var(--space-3)",
    );
    expect(declarationOf(body, "max-inline-size")).toBe("100%");
  });

  it(".toast-region centres a toast that is narrower than the region", () => {
    expect(declarationOf(lastPhoneRuleBody(".toast-region"), "align-items")).toBe("center");
  });

  it("the stacked table value cell is a row with the label and value on one baseline", () => {
    const body = lastPhoneRuleBody(STACKED_VALUE_CELL);

    expect(declarationOf(body, "display")).toBe("flex");
    expect(declarationOf(body, "align-items")).toBe("baseline");
    expect(declarationOf(body, "column-gap")).toBe("var(--space-1)");
  });

  it("the stacked table value cell > .ui-table-value takes the room beside the label and wraps", () => {
    const body = lastPhoneRuleBody(`${STACKED_VALUE_CELL} > .ui-table-value`);

    expect(declarationOf(body, "flex")).toBe("1 1 0");
    expect(declarationOf(body, "min-inline-size")).toBe("0");
  });

  it("the stacked table value cell ::before reads label, colon and space in the muted ink", () => {
    const body = lastPhoneRuleBody(`${STACKED_VALUE_CELL}::before`);

    expect(declarationOf(body, "content")).toBe('attr(data-label) ": "');
    expect(declarationOf(body, "flex")).toBe("none");
    expect(declarationOf(body, "font-size")).toBe("var(--text-body-sm)");
    expect(declarationOf(body, "color")).toBe("var(--color-ink-soft)");
  });

  it(".form-label-row > .info-hint is one text line tall with the icon centred in it", () => {
    const body = lastPhoneRuleBody(".form-label-row > .info-hint");

    expect(declarationOf(body, "block-size")).toBe("var(--hint-line)");
    expect(declarationOf(body, "align-items")).toBe("center");
    expect(declarationOf(body, "margin-block")).toBe("var(--space-0)");
  });

  it(".heading-with-hint > .info-hint is one text line tall with the icon centred in it", () => {
    const body = lastPhoneRuleBody(".heading-with-hint > .info-hint");

    expect(declarationOf(body, "block-size")).toBe("var(--hint-line)");
  });

  it(".page-card-head > .info-hint is one text line tall with the icon centred in it", () => {
    const body = lastPhoneRuleBody(".page-card-head > .info-hint");

    expect(declarationOf(body, "block-size")).toBe("var(--hint-line)");
  });

  it(".section-heading > .info-hint is one text line tall with the icon centred in it", () => {
    const body = lastPhoneRuleBody(".section-heading > .info-hint");

    expect(declarationOf(body, "block-size")).toBe("var(--hint-line)");
  });

  it(".page-card-head names the line of its heading for the info icon", () => {
    const headRow = lastPhoneRuleBody(".page-card-head");

    expect(declarationOf(headRow, "--hint-line")).toBe(
      "calc(var(--text-bagian) * var(--leading-heading))",
    );
  });

  it(".page-card-head .form-label-row:has(> h2) names the line of its own heading for the info icon", () => {
    const body = lastPhoneRuleBody(".page-card-head .form-label-row:has(> h2)");

    expect(declarationOf(body, "--hint-line")).toBe(
      "calc(var(--text-bagian) * var(--leading-heading))",
    );
  });

  it(".form-label-row:has(> .form-help) names the line of its helper text for the info icon", () => {
    const body = lastPhoneRuleBody(".form-label-row:has(> .form-help)");

    expect(declarationOf(body, "--hint-line")).toBe(
      "calc(var(--text-body-sm) * var(--leading-body))",
    );
  });

  it("a step layout .form-label-row:has(> :is(h2, .section-title)) names the bagian line", () => {
    const body = lastPhoneRuleBody(
      '.competition-form-page[data-layout="steps"] .competition-edit-content .content-section .form-label-row:has(> :is(h2, .section-title))',
    );

    expect(declarationOf(body, "--hint-line")).toBe(
      "calc(var(--text-bagian) * var(--leading-heading))",
    );
  });

  it("the repost box title row names the card-title line for the info icon", () => {
    const body = lastPhoneRuleBody(
      '.competition-form-page[data-layout="steps"] .competition-edit-content .repost-dokumen-panel > .form-label-row:has(> .section-title)',
    );

    expect(declarationOf(body, "--hint-line")).toBe(
      "calc(var(--text-card-title) * var(--leading-heading))",
    );
  });

  it(".section-heading stays a row when its last child is an action", () => {
    const body = lastPhoneRuleBody(SECTION_HEADING_ACTION);

    expect(declarationOf(body, "flex-direction")).toBe("row");
    expect(declarationOf(body, "align-items")).toBe("flex-start");
  });

  it(".section-heading > .ui-icon-button:last-child is centred on the heading's first line", () => {
    const body = lastPhoneRuleBody(".section-heading > .ui-icon-button:last-child");

    expect(declarationOf(body, "margin-block")).toBe(
      "calc((var(--hint-line) - var(--space-9)) / 2)",
    );
  });

  it(".section-heading > .status-badge:last-child is centred on the heading's first line", () => {
    const body = lastPhoneRuleBody(".section-heading > .status-badge:last-child");

    expect(declarationOf(body, "margin-block")).toBe(
      "calc((var(--hint-line) - var(--pill-height)) / 2)",
    );
  });

  it(".section-heading:has(> .status-badge:last-child) wraps so a long pill moves under the heading", () => {
    const body = lastPhoneRuleBody(".section-heading:has(> .status-badge:last-child)");

    expect(declarationOf(body, "flex-wrap")).toBe("wrap");
  });

  it(".section-heading:has(> .status-badge:last-child) > :first-child never shrinks below its longest word", () => {
    const body = lastPhoneRuleBody(
      ".section-heading:has(> .status-badge:last-child) > :first-child",
    );

    expect(declarationOf(body, "flex")).toBe("1 1 min-content");
  });

  it("an icon button on a heading row is drawn at 36px with a 16px glyph", () => {
    const rule = rules.find(
      (candidate) =>
        !candidate.inPhoneQuery &&
        HEADING_ICON_BUTTONS.every((selector) => candidate.selectors.includes(selector)),
    );

    expect(rule, "no all-width rule covers the three heading rows").toBeDefined();
    expect(declarationOf(rule?.body ?? "", "--icon-button-box")).toBe("var(--space-9)");
    expect(declarationOf(rule?.body ?? "", "--icon-button-glyph")).toBe("var(--space-4)");
  });

  it("an icon button on a heading row keeps a 44px press band", () => {
    const rule = rules.find(
      (candidate) =>
        !candidate.inPhoneQuery &&
        HEADING_ICON_BUTTONS.every((selector) =>
          candidate.selectors.includes(`${selector}::before`),
        ),
    );

    expect(rule, "no all-width rule draws the press band").toBeDefined();
    expect(declarationOf(rule?.body ?? "", "inline-size")).toBe("var(--touch-target)");
    expect(declarationOf(rule?.body ?? "", "block-size")).toBe("var(--touch-target)");
  });

  it(".ops-payment-count no longer sizes the count pill", () => {
    const sizing = rules.filter((rule) => rule.selectors.includes(".ops-payment-count"));

    expect(sizing).toHaveLength(0);
  });
});
