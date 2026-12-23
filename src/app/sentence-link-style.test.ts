import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

const SENTENCE_LINK_RULE = /\n:is\(([^)]*)\) (a[^{]*) \{([^}]*)\}/;

const sentenceLinkRule = () => {
  const rule = SENTENCE_LINK_RULE.exec(CSS);
  if (rule === null) throw new Error("globals.css has no :is(...) a rule for the sentence link");
  const [, places, linkSelector, declarations] = rule;
  return {
    places: places!.split(",").map((place) => place.trim()),
    linkSelector: linkSelector!,
    declarations: declarations!,
  };
};

describe("the underline of a link", () => {
  it("is drawn for a link inside a paragraph, a feedback body and a publish reason", () => {
    const { places, declarations } = sentenceLinkRule();

    expect(places).toEqual(["p", ".feedback-body", ".publish-reason"]);
    expect(declarations).toContain("text-decoration: underline");
  });

  it("is not drawn for a link that has a class", () => {
    const { linkSelector } = sentenceLinkRule();

    expect(linkSelector).toBe("a:not([class])");
  });

  it("is not drawn for a link in a menu, a fact list, a heading or a table cell", () => {
    const { places } = sentenceLinkRule();

    for (const place of ["li", "ul", "ol", "td", "th", "h1", "h2", "h3", "nav"]) {
      expect(places).not.toContain(place);
    }
  });
});
