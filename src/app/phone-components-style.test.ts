import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const readStylesheet = (): string =>
  fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

const PHONE_QUERY = "@media (max-width: 640px) {";

// The text of every max-width: 640px block, up to the line that closes it at column zero.
const phoneBlocksOf = (stylesheet: string): string[] => {
  const blocks: string[] = [];
  let searchFrom = 0;
  while (true) {
    const start = stylesheet.indexOf(`\n${PHONE_QUERY}`, searchFrom);
    if (start === -1) return blocks;
    const end = stylesheet.indexOf("\n}\n", start);
    blocks.push(stylesheet.slice(start, end));
    searchFrom = end;
  }
};

const ruleBodiesIn = (block: string, selector: string): string[] => {
  const bodies: string[] = [];
  let searchFrom = 0;
  while (true) {
    const start = block.indexOf(`\n  ${selector} {`, searchFrom);
    if (start === -1) return bodies;
    const bodyStart = block.indexOf("{", start);
    const bodyEnd = block.indexOf("}", bodyStart);
    bodies.push(block.slice(bodyStart + 1, bodyEnd));
    searchFrom = bodyEnd;
  }
};

const topLevelRuleBodyOf = (stylesheet: string, selector: string): string => {
  const start = stylesheet.indexOf(`\n${selector} {`);
  const bodyStart = stylesheet.indexOf("{", start);
  const bodyEnd = stylesheet.indexOf("}", bodyStart);
  return stylesheet.slice(bodyStart + 1, bodyEnd);
};

describe("the workspace bar does not stick", () => {
  it("sets position static on .admin-nav-unpinned", () => {
    const stylesheet = readStylesheet();

    expect(stylesheet).toContain("\n.admin-nav-unpinned {");
    expect(topLevelRuleBodyOf(stylesheet, ".admin-nav-unpinned")).toMatch(/position:\s*static;/);
  });

  it("states .admin-nav-unpinned after .admin-nav, because both rules weigh the same", () => {
    const stylesheet = readStylesheet();

    const pinnedRuleStart = stylesheet.lastIndexOf("\n.admin-nav {");
    const unpinnedRuleStart = stylesheet.indexOf("\n.admin-nav-unpinned {");

    expect(pinnedRuleStart).toBeGreaterThan(-1);
    expect(unpinnedRuleStart).toBeGreaterThan(pinnedRuleStart);
  });
});

describe("the phone styles of the shared components", () => {
  it("keeps the staff navigation in one scrolling row on a phone", () => {
    const phoneBlocks = phoneBlocksOf(readStylesheet());

    const linkBodies = phoneBlocks.flatMap((block) => ruleBodiesIn(block, ".admin-nav-links"));
    const linkRule = linkBodies.join("\n");

    expect(linkBodies.length, "no phone rule for .admin-nav-links").toBeGreaterThan(0);
    expect(linkRule).toMatch(/flex-wrap:\s*nowrap;/);
    expect(linkRule).toMatch(/overflow-x:\s*auto;/);
    expect(linkRule).not.toMatch(/mask-image:/);
  });
});
