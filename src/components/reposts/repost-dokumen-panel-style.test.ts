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

describe("the Dokumen lomba box style", () => {
  it("draws a thin line border, the panel radius and the inner padding", () => {
    const stylesheet = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

    const ruleBody = findRuleBody(stylesheet, ".repost-dokumen-panel");

    expect(ruleBody, "globals.css has no rule for .repost-dokumen-panel").not.toBeNull();
    expect(ruleBody).toMatch(/border:\s*var\(--border-thin\) solid var\(--color-line\);/);
    expect(ruleBody).toMatch(/border-radius:\s*var\(--radius-panel\);/);
    expect(ruleBody).toMatch(/padding:\s*var\(--space-(5|4)\);/);
    expect(ruleBody).not.toMatch(/background/);
    expect(ruleBody).not.toMatch(/box-shadow/);
  });
});
