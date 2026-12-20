import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const readStylesheet = (): string =>
  fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

const PRESSED_FILL = /background:\s*var\(--color-link-card-pressed\);/;

const startOfFinalPhoneBlock = (stylesheet: string): number =>
  stylesheet.indexOf(
    "@media (max-width: 640px) {",
    stylesheet.indexOf("neighbouring targets keep"),
  );

const findRuleBody = (stylesheet: string, selector: string, from = 0): string | null => {
  const ruleStart = stylesheet.indexOf(`\n  ${selector} {`, from);
  const flatRuleStart = stylesheet.indexOf(`\n${selector} {`, from);
  const start = ruleStart === -1 ? flatRuleStart : ruleStart;
  if (start === -1) return null;
  const bodyStart = stylesheet.indexOf("{", start);
  const bodyEnd = stylesheet.indexOf("}", bodyStart);
  return stylesheet.slice(bodyStart + 1, bodyEnd);
};

const phoneRuleBody = (selector: string): string | null => {
  const stylesheet = readStylesheet();
  return findRuleBody(stylesheet, selector, startOfFinalPhoneBlock(stylesheet));
};

const expectPhoneDeclaration = (selector: string, declaration: RegExp) => {
  const body = phoneRuleBody(selector);

  expect(body, `the phone block of globals.css has no rule for ${selector}`).not.toBeNull();
  expect(body).toMatch(declaration);
};

const expectPressedFill = (selector: string) => {
  const body = findRuleBody(readStylesheet(), selector);

  expect(body, `globals.css has no pressed rule for ${selector}`).not.toBeNull();
  expect(body).toMatch(PRESSED_FILL);
};

describe("phone spacing between targets", () => {
  it(".header-actions keeps 8px between the header icons", () => {
    expectPhoneDeclaration(".header-actions", /gap:\s*var\(--space-2\);/);
  });

  it(".footer-link-grid keeps 8px between the footer link rows", () => {
    expectPhoneDeclaration(".footer-link-grid", /row-gap:\s*var\(--space-2\);/);
  });

  it(".admin-nav-links keeps 8px between the staff menu links", () => {
    expectPhoneDeclaration(".admin-nav-links", /gap:\s*var\(--space-2\);/);
  });

  it(".detail-side-footer keeps 8px between the lomba page actions", () => {
    expectPhoneDeclaration(".detail-side-footer", /column-gap:\s*var\(--space-2\);/);
  });

  it(".segmented-filter keeps 8px between the dashboard filter tabs", () => {
    expectPhoneDeclaration(".segmented-filter", /gap:\s*var\(--space-2\);/);
  });

  it(".info-hint-button keeps 8px between its press area and its neighbours", () => {
    expectPhoneDeclaration(".info-hint-button", /margin-inline:\s*var\(--space-2\);/);
  });

  it(".participant-summary-exports keeps 8px between the export links", () => {
    expectPhoneDeclaration(".participant-summary-exports", /gap:\s*var\(--space-2\);/);
  });

  it(".participant-summary-buttons keeps 8px between wrapped rows", () => {
    expectPhoneDeclaration(".participant-summary-buttons", /row-gap:\s*var\(--space-2\);/);
  });

  it(".profile-link-row keeps its rows 8px apart", () => {
    expectPhoneDeclaration(".profile-link-row", /margin-block:\s*var\(--space-1\);/);
  });

  it(".pf-identity-media-row stops the photo button touching the banner button", () => {
    expectPhoneDeclaration(".pf-identity-media-row", /margin-block-start:\s*var\(--space-2\);/);
  });
});

