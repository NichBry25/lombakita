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

const CARD_ROW =
  '.registration-table .ui-table-frame[data-stacked="true"] > .ui-table-scroll > .ui-table > tbody > tr';
const OPEN_CELL = `${CARD_ROW} > td[data-column="open"]`;
const SUBMISSION_CELL = `${CARD_ROW} > td[data-column="submission"]`;
const OPEN_LINK = `${OPEN_CELL} .ui-icon-button`;
const GROUP_LINK = '.step-card-content .step-card-group-links .ui-button[data-variant="link"]';
const FEEDBACK_LINK = '.feedback .feedback-inline-link.ui-button[data-variant="link"]';

describe("the deadline strip styles on a phone (step 1)", () => {
  it(".deadline-timeline-phone is hidden above a phone and a grid on a phone", () => {
    const baseBody = lastBaseRuleBody(".deadline-timeline-phone");
    const phoneBody = lastPhoneRuleBody(".deadline-timeline-phone");

    expect(declarationOf(baseBody, "display")).toBe("none");
    expect(declarationOf(phoneBody, "display")).toBe("grid");
  });

  it(".deadline-timeline-nav-wide hides the sideways arrows on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".deadline-timeline-nav-wide"), "display")).toBe("none");
  });

  it(".deadline-timeline-nav-phone shows the up and down arrows on a phone only", () => {
    const baseBody = lastBaseRuleBody(".deadline-timeline-nav-phone");
    const phoneBody = lastPhoneRuleBody(".deadline-timeline-nav-phone");

    expect(declarationOf(baseBody, "display")).toBe("none");
    expect(declarationOf(phoneBody, "display")).toBe("inline-grid");
  });

  it(".deadline-timeline-row is a day column and a deadline column with a short fixed minimum", () => {
    const body = lastPhoneRuleBody(".deadline-timeline-row");

    expect(declarationOf(body, "display")).toBe("grid");
    expect(declarationOf(body, "grid-template-columns")).toBe("var(--day-column) minmax(0, 1fr)");
    expect(declarationOf(body, "min-height")).toBe("var(--empty-row-height)");
  });

  it(".deadline-timeline-rows takes the day column and the short row from tokens", () => {
    const body = lastPhoneRuleBody(".deadline-timeline-rows");

    expect(declarationOf(body, "--day-column")).toBe("var(--space-10)");
    expect(declarationOf(body, "--empty-row-height")).toBe("var(--space-8)");
  });

  it(".deadline-timeline-row[data-weekend] .deadline-timeline-row-day keeps the weekend peach", () => {
    const body = lastPhoneRuleBody(
      ".deadline-timeline-row[data-weekend] .deadline-timeline-row-day",
    );

    expect(declarationOf(body, "color")).toBe("var(--brand-peach)");
  });

  it(".deadline-timeline-phone .deadline-timeline-item sits in the flow of its row", () => {
    const body = lastPhoneRuleBody(".deadline-timeline-phone .deadline-timeline-item");

    expect(declarationOf(body, "position")).toBe("static");
    expect(declarationOf(body, "transform")).toBe("none");
  });

  it(".deadline-timeline-phone .deadline-timeline-title wraps to two lines before it is cut", () => {
    const body = lastPhoneRuleBody(".deadline-timeline-phone .deadline-timeline-title");

    expect(declarationOf(body, "overflow")).toBe("hidden");
    expect(declarationOf(body, "-webkit-line-clamp")).toBe("2");
    expect(declarationOf(body, "line-clamp")).toBe("2");
    expect(declarationOf(body, "min-width")).toBe("0");
    expect(declarationOf(body, "text-overflow")).toBeNull();
  });

  it(".deadline-timeline-phone .deadline-timeline-pill grows with a wrapped title", () => {
    const body = lastPhoneRuleBody(".deadline-timeline-phone .deadline-timeline-pill");

    expect(declarationOf(body, "height")).toBe("auto");
    expect(declarationOf(body, "white-space")).toBe("normal");
    expect(declarationOf(body, "align-items")).toBe("flex-start");
  });

  it(".deadline-timeline-row-today::after draws the lime line across the strip", () => {
    const body = lastPhoneRuleBody(".deadline-timeline-row-today::after");

    expect(declarationOf(body, "background")).toBe("var(--brand-lime)");
    expect(declarationOf(body, "flex")).toBe("1 1 auto");
  });

  it(".deadline-timeline-row-today span is the lime Hari ini mark", () => {
    const body = lastPhoneRuleBody(".deadline-timeline-row-today span");

    expect(declarationOf(body, "background")).toBe("var(--brand-lime)");
    expect(declarationOf(body, "border-radius")).toBe("var(--radius-pill)");
  });

  it("no rule of the old day list is left", () => {
    const leftovers = rules.flatMap((rule) =>
      rule.selectors.filter((selector) => /deadline-timeline-day(s|-heading|-list)/.test(selector)),
    );

    expect(leftovers).toEqual([]);
  });
});

