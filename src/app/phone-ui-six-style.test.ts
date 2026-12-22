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

const lastRuleBody = (selector: string, inPhoneQuery: boolean): string => {
  const bodies = rules
    .filter(
      (rule) =>
        rule.queries.includes(PHONE_QUERY) === inPhoneQuery && rule.selectors.includes(selector),
    )
    .map((rule) => rule.body);
  expect(bodies.length, `no rule for ${selector}`).toBeGreaterThan(0);
  return bodies.at(-1) ?? "";
};

const lastPhoneRuleBody = (selector: string): string => lastRuleBody(selector, true);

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

const HEAD_WITH_ACTION = ".page-card-head:has(> .page-card-head-action):not(.payment-proof-head)";
const HEAD_ACTION = ".page-card-head:not(.payment-proof-head) > .page-card-head-action";
const PILL_HEAD =
  ".page-card-head:has(> .page-card-head-action > .status-badge:only-child):not(.payment-proof-head)";
const CENTRED_EMPTY = '.empty-state[data-size="compact"][data-centred="true"]';

describe("the link card chevron on a phone", () => {
  it(".ui-link-card is a two-column grid with the chevron column at its end", () => {
    const body = lastPhoneRuleBody(".ui-link-card");

    expect(declarationOf(body, "display")).toBe("grid");
    expect(declarationOf(body, "grid-template-columns")).toBe("minmax(0, 1fr) auto");
  });

  it(".ui-link-card-main takes the first column", () => {
    expect(declarationOf(lastPhoneRuleBody(".ui-link-card-main"), "grid-column")).toBe("1");
  });

  it(".ui-link-card-trailing stays under the text in the first column", () => {
    expect(declarationOf(lastPhoneRuleBody(".ui-link-card-trailing"), "grid-column")).toBe("1");
  });

  it(".ui-link-card-chevron takes the second column", () => {
    const body = lastPhoneRuleBody(".ui-link-card-chevron");

    expect(declarationOf(body, "grid-column")).toBe("2");
    expect(declarationOf(body, "grid-row")).toBe("1");
  });

  it(".ui-link-card-chevron spans both rows when a trailing block exists", () => {
    const body = lastPhoneRuleBody(
      ".ui-link-card:where(:has(> .ui-link-card-trailing)) > .ui-link-card-chevron",
    );

    expect(declarationOf(body, "grid-row")).toBe("1 / span 2");
  });
});

describe("a card heading with an action on a phone", () => {
  it(`${HEAD_WITH_ACTION} is a grid with the action's row at the top`, () => {
    const body = lastPhoneRuleBody(HEAD_WITH_ACTION);

    expect(declarationOf(body, "display")).toBe("grid");
    expect(declarationOf(body, "grid-template-columns")).toBe("minmax(0, 1fr) auto");
    expect(declarationOf(body, "align-items")).toBe("start");
  });

  it(`${HEAD_WITH_ACTION} > h2 is on the top row`, () => {
    expect(declarationOf(lastPhoneRuleBody(`${HEAD_WITH_ACTION} > h2`), "grid-row")).toBe("1");
  });

  it(`${HEAD_WITH_ACTION} > .page-card-head-note keeps the row under the heading`, () => {
    const body = lastPhoneRuleBody(`${HEAD_WITH_ACTION} > .page-card-head-note`);

    expect(declarationOf(body, "grid-row")).toBe("2");
    expect(declarationOf(body, "grid-column")).toBe("1 / -1");
  });

  it(`${HEAD_ACTION} sits at the end of the top row, centred on the heading's first line`, () => {
    const body = lastPhoneRuleBody(HEAD_ACTION);

    expect(declarationOf(body, "grid-column")).toBe("2");
    expect(declarationOf(body, "grid-row")).toBe("1");
    expect(declarationOf(body, "margin-block")).toBe(
      "calc((var(--hint-line) - var(--space-9)) / 2)",
    );
  });

  it(`${HEAD_ACTION} with a lone pill centres the pill on the first line`, () => {
    const body = lastPhoneRuleBody(`${HEAD_ACTION}:has(> .status-badge:only-child)`);

    expect(declarationOf(body, "margin-block")).toBe(
      "calc((var(--hint-line) - var(--pill-height)) / 2)",
    );
  });

  it(`${PILL_HEAD} is a wrapping flex row`, () => {
    const body = lastPhoneRuleBody(PILL_HEAD);

    expect(declarationOf(body, "display")).toBe("flex");
    expect(declarationOf(body, "flex-wrap")).toBe("wrap");
  });

  it(`${PILL_HEAD} > h2 never shrinks below its longest word`, () => {
    expect(declarationOf(lastPhoneRuleBody(`${PILL_HEAD} > h2`), "flex")).toBe("1 1 min-content");
  });

  it(`${PILL_HEAD} > .page-card-head-action keeps the pill's own width`, () => {
    const body = lastPhoneRuleBody(`${PILL_HEAD} > .page-card-head-action`);

    expect(declarationOf(body, "flex")).toBe("none");
  });

  it(`${PILL_HEAD} > .page-card-head-note keeps the row under the heading`, () => {
    const body = lastPhoneRuleBody(`${PILL_HEAD} > .page-card-head-note`);

    expect(declarationOf(body, "order")).toBe("3");
    expect(declarationOf(body, "flex")).toBe("0 0 100%");
  });

  it(`${HEAD_ACTION} holding three or more actions drops to its own row`, () => {
    const body = lastPhoneRuleBody(`${HEAD_ACTION}:has(> :nth-child(3))`);

    expect(declarationOf(body, "grid-row")).toBe("2");
    expect(declarationOf(body, "grid-column")).toBe("1 / -1");
  });
});