describe("pressed look of whole-card links", () => {
  it(".competition-card shows the pressed fill while its cover or title link is pressed", () => {
    expectPressedFill(
      ".competition-card:has(.competition-cover:active, .competition-title-link:active)",
    );
  });

  it(".hub-card shows the pressed fill while it is pressed", () => {
    expectPressedFill(".hub-card:not(.hub-card--action):active");
  });

  it("a.ui-card shows the pressed fill while the card link is pressed", () => {
    expectPressedFill("a.ui-card:active");
  });

  it(".ui-card shows the pressed fill while its stretched title link is pressed", () => {
    expectPressedFill(".ui-card:has(.record-row-title:active)");
  });

  it(".saved-card shows the pressed fill while its stretched title link is pressed", () => {
    expectPressedFill(".saved-card:has(.record-row-title:active)");
  });

  it(".page-card shows the pressed fill on a participant's card while its name link is pressed", () => {
    const stylesheet = readStylesheet();
    const selector = '.ui-table-frame[data-stacked="true"]';
    const ruleStart = stylesheet.indexOf(`  .page-card\n    ${selector}`);

    expect(ruleStart, "globals.css has no pressed rule for a participant card").not.toBe(-1);
    const bodyStart = stylesheet.indexOf("{", ruleStart);
    const bodyEnd = stylesheet.indexOf("}", bodyStart);
    expect(stylesheet.slice(ruleStart, bodyStart)).toContain(":has(.ui-table-link:active)");
    expect(stylesheet.slice(bodyStart, bodyEnd)).toMatch(PRESSED_FILL);
  });

  it("adds no hover style for the pressed fill", () => {
    const stylesheet = readStylesheet();

    expect(stylesheet).not.toMatch(/:hover[^{]*\{[^}]*color-link-card-pressed/);
  });
});

describe("icon beside a wrapped title", () => {
  it.each([
    ".page-heading-title-row",
    ".home-section-header",
    ".page-card-head",
    ".heading-with-hint",
    ".form-label-row",
  ])("%s lines its icon up with the first title line", (selector) => {
    const stylesheet = readStylesheet();
    const blockStart = startOfFinalPhoneBlock(stylesheet);
    const blockEnd = stylesheet.indexOf("\n}\n", blockStart);
    const phoneBlock = stylesheet.slice(blockStart, blockEnd);
    const listStart = phoneBlock.indexOf(`  ${selector}`);
    const bodyStart = phoneBlock.indexOf("{", listStart);
    const bodyEnd = phoneBlock.indexOf("}", bodyStart);

    expect(listStart, `the phone block has no rule naming ${selector}`).not.toBe(-1);
    expect(phoneBlock.slice(bodyStart, bodyEnd)).toMatch(/align-items:\s*flex-start;/);
  });

  it(".tile-header-row keeps its icon on the first title line", () => {
    const stylesheet = readStylesheet();
    const phoneStart = stylesheet.indexOf("@media (max-width: 640px) {\n  .tile-header-row {");

    expect(phoneStart).not.toBe(-1);
    expect(findRuleBody(stylesheet, ".tile-header-row", phoneStart)).toMatch(
      /align-items:\s*flex-start;/,
    );
  });
});

describe("one-row bottom bars on a phone", () => {
  it(".edit-bar-leave-label is hidden the way .sr-only hides it", () => {
    expectPhoneDeclaration(".edit-bar-leave-label", /clip-path:\s*inset\(50%\);/);
    expectPhoneDeclaration(".edit-bar-leave-label", /clip:\s*rect\(0, 0, 0, 0\);/);
    expectPhoneDeclaration(".edit-bar-leave-label", /position:\s*absolute;/);
  });

  it('.form-action-bar[data-variant="page"] .bar-note is hidden', () => {
    expectPhoneDeclaration('.form-action-bar[data-variant="page"] .bar-note', /display:\s*none;/);
  });

  it(".registration-team-bar keeps Bubarkan tim and the register action on one row", () => {
    const stylesheet = readStylesheet();
    const panel =
      '.form-action-bar.registration-team-bar[data-variant="page"] .form-action-bar-panel';
    const end = '.form-action-bar.registration-team-bar[data-variant="page"] .form-action-bar-end';
    const panelBody = findRuleBody(stylesheet, panel);
    const endBody = findRuleBody(stylesheet, end);

    expect(panelBody, "globals.css has no phone rule for the team bar panel").not.toBeNull();
    expect(panelBody).toMatch(/flex-wrap:\s*nowrap;/);
    expect(panelBody).toMatch(/justify-content:\s*space-between;/);
    expect(panelBody).not.toMatch(/flex-direction:\s*column;/);
    expect(endBody, "globals.css has no phone rule for the team bar end").not.toBeNull();
    expect(endBody).toMatch(/flex-wrap:\s*nowrap;/);
  });
});

describe("round 2 phone fixes", () => {
  it(".form-label-row:has(> .info-hint) ends 4px lower so the press area clears the field", () => {
    expectPhoneDeclaration(
      ".form-label-row:has(> .info-hint)",
      /margin-block-end:\s*var\(--space-1\);/,
    );
  });

  it(".search-suggest-actions keeps 8px between the clear button and Cari", () => {
    expectPhoneDeclaration(".search-suggest-actions", /gap:\s*var\(--space-2\);/);
  });

  it(".pf-entry-row .pf-editor-item-main lines the edit button up with the first title line", () => {
    expectPhoneDeclaration(".pf-entry-row .pf-editor-item-main", /align-items:\s*flex-start;/);
  });

  it(".ui-page-section-heading lines its controls up with the first heading line", () => {
    expectPhoneDeclaration(".ui-page-section-heading", /align-items:\s*flex-start;/);
    expectPhoneDeclaration(
      ".ui-page-section-heading h2",
      /padding-block:\s*calc\(\(var\(--touch-target\) - 1\.25em\) \/ 2\);/,
    );
  });
});
