import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRedirectError } from "next/dist/client/components/redirect";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(),
  staffSession: vi.fn(),
  notFound: vi.fn(),
  redirect: vi.fn(),
  getDb: vi.fn(),
  featured: vi.fn(),
  feeRules: vi.fn(),
  blocked: vi.fn(),
  barred: vi.fn(),
  blockedCount: vi.fn(),
  barredCount: vi.fn(),
  payments: vi.fn(),
  detail: vi.fn(),
  ledger: vi.fn(),
  stillFrozen: vi.fn(),
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mocks.guard }));
vi.mock("@/server/auth/session", () => ({ requireSessionRole: mocks.staffSession }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound, redirect: mocks.redirect }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/components/ui", () => ({
  PageHeader: () => null,
  TileHeader: () => null,
  Feedback: () => null,
  EmptyState: () => null,
  Icon: () => null,
  Card: () => null,
  Tabs: () => null,
  FormActionBar: () => null,
  IconButtonLink: () => null,
  Pagination: () => null,
}));
vi.mock("@/server/db/client", () => ({ getDb: mocks.getDb }));
vi.mock("@/server/competitions/competition-report-service", () => ({
  listStillFrozenCompetitions: mocks.stillFrozen,
}));
vi.mock("@/server/finance/fee-rule-service", () => ({ listFeeRules: mocks.feeRules }));
vi.mock("@/server/finance/fee-rule-audience", () => ({
  countFeeRuleConsents: vi.fn(async () => 0),
  listInstitutionsAskedByRule: vi.fn(async () => []),
}));
vi.mock("@/server/finance/ops-payment-review", () => ({
  loadOpsBlockedCompetitions: mocks.blocked,
  loadOpsBarredProofs: mocks.barred,
  countOpsBlockedCompetitions: mocks.blockedCount,
  countOpsBarredProofs: mocks.barredCount,
  OPS_LIST_PAGE_SIZE: 20,
}));
vi.mock("@/server/finance/dispute-view", () => ({
  loadDisputePayments: mocks.payments,
  loadDisputePaymentDetail: mocks.detail,
  loadDisputeLedgerState: mocks.ledger,
}));
vi.mock("./admin/featured/featured-row-form", () => ({ FeaturedRowForm: () => null }));
vi.mock("./finance/fee-rules/fee-rule-form", () => ({ FeeRuleForm: () => null }));
vi.mock("./finance/payments/tertahan/ops-payment-actions", () => ({
  OpsPaymentActions: () => null,
}));
vi.mock("./finance/payments/tertahan/ops-payment-search", () => ({
  OpsPaymentSearch: () => null,
}));
vi.mock("./admin/moderation/moderation-console", () => ({ ModerationConsole: () => null }));
vi.mock("@/components/admin/host-check-queue", () => ({ HostCheckQueue: () => null }));
vi.mock("@/components/admin/host-trust-watch-list", () => ({ HostTrustWatchList: () => null }));
vi.mock("@/components/admin/tick-queue", () => ({ TickQueue: () => null }));
vi.mock("./finance/payments/[paymentId]/dispute-proof-file-button", () => ({
  DisputeProofFileButton: () => null,
}));

