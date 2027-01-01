import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const findRuleBody = (stylesheet: string, selector: string): string | null => {
  const ruleStart = stylesheet.indexOf(`\n${selector} {`);
  if (ruleStart === -1) return null;
  const bodyStart = stylesheet.indexOf("{", ruleStart);
  const bodyEnd = stylesheet.indexOf("}", bodyStart);
  return stylesheet.slice(bodyStart + 1, bodyEnd);
};

const readStylesheet = (): string =>
  fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

describe("the placeholder and side stack styles of a repost page", () => {
  it("blurs the placeholder filler with the glass blur token and keeps it from selection", () => {
    const ruleBody = findRuleBody(readStylesheet(), ".sign-in-placeholder-filler");

    expect(ruleBody, "globals.css has no rule for .sign-in-placeholder-filler").not.toBeNull();
    expect(ruleBody).toMatch(/filter:\s*blur\(calc\(var\(--glass-blur-focus\) \/ 4\)\);/);
    expect(ruleBody).toMatch(/user-select:\s*none;/);
  });

  it("keeps the side card and the small action row sticky together", () => {
    const stylesheet = readStylesheet();

    const stackBody = findRuleBody(stylesheet, ".detail-side-stack");
    const cardBody = findRuleBody(stylesheet, ".detail-side-stack > .detail-side");

    expect(stackBody, "globals.css has no rule for .detail-side-stack").not.toBeNull();
    expect(stackBody).toMatch(/position:\s*sticky;/);
    expect(cardBody, "globals.css has no rule for the card inside the stack").not.toBeNull();
    expect(cardBody).toMatch(/position:\s*static;/);
  });

  it("gives two facts two columns with the weight of the rule it follows", () => {
    const stylesheet = readStylesheet();
    const selector = ".detail-facts-main:where(:has(> :nth-child(2):last-child))";

    const ruleBody = findRuleBody(stylesheet, selector);

    expect(ruleBody, `globals.css has no rule for ${selector}`).not.toBeNull();
    expect(ruleBody).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/);
    const phoneRuleAt = stylesheet.indexOf("\n  .detail-facts-main {");
    expect(phoneRuleAt).toBeGreaterThan(-1);
    expect(stylesheet.indexOf(`\n${selector} {`)).toBeLessThan(phoneRuleAt);
  });

  it("sets the name of a price in the tile in the font and size of the amount", () => {
    const stylesheet = readStylesheet();
    const selector = ".detail-facts-main .detail-fee-name";

    const ruleBody = findRuleBody(stylesheet, selector);

    expect(ruleBody, `globals.css has no rule for ${selector}`).not.toBeNull();
    expect(ruleBody).toMatch(/font-family:\s*var\(--font-body\);/);
    expect(ruleBody).toMatch(/font-size:\s*var\(--text-meta\);/);
    const amountRuleBody = findRuleBody(stylesheet, ".detail-facts-main .data-text");
    expect(amountRuleBody).toMatch(/font-size:\s*var\(--text-meta\);/);
  });

  it("keeps each prize line of a card on one line", () => {
    const ruleBody = findRuleBody(readStylesheet(), ".competition-prize");

    expect(ruleBody, "globals.css has no rule for .competition-prize").not.toBeNull();
    expect(ruleBody).toMatch(/overflow:\s*hidden;/);
    expect(ruleBody).toMatch(/text-overflow:\s*ellipsis;/);
    expect(ruleBody).toMatch(/white-space:\s*nowrap;/);
  });
});

describe("the narrow screen and cabang detail styles", () => {
  it("lets a closing date with a time break across lines", () => {
    const stylesheet = readStylesheet();
    const selector = ".detail-date-with-time > time";

    const ruleBody = findRuleBody(stylesheet, selector);

    expect(ruleBody, `globals.css has no rule for ${selector}`).not.toBeNull();
    expect(ruleBody).toMatch(/white-space:\s*normal;/);
    const timeRuleAt = stylesheet.indexOf("\ntime {");
    expect(timeRuleAt).toBeGreaterThan(-1);
    expect(stylesheet.indexOf(`\n${selector} {`)).toBeGreaterThan(timeRuleAt);
  });

  it("keeps the line breaks of a cabang description", () => {
    const ruleBody = findRuleBody(readStylesheet(), ".detail-cabang-description");

    expect(ruleBody, "globals.css has no rule for .detail-cabang-description").not.toBeNull();
    expect(ruleBody).toMatch(/white-space:\s*pre-line;/);
  });

  it("starts the note under a value of a detail row at the left", () => {
    const selector = ".ui-detail-row .detail-rail-note";

    const ruleBody = findRuleBody(readStylesheet(), selector);

    expect(ruleBody, `globals.css has no rule for ${selector}`).not.toBeNull();
    expect(ruleBody).toMatch(/text-align:\s*start;/);
  });

  it("wraps a choice of three options on a screen of 360px or less", () => {
    const stylesheet = readStylesheet();
    const queryStart = stylesheet.indexOf("\n@media (max-width: 360px) {");
    expect(queryStart, "globals.css has no query for 360px").toBeGreaterThan(-1);
    const queryEnd = stylesheet.indexOf("\n}", queryStart);
    const query = stylesheet.slice(queryStart, queryEnd);

    const ruleBody = findRuleBody(query, "  .segmented-choice:has(> :nth-child(3))");

    expect(ruleBody, "the 360px query has no rule for three options").not.toBeNull();
    expect(ruleBody).toMatch(/flex-wrap:\s*wrap;/);
    expect(ruleBody).toMatch(/max-width:\s*100%;/);
    expect(queryStart).toBeGreaterThan(stylesheet.indexOf("\n.segmented-choice {"));
  });
});
