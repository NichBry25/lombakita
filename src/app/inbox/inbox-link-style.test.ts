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

describe("the inbox link style", () => {
  it("underlines a link inside an inbox row", () => {
    const stylesheet = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

    const ruleBody = findRuleBody(stylesheet, ".inbox-row-text a");

    expect(ruleBody, "globals.css has no rule for .inbox-row-text a").not.toBeNull();
    expect(ruleBody).toMatch(/text-decoration:\s*underline;/);
  });
});
