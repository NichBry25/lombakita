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

describe("the focus ring on a brand band", () => {
  it("takes the lime token in the light theme", () => {
    const ruleBody = findRuleBody(readStylesheet(), '[data-theme="light"] .brand-band');

    expect(ruleBody, "globals.css has no light-theme rule for .brand-band").not.toBeNull();
    expect(ruleBody).toMatch(/--focus-color:\s*var\(--brand-lime\);/);
  });

  it("keeps the palm ring on a white panel inside a band in the light theme", () => {
    const ruleBody = findRuleBody(
      readStylesheet(),
      '[data-theme="light"] .brand-band .glass-focus > *',
    );

    expect(
      ruleBody,
      "globals.css has no light-theme rule for a panel inside a band",
    ).not.toBeNull();
    expect(ruleBody).toMatch(/--focus-color:\s*var\(--brand-palm\);/);
  });

  it("sets the focus colour in no dark-theme rule, so the dark theme keeps its own", () => {
    const darkRuleSettingFocus = /\[data-theme="dark"\][^{}]*\{[^}]*--focus-color:/;

    expect(readStylesheet()).not.toMatch(darkRuleSettingFocus);
  });
});

describe("the poster links under the card", () => {
  it("keep only the wrapping row and take their look from the outline button", () => {
    const stylesheet = readStylesheet();
    const ruleBody = findRuleBody(stylesheet, ".detail-poster-links");

    expect(ruleBody, "globals.css has no rule for .detail-poster-links").not.toBeNull();
    expect(ruleBody).toMatch(/flex-wrap:\s*wrap;/);
    expect(ruleBody).toMatch(/list-style:\s*none;/);
    expect(stylesheet).not.toContain(".detail-poster-links a");
  });
});

describe("the poster control on the card", () => {
  it("draws a lime ring over a palm halo, so it shows on a pale poster and on a dark one", () => {
    const ruleBody = findRuleBody(readStylesheet(), ".detail-poster-expand:focus-visible");

    expect(ruleBody, "globals.css has no focus rule for .detail-poster-expand").not.toBeNull();
    expect(ruleBody).toMatch(/outline:\s*var\(--focus-width\) solid var\(--brand-lime\);/);
    expect(ruleBody).toMatch(/box-shadow:[^;]*var\(--brand-palm\);/);
  });
});
