import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

type CssRule = { selectors: string[]; body: string; queries: string[] };

const PHONE_QUERY = "@media (max-width: 640px)";
const CARD_QUERY = "@media (max-width: 760px)";
const DESKTOP_QUERY = "@media (min-width: 641px)";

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

const lastRuleBodyIn = (query: string, selector: string): string => {
  const bodies = rules
    .filter((rule) => rule.queries.includes(query) && rule.selectors.includes(selector))
    .map((rule) => rule.body);
  expect(bodies.length, `no rule for ${selector} inside ${query}`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

const declarationOf = (body: string, property: string): string | null => {
  const match = body.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`));
  return match?.[1] ? normaliseSpace(match[1]) : null;
};

const lastRuleBodyAtEveryWidth = (selector: string): string => {
  const bodies = rules
    .filter((rule) => rule.queries.length === 0 && rule.selectors.includes(selector))
    .map((rule) => rule.body);
  expect(bodies.length, `no rule for ${selector} outside a query`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

describe("the styles of the repost draft page", () => {
  it(".page-heading h1 wraps, prefers pretty lines and has no maximum width", () => {
    const body = lastRuleBodyAtEveryWidth(".page-heading h1");
    const bodiesAtAnyWidth = rules
      .filter((rule) => rule.selectors.includes(".page-heading h1"))
      .map((rule) => rule.body);

    expect(body.match(/text-wrap:[^;]+;/g)).toEqual(["text-wrap: wrap;", "text-wrap: pretty;"]);
    expect(bodiesAtAnyWidth.join(" ")).not.toContain("max-width");
  });

  it(".fee-wave-title is larger and heavier than .fee-wave-fields .form-label", () => {
    const titleBody = lastRuleBodyAtEveryWidth(".fee-wave-title");
    const labelBody = lastRuleBodyAtEveryWidth(".fee-wave-fields .form-label");

    expect(declarationOf(titleBody, "font-size")).toBe("var(--text-body)");
    expect(declarationOf(titleBody, "font-weight")).toBe("700");
    expect(declarationOf(labelBody, "font-size")).toBe("var(--text-meta)");
    expect(declarationOf(labelBody, "font-weight")).toBe("500");
  });

  it(".guidebook-parts keeps the link and the file apart", () => {
    const body = lastRuleBodyAtEveryWidth(".guidebook-parts");

    expect(declarationOf(body, "gap")).toBe("var(--space-6)");
  });
});

const FEATURED_CONTROL_CELL =
  '.ui-table-frame[data-stacked="true"] td[data-kind="control"]:has(.featured-row-form)';
const FEATURED_FORM = '.ui-table-frame[data-stacked="true"] .featured-row-form';

describe("the phone styles of phone-ui-two", () => {
  it(`${FEATURED_CONTROL_CELL} takes its own row at every card width`, () => {
    const body = lastRuleBodyIn(CARD_QUERY, FEATURED_CONTROL_CELL);

    expect(declarationOf(body, "flex")).toBe("1 1 100%");
    expect(declarationOf(body, "order")).toBe("1");
  });

  it(`${FEATURED_FORM} may shrink and wrap inside the card`, () => {
    const body = lastRuleBodyIn(CARD_QUERY, FEATURED_FORM);

    expect(declarationOf(body, "min-inline-size")).toBe("0");
    expect(declarationOf(body, "flex-wrap")).toBe("wrap");
  });

  it(".admin-nav-picker-only .admin-nav-brand is hidden on a phone", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".admin-nav-picker-only .admin-nav-brand");

    expect(declarationOf(body, "display")).toBe("none");
  });

  it(".queue-card-status-under-meta is hidden above a phone", () => {
    const body = lastRuleBodyIn(DESKTOP_QUERY, ".queue-card-status-under-meta");

    expect(declarationOf(body, "display")).toBe("none");
  });

  it(".queue-card-status-in-footer is hidden on a phone", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".queue-card-status-in-footer");

    expect(declarationOf(body, "display")).toBe("none");
  });

  it(".queue-card-status-first .queue-card-main draws a thin line above its first fact", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".queue-card-status-first .queue-card-main");

    expect(declarationOf(body, "border-block-start")).toBe(
      "var(--border-thin) solid var(--color-line)",
    );
    expect(declarationOf(body, "padding-block-start")).toBe("var(--space-5)");
  });

  it(".queue-card-status-first .queue-card-parts stacks its parts on a phone", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".queue-card-status-first .queue-card-parts");

    expect(declarationOf(body, "flex-direction")).toBe("column");
  });

  it(".queue-card-status-first .queue-card-parts > * + * draws a thin line between the parts", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".queue-card-status-first .queue-card-parts > * + *");

    expect(declarationOf(body, "border-block-start")).toBe(
      "var(--border-thin) solid var(--color-line)",
    );
  });

  it(".queue-card-status-first .queue-card-parts li + li draws a thin line between reports", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".queue-card-status-first .queue-card-parts li + li");

    expect(declarationOf(body, "border-block-start")).toBe(
      "var(--border-thin) solid var(--color-line)",
    );
  });

  it(".institution-admin-email stays on one line and scrolls sideways", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".institution-admin-email");

    expect(declarationOf(body, "white-space")).toBe("nowrap");
    expect(declarationOf(body, "overflow-x")).toBe("auto");
  });

  it(".institution-row-actions starts at the left on a phone", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".institution-row-actions");

    expect(declarationOf(body, "justify-content")).toBe("flex-start");
  });

  it(".institution-row-actions .ui-button takes one outline style and text size", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".institution-row-actions .ui-button");

    expect(declarationOf(body, "font-size")).toBe("var(--text-button-sm)");
    expect(declarationOf(body, "min-block-size")).toBe("var(--touch-target)");
    expect(declarationOf(body, "background")).toBe("transparent");
    expect(declarationOf(body, "border")).toBe("var(--border-thin) solid var(--color-ink)");
  });

  it(".moderation-meta is a row that gives the email its own line on a phone", () => {
    const rowBody = lastRuleBodyIn(PHONE_QUERY, ".moderation-meta");
    const emailBody = lastRuleBodyIn(PHONE_QUERY, ".moderation-meta > :first-child");

    expect(declarationOf(rowBody, "display")).toBe("flex");
    expect(declarationOf(emailBody, "flex")).toBe("1 1 100%");
  });

  it(".moderation-status-header-aside is hidden on a phone", () => {
    const body = lastRuleBodyIn(PHONE_QUERY, ".moderation-status-header-aside");

    expect(declarationOf(body, "display")).toBe("none");
  });

  it(".moderation-status-meta-row is hidden above a phone", () => {
    const body = lastRuleBodyIn(DESKTOP_QUERY, ".moderation-status-meta-row");

    expect(declarationOf(body, "display")).toBe("none");
  });

  it(".page-heading-icon-action-phone is hidden above a phone and the desktop text link on a phone", () => {
    const desktopBody = lastRuleBodyIn(DESKTOP_QUERY, ".page-heading-icon-action-phone");
    const phoneBody = lastRuleBodyIn(PHONE_QUERY, ".page-heading-text-action-desktop");

    expect(declarationOf(desktopBody, "display")).toBe("none");
    expect(declarationOf(phoneBody, "display")).toBe("none");
  });
});
