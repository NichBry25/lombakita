import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

type StyleRule = {
  selector: string;
  body: string;
  enclosingAtRules: string[];
};

const readProjectFile = (relativePath: string): string =>
  fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");

const stripComments = (stylesheet: string): string => stylesheet.replace(/\/\*[\s\S]*?\*\//g, "");

const collectRules = (stylesheet: string): StyleRule[] => {
  const rules: StyleRule[] = [];
  const openAtRules: string[] = [];
  const blockKinds: Array<"at-rule" | "rule"> = [];
  let preludeStart = 0;
  let ruleSelector = "";
  let ruleBodyStart = 0;

  for (let index = 0; index < stylesheet.length; index += 1) {
    const character = stylesheet[index];
    if (character === "{") {
      const prelude = stylesheet.slice(preludeStart, index).trim();
      if (prelude.startsWith("@")) {
        openAtRules.push(prelude);
        blockKinds.push("at-rule");
      } else {
        ruleSelector = prelude;
        ruleBodyStart = index + 1;
        blockKinds.push("rule");
      }
      preludeStart = index + 1;
    } else if (character === "}") {
      const kind = blockKinds.pop();
      if (kind === "rule") {
        rules.push({
          selector: ruleSelector,
          body: stylesheet.slice(ruleBodyStart, index),
          enclosingAtRules: [...openAtRules],
        });
      } else {
        openAtRules.pop();
      }
      preludeStart = index + 1;
    } else if (character === ";" && blockKinds[blockKinds.length - 1] !== "rule") {
      preludeStart = index + 1;
    }
  }
  return rules;
};

const readRules = (relativePath: string): StyleRule[] =>
  collectRules(stripComments(readProjectFile(relativePath)));

const isInsideMouseOnlyBlock = (rule: StyleRule): boolean =>
  rule.enclosingAtRules.some(
    (atRule) => atRule.includes("hover: hover") && atRule.includes("pointer: fine"),
  );

const isInsideBlockMatching = (rule: StyleRule, ...fragments: string[]): boolean =>
  rule.enclosingAtRules.some((atRule) => fragments.every((fragment) => atRule.includes(fragment)));

const glassTiers = [
  { selector: ".glass-chrome", fallback: "--glass-chrome-fallback" },
  { selector: ".glass-focus", fallback: "--glass-focus-fallback" },
  { selector: ".glass-overlay", fallback: "--glass-overlay-fallback" },
];

const expectEveryTierToDrawNoBlur = (
  rules: StyleRule[],
  blockFilter: (rule: StyleRule) => boolean,
) => {
  for (const tier of glassTiers) {
    const tierRule = rules.find((rule) => blockFilter(rule) && rule.selector === tier.selector);
    expect(tierRule, `no ${tier.selector} rule in the expected block`).toBeDefined();
    expect(tierRule?.body).toMatch(/(?<!-webkit-)backdrop-filter:\s*none;/);
    expect(tierRule?.body).toMatch(/-webkit-backdrop-filter:\s*none;/);
    expect(tierRule?.body).toContain(`var(${tier.fallback})`);
  }
};

describe("phone foundation styles", () => {
  it("keeps every hover look inside a hover-capable pointer block", () => {
    const hoverRules = readRules("src/app/globals.css").filter((rule) =>
      rule.selector.includes(":hover"),
    );
    expect(
      hoverRules.length,
      "found no :hover rule in globals.css, nothing to check",
    ).toBeGreaterThan(0);

    const ungatedRules = hoverRules.filter((rule) => !isInsideMouseOnlyBlock(rule));
    const gatedRules = hoverRules.filter(isInsideMouseOnlyBlock);

    expect(ungatedRules.map((rule) => rule.selector)).toEqual([]);
    expect(gatedRules.length).toBeGreaterThan(0);
  });

  it("gives the phone its own body size and side padding", () => {
    const tokenRules = readRules("src/styles/brand-tokens.css");

    const phoneBodyRule = tokenRules.find(
      (rule) =>
        isInsideBlockMatching(rule, "max-width: 640px") &&
        /--text-body:\s*1\.0625rem;/.test(rule.body),
    );
    expect(
      phoneBodyRule,
      "no --text-body of 1.0625rem inside a max-width: 640px block",
    ).toBeDefined();
    expect(phoneBodyRule?.selector).toBe("body");

    const paddingDeclaration = tokenRules
      .map((rule) => rule.body.match(/--page-padding-mobile:\s*([^;]+);/)?.[1])
      .find((value) => value !== undefined);
    expect(paddingDeclaration).toBe(
      "max(1rem, env(safe-area-inset-left), env(safe-area-inset-right))",
    );
  });

  it("keeps every root token block outside at-rules", () => {
    const rootTokenSelectors = [":root", '[data-theme="light"]', '[data-theme="dark"]'];
    const isRootTokenSelector = (selector: string): boolean =>
      selector
        .split(",")
        .map((part) => part.trim())
        .every((part) => rootTokenSelectors.includes(part));

    const rules = [
      ...readRules("src/styles/brand-tokens.css"),
      ...readRules("src/app/globals.css"),
    ];
    const rootRulesInsideAtRules = rules
      .filter((rule) => isRootTokenSelector(rule.selector))
      .filter((rule) => rule.enclosingAtRules.length > 0)
      .map((rule) => `${rule.selector} inside ${rule.enclosingAtRules.join(" > ")}`);

    expect(rootRulesInsideAtRules).toEqual([]);
  });

  it("draws no blur on a phone or for a visitor who asks for less transparency", () => {
    const rules = readRules("src/app/globals.css");

    expectEveryTierToDrawNoBlur(rules, (rule) => isInsideBlockMatching(rule, "max-width: 640px"));
    expectEveryTierToDrawNoBlur(rules, (rule) =>
      isInsideBlockMatching(rule, "prefers-reduced-transparency: reduce", "prefers-contrast: more"),
    );
  });

  it("lets the keyboard resize the page", () => {
    const layoutSource = readProjectFile("src/app/layout.tsx");
    const viewportExport = layoutSource.match(/export const viewport: Viewport = \{([^}]*)\}/);

    expect(viewportExport, "layout.tsx has no viewport export").not.toBeNull();
    expect(viewportExport?.[1]).toMatch(/interactiveWidget:\s*"resizes-content"/);
  });

  it("uses small-viewport units for full-height layouts", () => {
    const stylesheet = stripComments(readProjectFile("src/app/globals.css"));

    expect(stylesheet.match(/\b\d+(\.\d+)?vh\b/g) ?? []).toEqual([]);
    expect(stylesheet.match(/100svh/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
    expect(stylesheet.match(/100dvh/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
  });
});
