import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const readStylesheet = (): string =>
  fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

const findMediaBlocks = (stylesheet: string, condition: string): string[] => {
  const blocks: string[] = [];
  const opener = `@media (${condition}) {`;
  let searchFrom = 0;
  while (true) {
    const openerStart = stylesheet.indexOf(opener, searchFrom);
    if (openerStart === -1) return blocks;
    let depth = 1;
    let cursor = openerStart + opener.length;
    while (depth > 0 && cursor < stylesheet.length) {
      if (stylesheet[cursor] === "{") depth += 1;
      if (stylesheet[cursor] === "}") depth -= 1;
      cursor += 1;
    }
    blocks.push(stylesheet.slice(openerStart + opener.length, cursor - 1));
    searchFrom = cursor;
  }
};

const findRules = (block: string): { selector: string; body: string }[] => {
  const rules: { selector: string; body: string }[] = [];
  const rulePattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of block.matchAll(rulePattern)) {
    rules.push({ selector: (match[1] ?? "").trim(), body: match[2] ?? "" });
  }
  return rules;
};

const findMaxWidthBlocks = (stylesheet: string): string[] => {
  const conditions = [...stylesheet.matchAll(/@media \((max-width: \d+px)\) \{/g)].map(
    (match) => match[1] ?? "",
  );
  const uniqueConditions = [...new Set(conditions)];
  return uniqueConditions.flatMap((condition) => findMediaBlocks(stylesheet, condition));
};

describe("the poster art on a phone", () => {
  it("keeps the poster art of a competition with no poster on a phone", () => {
    const stylesheet = readStylesheet();

    const homeArtBlocks = findMediaBlocks(stylesheet, "max-width: 1199px");
    const homeArtHidingRules = homeArtBlocks
      .flatMap(findRules)
      .filter((rule) => /display:\s*none/.test(rule.body))
      .filter((rule) => rule.selector.includes(".home-memphis"));

    expect(homeArtHidingRules.length, "no rule hides the home art below 1199px").toBeGreaterThan(0);
    for (const rule of homeArtHidingRules) {
      expect(rule.selector).toContain(":not(.detail-poster-art)");
    }

    const posterArtHidingRules = findMaxWidthBlocks(stylesheet)
      .flatMap(findRules)
      .filter((rule) => /display:\s*none/.test(rule.body))
      .filter((rule) => rule.selector.includes(".detail-poster-art"))
      .filter((rule) => !rule.selector.includes(":not(.detail-poster-art)"));

    expect(posterArtHidingRules).toEqual([]);
  });
});