describe("the registration card styles on a phone (step 2)", () => {
  it(".registration-table-stack:not([data-facts]) runs its facts as inline text", () => {
    const body = lastPhoneRuleBody(
      ".registration-table .registration-table-stack:not([data-facts])",
    );
    const childBody = lastPhoneRuleBody(
      ".registration-table .registration-table-stack:not([data-facts]) > *",
    );

    expect(declarationOf(body, "display")).toBe("block");
    expect(declarationOf(childBody, "display")).toBe("inline");
  });

  it(".registration-table-stack:not([data-facts]) > :not(:first-child)::before draws the dot", () => {
    const body = lastPhoneRuleBody(
      ".registration-table .registration-table-stack:not([data-facts]) > :not(:first-child)::before",
    );

    expect(declarationOf(body, "content")).toBe('"\\00b7"');
    expect(declarationOf(body, "margin-inline")).toBe("var(--space-1)");
  });

  it(".registration-table-fact-label shows on a phone only", () => {
    expect(declarationOf(lastBaseRuleBody(".registration-table-fact-label"), "display")).toBe(
      "none",
    );
    expect(declarationOf(lastPhoneRuleBody(".registration-table-fact-label"), "display")).toBe(
      "inline",
    );
  });

  it(".registration-table-fact-first puts the countdown line before the date line", () => {
    expect(declarationOf(lastPhoneRuleBody(".registration-table-fact-first"), "order")).toBe("-1");
  });

  it(".registration-table-kind-name is hidden because the date line carries its words", () => {
    expect(declarationOf(lastPhoneRuleBody(".registration-table-kind-name"), "display")).toBe(
      "none",
    );
  });

  it(`${CARD_ROW}:has(> td[data-column="open"]) is the box the open link covers`, () => {
    const body = lastPhoneRuleBody(`${CARD_ROW}:has(> td[data-column="open"])`);

    expect(declarationOf(body, "position")).toBe("relative");
    expect(declarationOf(body, "padding-inline-end")).toBe(
      "calc(var(--space-4) + var(--space-5) + var(--space-3))",
    );
  });

  it(`${OPEN_CELL} covers the whole card`, () => {
    const body = lastPhoneRuleBody(OPEN_CELL);

    expect(declarationOf(body, "position")).toBe("absolute");
    expect(declarationOf(body, "inset")).toBe("0");
  });

  it(`${OPEN_LINK} fills the card and draws the chevron at its end`, () => {
    const body = lastPhoneRuleBody(OPEN_LINK);

    expect(declarationOf(body, "inline-size")).toBe("100%");
    expect(declarationOf(body, "block-size")).toBe("100%");
    expect(declarationOf(body, "align-items")).toBe("center");
    expect(declarationOf(body, "justify-content")).toBe("flex-end");
  });

  it(`${OPEN_LINK}[data-tooltip]::after is hidden because the whole card is the target`, () => {
    const body = lastPhoneRuleBody(`${OPEN_LINK}[data-tooltip]::after`);

    expect(declarationOf(body, "display")).toBe("none");
  });

  it(`${SUBMISSION_CELL} sits above the card link inside its own space`, () => {
    const body = lastPhoneRuleBody(SUBMISSION_CELL);

    expect(declarationOf(body, "position")).toBe("relative");
    expect(declarationOf(body, "z-index")).toBe("var(--z-content)");
    expect(declarationOf(body, "padding")).toBe("var(--space-2)");
  });
});

describe("the paging, footer and empty list styles on a phone (steps 3 to 5)", () => {
  it(".registration-table-paging centres its parts", () => {
    const body = lastPhoneRuleBody(".registration-table-paging");

    expect(declarationOf(body, "justify-content")).toBe("center");
    expect(declarationOf(body, "flex-wrap")).toBe("wrap");
  });

  it(".registration-table-paging > .record-meta is the start of the pill", () => {
    const body = lastPhoneRuleBody(".registration-table-paging > .record-meta");

    expect(declarationOf(body, "order")).toBe("1");
    expect(declarationOf(body, "background")).toBe("var(--color-inset)");
    expect(declarationOf(body, "border-start-start-radius")).toBe("var(--radius-pill)");
  });

  it(".registration-table-paging > .registration-table-page-size is the end of the pill", () => {
    const body = lastPhoneRuleBody(".registration-table-paging > .registration-table-page-size");

    expect(declarationOf(body, "order")).toBe("2");
    expect(declarationOf(body, "background")).toBe("var(--color-inset)");
    expect(declarationOf(body, "border-end-end-radius")).toBe("var(--radius-pill)");
  });

  it(".registration-table-paging > .registration-table-page-size::before draws the divider", () => {
    const body = lastPhoneRuleBody(
      ".registration-table-paging > .registration-table-page-size::before",
    );

    expect(declarationOf(body, "inline-size")).toBe("var(--border-thin)");
    expect(declarationOf(body, "content")).toBe('""');
  });

  it(".registration-table-paging > .pagination keeps the page buttons outside the pill", () => {
    const body = lastPhoneRuleBody(".registration-table-paging > .pagination");

    expect(declarationOf(body, "order")).toBe("0");
    expect(declarationOf(body, "flex")).toBe("1 0 100%");
  });

  it(".registration-table-footer puts the two links side by side under the pill", () => {
    const body = lastPhoneRuleBody(".registration-table-footer");

    expect(declarationOf(body, "grid-template-columns")).toBe("minmax(0, 1fr) auto");
  });

  it(".registration-table-footer > .registration-table-paging takes the row above the links", () => {
    const body = lastPhoneRuleBody(".registration-table-footer > .registration-table-paging");

    expect(declarationOf(body, "grid-column")).toBe("1 / -1");
    expect(declarationOf(body, "grid-row")).toBe("1");
  });

  it(".registration-table .registration-table-empty has no frame on a phone", () => {
    const body = lastPhoneRuleBody(".registration-table .registration-table-empty");

    expect(declarationOf(body, "border")).toBe("0");
    expect(declarationOf(body, "background")).toBe("transparent");
  });

  it(".registration-table-empty .ui-table-footer has no line above it", () => {
    const body = lastPhoneRuleBody(".registration-table-empty .ui-table-footer");

    expect(declarationOf(body, "border-block-start")).toBe("0");
  });
});

