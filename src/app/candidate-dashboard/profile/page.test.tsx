// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

const { redirect } = vi.hoisted(() => ({
  redirect: vi.fn((path: string): never => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect }));

import CandidateProfilePage from "@/app/candidate-dashboard/profile/page";

describe("the old address of the candidate's details", () => {
  it("forwards to the Data pribadi card of the profile edit page", () => {
    expect(() => CandidateProfilePage()).toThrow("NEXT_REDIRECT /profile/edit#data-pribadi");
  });
});
