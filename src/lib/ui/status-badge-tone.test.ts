import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STATUS_BADGE_TONES, type StatusBadgeTone } from "@/lib/ui/status-badge-tone";
import { PAYMENT_STATUS_TONES } from "@/lib/finance/payment-display";
import { PROOF_STATUS_TONES } from "@/lib/finance/proof-display";
import {
  documentRequestTone,
  type DocumentRequestReader,
  type RegistrationDocumentDisplayStatus,
} from "@/lib/registration-documents/request-status";

const CSS = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

/**
 * The `data-status` values that carry an actual COLOUR RULE on `.status-badge`.
 *
 * Two exclusions, and each was proven necessary by a probe rather than reasoned about:
 *
 * Selector-scoped, because a plain search for `data-status="eligible"` matches in this stylesheet
 * and would pass the value as valid, but that match belongs to `.eligibility-status-card`.
 *
 * Pseudo-element-excluded, because `.status-badge[data-status="paid"]::before` also matches a
 * class-anchored pattern. A first version of this helper accepted it, and deleting the colour rule
 * while leaving the dot rule kept the test green: the tone would have rendered as a bare grey pill
 * with a coloured dot, which is the defect this file exists to catch. `[^:]` after the bracket is
 * what makes the question "is this value styled" rather than "is this value mentioned".
 */
const tonesDefinedForStatusBadge = (): Set<string> => {
  const pattern = /\.status-badge\[data-status="([^"]+)"\][^:]/g;
  const found = new Set<string>();
  for (const match of CSS.matchAll(pattern)) found.add(match[1]!);
  return found;
};

/** The tones inside the `:is(...)` group that draws the leading dot. */
const tonesWithDot = (): Set<string> => {
  const group = /\.status-badge:is\(([\s\S]*?)\)::before/.exec(CSS);
  if (!group) return new Set();
  const found = new Set<string>();
  for (const match of group[1]!.matchAll(/\[data-status="([^"]+)"\]/g)) found.add(match[1]!);
  return found;
};

describe("the .status-badge tone vocabulary", () => {
  it("agrees with globals.css in BOTH directions", () => {
    // Both directions, because each catches a different mistake: a union value missing from the
    // stylesheet renders an unstyled pill, and a stylesheet value missing from the union is a tone
    // nobody can reach through the type.
    const inCss = tonesDefinedForStatusBadge();

    expect([...inCss].sort()).toEqual([...STATUS_BADGE_TONES].sort());
  });

  it("does NOT admit eligible/ineligible, which belong to a different component", () => {
    // The exact near-miss that shipped. Both strings appear in globals.css, so a substring search
    // clears them; both belong to `.eligibility-status-card` and `.team-eligibility`, and a
    // `.status-badge` carrying either renders grey and dotless.
    expect(CSS).toContain('[data-status="eligible"]');
    expect(tonesDefinedForStatusBadge().has("eligible")).toBe(false);
    expect(tonesDefinedForStatusBadge().has("ineligible")).toBe(false);
  });

  it("gives every tone but `verified` the leading dot its siblings have", () => {
    // `verified` is deliberately outside the dot group: it carries a check icon as its only mark.
    // Everything else must be in it, or one badge in a row renders visibly lighter than the others
    // for no reason a reader can see.
    const dotted = tonesWithDot();
    const expected = STATUS_BADGE_TONES.filter((tone) => tone !== "verified");

    expect([...dotted].sort()).toEqual([...expected].sort());
  });
});

describe("payment lane tone maps", () => {
  const assertEveryToneIsReal = (map: Record<string, StatusBadgeTone>, name: string) => {
    const inCss = tonesDefinedForStatusBadge();

    for (const [status, tone] of Object.entries(map)) {
      expect(
        inCss.has(tone),
        `${name}.${status} = "${tone}", which .status-badge does not style`,
      ).toBe(true);
    }
  };

  it("renders every payment display status with a tone the badge actually styles", () => {
    // This replaces a `toBeTruthy()` assertion that passed for any non-empty string, including the
    // three wrong values it was standing over.
    assertEveryToneIsReal(PAYMENT_STATUS_TONES, "PAYMENT_STATUS_TONES");
  });

  it("renders every proof review status with a tone the badge actually styles", () => {
    assertEveryToneIsReal(PROOF_STATUS_TONES, "PROOF_STATUS_TONES");
  });
});

describe("document request tone function", () => {
  const DISPLAY_STATUSES: RegistrationDocumentDisplayStatus[] = [
    "requested",
    "unfulfilled",
    "submitted",
    "accepted",
    "rejected",
    "cancelled",
  ];
  const READERS: DocumentRequestReader[] = ["candidate", "organiser"];
  const NOW = new Date("2026-08-10T00:00:00.000Z");
  const DUE_DATES = [
    null,
    new Date("2026-08-11T00:00:00.000Z"),
    new Date("2026-09-30T00:00:00.000Z"),
  ];

  it("returns a tone the badge actually styles for every status, reader and due date", () => {
    const inCss = tonesDefinedForStatusBadge();

    for (const status of DISPLAY_STATUSES) {
      for (const reader of READERS) {
        for (const dueAt of DUE_DATES) {
          const tone = documentRequestTone({ status, reader, dueAt, now: NOW });
          expect(
            inCss.has(tone),
            `documentRequestTone(${status}, ${reader}) = "${tone}", which .status-badge does not style`,
          ).toBe(true);
        }
      }
    }
  });
});

const ruleBody = (selector: string): string | null => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(CSS);
  return match ? match[1]! : null;
};