describe("the form and page styles on a phone (steps 6 to 10 and 13)", () => {
  it(".registration-card-line centres the button and its info icon together", () => {
    expect(declarationOf(lastPhoneRuleBody(".registration-card-line"), "justify-content")).toBe(
      "center",
    );
  });

  it(".step-card-content .step-card-group-links puts a larger gap between groups", () => {
    const body = lastPhoneRuleBody(".step-card-content .step-card-group-links");

    expect(declarationOf(body, "gap")).toBe("var(--space-5)");
  });

  it(".step-card-content .step-card-group-links > li keeps a caption tight over its link", () => {
    const body = lastPhoneRuleBody(".step-card-content .step-card-group-links > li");

    expect(declarationOf(body, "gap")).toBe("var(--space-1)");
  });

  it(`${GROUP_LINK} drops its minimum height`, () => {
    const body = lastPhoneRuleBody(GROUP_LINK);

    expect(declarationOf(body, "min-height")).toBe("var(--space-0)");
  });

  it(`${GROUP_LINK}::after is a 44px press band`, () => {
    const body = lastPhoneRuleBody(`${GROUP_LINK}::after`);

    expect(declarationOf(body, "block-size")).toBe("var(--touch-target)");
    expect(declarationOf(body, "position")).toBe("absolute");
  });

  it(".step-card-description:has(> .document-request-description) is hidden on a phone", () => {
    const body = lastPhoneRuleBody(".step-card-description:has(> .document-request-description)");

    expect(declarationOf(body, "display")).toBe("none");
  });

  it(".step-card-header:has(.document-request-description) centres the title on the round number", () => {
    const body = lastPhoneRuleBody(".step-card-header:has(.document-request-description)");

    expect(declarationOf(body, "align-items")).toBe("center");
  });

  it(".document-table td:nth-child(2) holds the date and the time on one row", () => {
    const body = lastPhoneRuleBody(".document-table td:nth-child(2)");

    expect(declarationOf(body, "display")).toBe("flex");
    expect(declarationOf(body, "flex-wrap")).toBe("wrap");
  });

  it(".document-table td:nth-child(2) > .document-table-late keeps its own line", () => {
    const body = lastPhoneRuleBody(".document-table td:nth-child(2) > .document-table-late");

    expect(declarationOf(body, "flex-basis")).toBe("100%");
  });

  it(`${FEEDBACK_LINK} flows inside the sentence`, () => {
    const body = lastPhoneRuleBody(FEEDBACK_LINK);

    expect(declarationOf(body, "display")).toBe("inline");
    expect(declarationOf(body, "min-height")).toBe("var(--space-0)");
  });

  it(`${FEEDBACK_LINK}::after is a 44px press band`, () => {
    const body = lastPhoneRuleBody(`${FEEDBACK_LINK}::after`);

    expect(declarationOf(body, "block-size")).toBe("var(--touch-target)");
  });

  it("no rule names .team-inline-form because the field carries its own button", () => {
    const leftovers = rules.flatMap((rule) =>
      rule.selectors.filter((selector) => selector.includes(".team-inline-form")),
    );

    expect(leftovers).toEqual([]);
  });

  it(".detail-poster is as wide as the content area on a phone", () => {
    const body = lastPhoneRuleBody(".detail-poster");

    expect(declarationOf(body, "width")).toBe("100%");
    expect(declarationOf(body, "margin-inline")).toBe("auto");
  });

  it(".detail-poster-blob is hidden on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".detail-poster-blob"), "display")).toBe("none");
  });
});
