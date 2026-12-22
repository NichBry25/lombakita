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

describe("the profile entry actions and cert footer on a phone (step 1)", () => {
  it(".pf-entry-actions puts the edit and delete buttons side by side", () => {
    const body = lastBaseRuleBody(".pf-entry-actions");

    expect(declarationOf(body, "display")).toBe("flex");
    expect(declarationOf(body, "align-items")).toBe("center");
    expect(declarationOf(body, "gap")).toBe("var(--space-2)");
  });

  it(".pf-entry-actions sits on the title's first line on a phone", () => {
    const body = lastPhoneRuleBody(".pf-entry-actions");

    expect(declarationOf(body, "align-self")).toBe("flex-start");
    expect(declarationOf(body, "margin-block-start")).toBe("calc((1lh - var(--space-9)) / 2)");
  });

  it(".pf-entry-row aligns its children to the top on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".pf-entry-row"), "align-items")).toBe("flex-start");
  });

  it(".pf-entry-row .pf-editor-item-main stacks the footer under the text", () => {
    const body = lastPhoneRuleBody(".pf-entry-row .pf-editor-item-main");

    expect(declarationOf(body, "flex-direction")).toBe("column");
    expect(declarationOf(body, "align-items")).toBe("stretch");
  });

  it(".pf-entry-row .pf-cert-file starts at the text column's start", () => {
    expect(declarationOf(lastPhoneRuleBody(".pf-entry-row .pf-cert-file"), "justify-items")).toBe(
      "start",
    );
  });

  it(".pf-entry-row .pf-cert-file-actions starts at the text column's start", () => {
    const body = lastPhoneRuleBody(".pf-entry-row .pf-cert-file-actions");

    expect(declarationOf(body, "justify-content")).toBe("flex-start");
  });
});

describe("the profile entry grid on a phone (round 3)", () => {
  const row = ".pf-entry-row:has(.pf-entry-text)";

  it(`${row} is a grid of the tile, the title and the action group`, () => {
    const body = lastPhoneRuleBody(row);

    expect(declarationOf(body, "display")).toBe("grid");
    expect(declarationOf(body, "grid-template-columns")).toBe("auto minmax(0, 1fr) auto");
    expect(declarationOf(body, "gap")).toBe("var(--space-1) var(--space-4)");
  });

  it(`${row} dissolves the body, main and text wrappers`, () => {
    const body = lastPhoneRuleBody(`${row} .pf-entry-row-body`);

    expect(declarationOf(body, "display")).toBe("contents");
    expect(lastPhoneRuleBody(`${row} .pf-editor-item-main`)).toBe(body);
    expect(lastPhoneRuleBody(`${row} .pf-entry-text`)).toBe(body);
  });

  it(`${row} > .file-row-tile sits at the start of row 1, top-aligned`, () => {
    const body = lastPhoneRuleBody(`${row} > .file-row-tile`);

    expect(declarationOf(body, "grid-area")).toBe("1 / 1");
    expect(declarationOf(body, "align-self")).toBe("start");
  });

  it(`${row} .pf-entry-title takes row 1 beside the actions`, () => {
    expect(declarationOf(lastPhoneRuleBody(`${row} .pf-entry-title`), "grid-area")).toBe("1 / 2");
  });

  it(`${row} > .pf-entry-actions takes the last column of row 1`, () => {
    expect(declarationOf(lastPhoneRuleBody(`${row} > .pf-entry-actions`), "grid-area")).toBe(
      "1 / 3",
    );
  });

  it(`${row} .pf-entry-sub and .pf-cert-file run to the row's end`, () => {
    const sub = lastPhoneRuleBody(`${row} .pf-entry-sub`);

    expect(declarationOf(sub, "grid-column")).toBe("2 / -1");
    expect(lastPhoneRuleBody(`${row} .pf-cert-file`)).toBe(sub);
  });
});

describe("the entry title and description (step 2)", () => {
  it(".pf-entry-sub is one step smaller than the title", () => {
    const body = lastBaseRuleBody(".pf-entry-sub");

    expect(declarationOf(body, "font-size")).toBe("var(--text-meta)");
    expect(declarationOf(body, "color")).toBe("var(--color-ink-soft)");
  });

  it(".pf-entry-text keeps var(--space-1) under the title", () => {
    expect(declarationOf(lastBaseRuleBody(".pf-entry-text"), "gap")).toBe("var(--space-1)");
  });

  it(".profile-entry-text keeps var(--space-1) under the title", () => {
    expect(declarationOf(lastBaseRuleBody(".profile-entry-text"), "gap")).toBe("var(--space-1)");
  });
});

describe("the upload badge on the photo and the banner (step 3)", () => {
  it(".pf-media-pick-badge is hidden outside a phone", () => {
    expect(declarationOf(lastBaseRuleBody(".pf-media-pick-badge"), "display")).toBe("none");
  });

  it(".pf-media-pick-badge sits at the bottom end of the button on a phone", () => {
    const body = lastPhoneRuleBody(".pf-media-pick-badge");

    expect(declarationOf(body, "position")).toBe("absolute");
    expect(declarationOf(body, "inset-block-end")).toBe("var(--space-2)");
    expect(declarationOf(body, "inset-inline-end")).toBe("var(--space-2)");
    expect(declarationOf(body, "display")).toBe("inline-flex");
    expect(declarationOf(body, "border-radius")).toBe("var(--radius-pill)");
  });

  it(".pf-media-pick is the badge's positioning box on a phone", () => {
    expect(declarationOf(lastPhoneRuleBody(".pf-media-pick"), "position")).toBe("relative");
  });
});

describe("the paging order on a phone (step 7)", () => {
  it(".registration-table-paging > .pagination comes first and is centred", () => {
    const body = lastPhoneRuleBody(".registration-table-paging > .pagination");

    expect(declarationOf(body, "order")).toBe("0");
    expect(declarationOf(body, "flex")).toBe("1 0 100%");
    expect(declarationOf(body, "justify-content")).toBe("center");
  });

  it(".registration-table-paging > .record-meta stays after the page group", () => {
    expect(
      declarationOf(lastPhoneRuleBody(".registration-table-paging > .record-meta"), "order"),
    ).toBe("1");
  });

  it(".registration-table-paging centres what is left of the row", () => {
    expect(declarationOf(lastPhoneRuleBody(".registration-table-paging"), "justify-content")).toBe(
      "center",
    );
  });
});
