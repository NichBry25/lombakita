// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const { mockRequireRolePage, mockIsInstitutionAdminBySlug, mockLoadVerificationSummary } =
  vi.hoisted(() => ({
    mockRequireRolePage: vi.fn(),
    mockIsInstitutionAdminBySlug: vi.fn(),
    mockLoadVerificationSummary: vi.fn(),
  }));

vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/components/institution/institution-competitions-shell", () => ({
  InstitutionCompetitionsShell: () => null,
}));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/institution-members/member-service", () => ({
  isInstitutionAdminBySlug: mockIsInstitutionAdminBySlug,
}));
vi.mock("@/server/institution-workspace/institution-service", () => ({
  loadInstitutionVerificationSummaryBySlug: mockLoadVerificationSummary,
}));

import InstitutionCompetitionsPage from "./page";

const shellPropsOf = async (): Promise<Record<string, unknown>> => {
  const page = (await InstitutionCompetitionsPage({
    params: Promise.resolve({ institutionSlug: "seed-academy" }),
  })) as ReactElement<Record<string, unknown>>;
  return page.props;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockIsInstitutionAdminBySlug.mockResolvedValue(true);
});

describe("the competitions list page", () => {
  it("hands the shell the display name", async () => {
    mockLoadVerificationSummary.mockResolvedValue({ displayName: "Seed Academy" });

    expect(await shellPropsOf()).toEqual({
      institutionSlug: "seed-academy",
      institutionName: "Seed Academy",
    });
  });

  it("falls back to the slug when the institution has no summary", async () => {
    mockLoadVerificationSummary.mockResolvedValue(null);

    expect(await shellPropsOf()).toEqual({
      institutionSlug: "seed-academy",
      institutionName: "seed-academy",
    });
  });
});