const READERS = [
  mocks.getDb,
  mocks.featured,
  mocks.feeRules,
  mocks.blocked,
  mocks.barred,
  mocks.payments,
  mocks.detail,
  mocks.ledger,
  mocks.stillFrozen,
];
const CASES = [
  {
    path: "/admin",
    role: "platform_ops",
    readers: [],
    run: async () => (await import("./admin/page")).default(),
  },
  {
    path: "/admin/featured",
    role: "platform_ops",
    readers: [mocks.getDb, mocks.featured],
    run: async () => (await import("./admin/featured/page")).default(),
  },
  {
    path: "/admin/moderation",
    role: "platform_ops",
    readers: [mocks.stillFrozen],
    run: async () =>
      (await import("./admin/moderation/page")).default({ searchParams: Promise.resolve({}) }),
  },
  {
    path: "/admin/host-checks",
    role: "platform_ops",
    readers: [],
    run: async () =>
      (await import("./admin/host-checks/page")).default({ searchParams: Promise.resolve({}) }),
  },
  {
    path: "/admin/verification",
    role: "platform_ops",
    readers: [],
    run: async () => (await import("./admin/verification/page")).default(),
  },
  {
    path: "/finance",
    role: "finance_ops",
    readers: [],
    run: async () => (await import("./finance/page")).default(),
  },
  {
    path: "/finance/payments",
    role: "finance_ops",
    readers: [mocks.payments],
    run: async () => (await import("./finance/payments/page")).default(),
  },
  {
    path: "/finance/payments/[paymentId]",
    callbackPath: "/finance/payments",
    role: "finance_ops",
    readers: [mocks.detail, mocks.ledger],
    run: async () =>
      (await import("./finance/payments/[paymentId]/page")).default({
        params: Promise.resolve({ paymentId: "test-payment" }),
      }),
  },
  {
    path: "/finance/payments/tertahan",
    role: "finance_ops",
    readers: [mocks.blocked, mocks.barred],
    run: async () =>
      (await import("./finance/payments/tertahan/page")).default({
        searchParams: Promise.resolve({}),
      }),
  },
  {
    path: "/finance/fee-rules",
    role: "finance_ops",
    readers: [mocks.feeRules],
    run: async () => (await import("./finance/fee-rules/page")).default(),
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.guard.mockResolvedValue(undefined);
  mocks.staffSession.mockResolvedValue({ user: { id: "ops_1" } });
  for (const reader of [
    mocks.featured,
    mocks.feeRules,
    mocks.blocked,
    mocks.barred,
    mocks.payments,
    mocks.stillFrozen,
  ]) {
    reader.mockResolvedValue([]);
  }
  mocks.blockedCount.mockResolvedValue({ competitions: 0, proofs: 0 });
  mocks.barredCount.mockResolvedValue(0);
  const query = {
    select: vi.fn(),
    from: vi.fn(),
    innerJoin: vi.fn(),
    where: vi.fn(),
    orderBy: mocks.featured,
  };
  for (const method of [query.select, query.from, query.innerJoin, query.where])
    method.mockReturnValue(query);
  mocks.getDb.mockReturnValue(query);
  mocks.detail.mockResolvedValue({
    competitionTitle: "Test",
    payerDisplayName: "Test",
    institutionSlug: "test",
    owedAmount: 0,
    currency: "IDR",
    dueAt: null,
    proofId: null,
    history: [],
  });
  mocks.ledger.mockResolvedValue({ status: "pending", netRecordedAmount: 0, currency: "IDR" });
});

describe.each(CASES)("operator page $path", (entry) => {
  it("refuses before reading data when the role guard redirects", async () => {
    const refusal = getRedirectError("/auth/login?callbackUrl=%2Fadmin", "replace");
    mocks.guard.mockRejectedValue(refusal);
    mocks.detail.mockResolvedValue(null);
    await expect(entry.run()).rejects.toBe(refusal);
    expect(mocks.guard).toHaveBeenCalledExactlyOnceWith(entry.role, {
      callbackPath: entry.callbackPath ?? entry.path,
    });
    for (const reader of READERS) expect(reader).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it("reads exactly once when the role guard resolves", async () => {
    await entry.run();
    expect(mocks.guard).toHaveBeenCalledExactlyOnceWith(entry.role, {
      callbackPath: entry.callbackPath ?? entry.path,
    });
    for (const reader of READERS) {
      expect(reader).toHaveBeenCalledTimes(
        entry.readers.some((expectedReader) => expectedReader === reader) ? 1 : 0,
      );
    }
  });
});

it("sends the old document queue address to the Centang tab once the guard resolves", async () => {
  await (await import("./admin/verification/page")).default();

  expect(mocks.guard).toHaveBeenCalledExactlyOnceWith("platform_ops", {
    callbackPath: "/admin/verification",
  });
  expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/admin/host-checks?tab=centang");
});
