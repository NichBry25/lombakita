import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

type CssRule = { selectors: string[]; body: string; queries: string[] };

const PHONE_QUERY = "@media (max-width: 640px)";
const NARROW_QUERY = "@media (max-width: 40rem)";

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

const lastBodyIn = (query: string, selector: string): string => {
  const bodies = rules
    .filter((rule) => rule.queries.includes(query) && rule.selectors.includes(selector))
    .map((rule) => rule.body);
  expect(bodies.length, `no rule for ${selector} in ${query}`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

const lastPhoneRuleBody = (selector: string): string => lastBodyIn(PHONE_QUERY, selector);

const declarationOf = (body: string, property: string): string | null => {
  const match = body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`));
  return match?.[1] ? normaliseSpace(match[1]) : null;
};

const SCROLLING_ROW_SELECTORS = [
  ".participant-summary-exports",
  ".participant-filter-row",
  ".document-request-actions",
];

describe("the participant pages on a phone", () => {
  for (const selector of SCROLLING_ROW_SELECTORS) {
    it(`${selector} is one row that scrolls sideways with no scrollbar`, () => {
      const body = lastPhoneRuleBody(selector);

      expect(declarationOf(body, "flex-wrap")).toBe("nowrap");
      expect(declarationOf(body, "overflow-x")).toBe("auto");
      expect(declarationOf(body, "scrollbar-width")).toBe("none");
    });

    it(`${selector}::-webkit-scrollbar is hidden`, () => {
      expect(declarationOf(lastPhoneRuleBody(`${selector}::-webkit-scrollbar`), "display")).toBe(
        "none",
      );
    });
  }

  it(".participant-summary-exports > .ui-button keeps its natural width", () => {
    expect(
      declarationOf(lastPhoneRuleBody(".participant-summary-exports > .ui-button"), "flex"),
    ).toBe("none");
  });

  it(".participant-summary-exports takes the whole width of the panel row", () => {
    const body = lastPhoneRuleBody(".participant-summary-exports");

    expect(declarationOf(body, "flex")).toBe("1 1 100%");
    expect(declarationOf(body, "min-width")).toBe("0");
  });

  it('.participant-summary-buttons > .ui-button[data-variant="primary"] spans the panel', () => {
    const selector = '.participant-summary-buttons > .ui-button[data-variant="primary"]';

    expect(declarationOf(lastPhoneRuleBody(selector), "flex")).toBe("1 1 100%");
  });

  it(".participant-summary-buttons takes the whole width of the panel row", () => {
    expect(declarationOf(lastPhoneRuleBody(".participant-summary-buttons"), "flex")).toBe(
      "1 1 100%",
    );
  });

  it(".participant-filter-row sits on its own row under the search", () => {
    const body = lastPhoneRuleBody(".participant-filter-row");

    expect(declarationOf(body, "display")).toBe("flex");
    expect(declarationOf(body, "flex")).toBe("1 1 100%");
  });

  it(".participant-filter-row > .filter-dropdown keeps its natural width", () => {
    expect(
      declarationOf(lastPhoneRuleBody(".participant-filter-row > .filter-dropdown"), "flex"),
    ).toBe("none");
  });

  it(".participant-filter-row joins the toolbar row outside a phone", () => {
    const base = rules.filter((rule) => rule.queries.length === 0);
    const row = base.find((rule) => rule.selectors.includes(".participant-filter-row"));

    expect(declarationOf(row?.body ?? "", "display")).toBe("contents");
  });

  it(".document-request-search.listing-search takes the Cari-at-the-end layout", () => {
    const body = lastBodyIn(NARROW_QUERY, ".document-request-search.listing-search");

    expect(declarationOf(body, "flex")).toBe("1 1 100%");
    expect(declarationOf(body, "grid-template-columns")).toBe("auto minmax(0, 1fr) auto");
  });

  it(".document-request-search.listing-search .ui-button sits at the end of the field", () => {
    const body = lastBodyIn(NARROW_QUERY, ".document-request-search.listing-search .ui-button");

    expect(declarationOf(body, "grid-column")).toBe("auto");
    expect(declarationOf(body, "width")).toBe("auto");
  });

  it(".result-block-values shows the label and the note in two columns", () => {
    const body = lastPhoneRuleBody(".result-block-values");

    expect(declarationOf(body, "grid-template-columns")).toBe("repeat(2, minmax(0, 1fr))");
  });

  it(".result-block-head and .result-block-row hand their children to the block grid", () => {
    expect(declarationOf(lastPhoneRuleBody(".result-block-head"), "display")).toBe("contents");
    expect(declarationOf(lastPhoneRuleBody(".result-block-row"), "display")).toBe("contents");
  });

  it(".result-block-row > .ui-button sits at the heading's action place", () => {
    const body = lastPhoneRuleBody(".result-block-row > .ui-button");

    expect(declarationOf(body, "grid-column")).toBe("2");
    expect(declarationOf(body, "grid-row")).toBe("1");
    expect(declarationOf(body, "justify-self")).toBe("end");
  });

  it(".result-block-head > h2 stays on the first line of the block", () => {
    const body = lastPhoneRuleBody(".result-block-head > h2");

    expect(declarationOf(body, "grid-column")).toBe("1");
    expect(declarationOf(body, "grid-row")).toBe("1");
  });

  it(".participation-decision stacks its text over its actions", () => {
    expect(declarationOf(lastPhoneRuleBody(".participation-decision"), "flex-direction")).toBe(
      "column",
    );
  });

  it(".participation-decision .decision-block-text > h2 is centred", () => {
    const body = lastPhoneRuleBody(".participation-decision .decision-block-text > h2");

    expect(declarationOf(body, "text-align")).toBe("center");
  });

  it(".participation-decision .decision-block-actions gives both buttons one width", () => {
    const body = lastPhoneRuleBody(".participation-decision .decision-block-actions");

    expect(declarationOf(body, "display")).toBe("grid");
    expect(declarationOf(body, "grid-auto-flow")).toBe("column");
    expect(declarationOf(body, "grid-auto-columns")).toBe("1fr");
    expect(declarationOf(body, "inline-size")).toBe("fit-content");
    expect(declarationOf(body, "align-self")).toBe("center");
  });

  it(".participation-decision .decision-block-actions > .ui-button fills its column", () => {
    const body = lastPhoneRuleBody(".participation-decision .decision-block-actions > .ui-button");

    expect(declarationOf(body, "inline-size")).toBe("100%");
  });

  it(".participant-filter-toolbar stays inside the screen", () => {
    const body = lastPhoneRuleBody(".participant-filter-toolbar");

    expect(declarationOf(body, "min-inline-size")).toBe("0");
    expect(declarationOf(body, "max-inline-size")).toBe("100%");
  });

  it(".participant-filter-row scrolls inside its container", () => {
    const body = lastPhoneRuleBody(".participant-filter-row");

    expect(declarationOf(body, "min-inline-size")).toBe("0");
    expect(declarationOf(body, "max-inline-size")).toBe("100%");
    expect(declarationOf(body, "overflow-x")).toBe("auto");
  });

  it(".proof-card .stat-columns dd reads at the body size with the body line height", () => {
    const body = lastPhoneRuleBody(".proof-card .stat-columns dd");

    expect(declarationOf(body, "font-size")).toBe("var(--text-body)");
    expect(declarationOf(body, "line-height")).toBe("var(--leading-body)");
  });

  it(".proof-card .stat-columns > div:first-child dd makes the amount one step larger", () => {
    const body = lastPhoneRuleBody(".proof-card .stat-columns > div:first-child dd");

    expect(declarationOf(body, "font-family")).toBe("var(--font-body)");
    expect(declarationOf(body, "font-size")).toBe("var(--text-lead)");
    expect(declarationOf(body, "font-weight")).toBe("600");
  });

  it(".document-request-actions > .ui-button keeps its natural width", () => {
    expect(declarationOf(lastPhoneRuleBody(".document-request-actions > .ui-button"), "flex")).toBe(
      "none",
    );
  });
});
