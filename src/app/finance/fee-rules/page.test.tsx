// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { mockRequireRolePage, mockListFeeRules } = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockListFeeRules: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/finance/fee-rule-service", () => ({ listFeeRules: mockListFeeRules }));
vi.mock("@/server/finance/fee-rule-audience", () => ({
  countFeeRuleConsents: vi.fn(),
  listInstitutionsAskedByRule: vi.fn(),
}));
vi.mock("./fee-rule-tables", () => ({ FeeRuleTables: () => <p>[fee rule tables]</p> }));

import FinanceFeeRulesPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "ops-1" } });
  mockListFeeRules.mockResolvedValue([]);
});

describe("the finance fee rules page", () => {
  it("has the plain header with no tile", async () => {
    const html = renderToStaticMarkup(await FinanceFeeRulesPage());

    expect(html).toContain('class="page-heading"');
    expect(html).toContain("Aturan biaya platform");
    expect(html).not.toContain("tile-header");
    expect(html).not.toContain("motif-tile");
  });

  it("has no control named Kembali and no form action bar, because it opens from the staff menu", async () => {
    const html = renderToStaticMarkup(await FinanceFeeRulesPage());

    expect(html).not.toContain("Kembali");
    expect(html).not.toContain("form-action-bar");
  });
});