describe("the empty search of the competitions page", () => {
  it(`${CENTRED_EMPTY} centres its text`, () => {
    const body = lastBaseRuleBody(CENTRED_EMPTY);

    expect(declarationOf(body, "justify-items")).toBe("center");
    expect(declarationOf(body, "text-align")).toBe("center");
  });

  it(`${CENTRED_EMPTY} .empty-state-sentence sits 12px under the title`, () => {
    const body = lastBaseRuleBody(`${CENTRED_EMPTY} .empty-state-sentence`);

    expect(declarationOf(body, "margin-block-start")).toBe("var(--space-3)");
  });

  it(`${CENTRED_EMPTY} > .ui-button sits 20px under the sentence`, () => {
    const body = lastBaseRuleBody(`${CENTRED_EMPTY} > .ui-button`);

    expect(declarationOf(body, "margin-block-start")).toBe("var(--space-5)");
  });
});

describe("the inbox on a phone", () => {
  it(".inbox-invite-block leaves one gap under the buttons above the wave's crest", () => {
    const body = lastPhoneRuleBody(".inbox-invite-block");

    expect(declarationOf(body, "padding-block-end")).toBe("calc(var(--space-4) + var(--space-5))");
  });

  it(".inbox-invite-block .inbox-row:first-child adds no space under the title's hairline", () => {
    const body = lastPhoneRuleBody(".inbox-invite-block .inbox-row:first-child");

    expect(declarationOf(body, "padding-block-start")).toBe("var(--space-0)");
  });

  it(".inbox-invite-block .inbox-row:last-child adds no space under the buttons", () => {
    const body = lastPhoneRuleBody(".inbox-invite-block .inbox-row:last-child");

    expect(declarationOf(body, "padding-block-end")).toBe("var(--space-0)");
  });

  it(".inbox-row-day:has(> .inbox-row-unread-dot) lays the dot and the date on one centred line", () => {
    const body = lastPhoneRuleBody(".inbox-row-day:has(> .inbox-row-unread-dot)");

    expect(declarationOf(body, "display")).toBe("flex");
    expect(declarationOf(body, "align-items")).toBe("center");
    expect(declarationOf(body, "gap")).toBe("var(--space-2)");
  });

  it(".inbox-row-unread-dot is drawn in the flow of the date line", () => {
    const body = lastPhoneRuleBody(".inbox-row-unread-dot");

    expect(declarationOf(body, "position")).toBe("static");
    expect(declarationOf(body, "transform")).toBe("none");
    expect(declarationOf(body, "flex")).toBe("none");
  });

  it(".inbox-notification-card .inbox-row > .inbox-actions sits at the row's end", () => {
    const body = lastPhoneRuleBody(".inbox-notification-card .inbox-row > .inbox-actions");

    expect(declarationOf(body, "justify-content")).toBe("flex-end");
  });

  it(".inbox-mark-read-text is hidden on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".inbox-mark-read-text"), "display")).toBe("none");
  });

  it(".inbox-mark-read-icon is shown on a phone and hidden above it", () => {
    expect(declarationOf(lastPhoneRuleBody(".inbox-mark-read-icon"), "display")).toBe("contents");
    expect(declarationOf(lastBaseRuleBody(".inbox-mark-read-icon"), "display")).toBe("none");
  });
});

describe("the social links of the profile on a phone", () => {
  it("no phone rule puts a block margin on .profile-link-row", () => {
    const phoneBodies = rules
      .filter(
        (rule) =>
          rule.queries.includes(PHONE_QUERY) && rule.selectors.includes(".profile-link-row"),
      )
      .map((rule) => rule.body);

    expect(phoneBodies.some((body) => declarationOf(body, "margin-block") !== null)).toBe(false);
  });
});

describe("two social link rows on a phone", () => {
  it(".profile-entries:has(> li > .profile-link-row) keeps 8px between rows", () => {
    const body = lastPhoneRuleBody(".profile-entries:has(> li > .profile-link-row)");

    expect(declarationOf(body, "gap")).toBe("var(--space-2)");
  });
});