// `ol` and `ul` carry no list style under the global reset, so a numbered list shows no numerals
// unless a class restores them. The reset itself must stay as it is; the class is the repair.
describe("the .prose-list class", () => {
  it("restores decimal numerals", () => {
    const body = ruleBody(".prose-list");

    expect(body, ".prose-list has no rule in globals.css").not.toBeNull();
    expect(body).toMatch(/list-style(?:-type)?:\s*decimal\s*;/);
  });

  it("takes every length from a token", () => {
    const body = ruleBody(".prose-list");

    expect(body, ".prose-list has no rule in globals.css").not.toBeNull();
    expect(body).not.toMatch(/\d+(?:\.\d+)?(?:px|rem|em)\b/);
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

// A field in a grid row is stretched to the row's height. Without this declaration its label and
// control share the spare height, so a field with no line beneath it drops its control below its
// neighbour's.
describe("the .form-field rule", () => {
  it("packs a field's label and control at the top of its row", () => {
    const body = ruleBody(".form-field");

    expect(body, ".form-field has no rule in globals.css").not.toBeNull();
    expect(body).toMatch(/align-content:\s*start\s*;/);
  });
});

const findRuleBody = (selector: string): string | null => {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const ruleStart = CSS.search(new RegExp(`\\n[ ]*${escapedSelector} \\{`));
  if (ruleStart === -1) return null;
  const bodyStart = CSS.indexOf("{", ruleStart);
  const bodyEnd = CSS.indexOf("}", bodyStart);
  return CSS.slice(bodyStart + 1, bodyEnd);
};

describe("a status pill that is a link", () => {
  it("has no underline at rest", () => {
    const body = findRuleBody("a.status-badge");

    expect(body, "globals.css has no rule for a.status-badge").not.toBeNull();
    expect(body).toMatch(/text-decoration:\s*none\s*;/);
  });

  it("keeps its own ink and underlines on hover", () => {
    const body = findRuleBody("a.status-badge:hover");

    expect(body, "globals.css has no rule for a.status-badge:hover").not.toBeNull();
    expect(body).toMatch(/color:\s*var\(--pill-ink, var\(--tone-label-ink\)\)\s*;/);
    expect(body).toMatch(/text-decoration:\s*underline\s*;/);
  });

  it("carries a hit area of the touch target height", () => {
    const body = findRuleBody("a.status-badge::after");

    expect(body, "globals.css has no rule for a.status-badge::after").not.toBeNull();
    expect(body).toMatch(/block-size:\s*var\(--touch-target\)\s*;/);
  });

  it("removes no focus ring", () => {
    const linkPillRules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((rule) =>
      rule[1]!.includes("a.status-badge"),
    );

    expect(linkPillRules.length).toBeGreaterThan(0);
    for (const rule of linkPillRules) {
      expect(rule[2]).not.toMatch(/(^|[\s;])outline[\w-]*\s*:/);
    }
  });
});
