// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { redirect, getCurrentSession, getOwnerProfile, getCandidateProfile, shellProps } =
  vi.hoisted(() => ({
    redirect: vi.fn((path: string): never => {
      throw new Error(`NEXT_REDIRECT ${path}`);
    }),
    getCurrentSession: vi.fn(),
    getOwnerProfile: vi.fn(),
    getCandidateProfile: vi.fn(),
    shellProps: vi.fn(),
  }));

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/server/auth/session", () => ({ getCurrentSession }));
vi.mock("@/server/user-profile/profile-service", () => ({ getOwnerProfile }));
vi.mock("@/server/candidate/candidate-profile-service", () => ({ getCandidateProfile }));
vi.mock("./profile-edit-shell", () => ({
  ProfileEditShell: (props: Record<string, unknown>) => {
    shellProps(props);
    return null;
  },
}));

import ProfileEditPage from "./page";

const CANDIDATE_DETAILS = {
  fullName: "Dimas Pratama",
  phoneNumber: "081234567890",
  occupation: "college_student",
  dateOfBirth: "2004-05-17",
};

const signIn = (role: string, verifiedRoles: string[]) =>
  getCurrentSession.mockResolvedValue({
    user: { id: "user-1", role, verifiedRoles },
    expires: new Date(Date.now() + 60_000).toISOString(),
  });

const personalDataGivenToShell = async (): Promise<unknown> => {
  renderToStaticMarkup(await ProfileEditPage());
  return shellProps.mock.calls[0]![0].personalData;
};

afterEach(() => vi.clearAllMocks());

describe("the Data pribadi card of the profile edit page", () => {
  it("gets the four private fields of a candidate", async () => {
    signIn("candidate", ["candidate"]);
    getCandidateProfile.mockResolvedValue({ userId: "user-1", ...CANDIDATE_DETAILS });

    expect(await personalDataGivenToShell()).toEqual(CANDIDATE_DETAILS);
    expect(getCandidateProfile).toHaveBeenCalledWith("user-1");
  });

  it("is offered to an organizer account that also holds the candidate role", async () => {
    signIn("recruiter", ["recruiter", "candidate"]);
    getCandidateProfile.mockResolvedValue({ userId: "user-1", ...CANDIDATE_DETAILS });

    expect(await personalDataGivenToShell()).toEqual(CANDIDATE_DETAILS);
  });

  it("is left out for a candidate whose details do not exist", async () => {
    signIn("candidate", ["candidate"]);
    getCandidateProfile.mockResolvedValue(null);

    expect(await personalDataGivenToShell()).toBeNull();
  });

  it.each([
    ["recruiter", ["recruiter"]],
    ["platform_ops", ["candidate"]],
    ["finance_ops", ["candidate"]],
    ["reviewer_or_judge", ["candidate"]],
  ])(
    "is left out, and the details are not read, for a %s account without the candidate role",
    async (role, verifiedRoles) => {
      signIn(role, verifiedRoles);

      expect(await personalDataGivenToShell()).toBeNull();
      expect(getCandidateProfile).not.toHaveBeenCalled();
    },
  );
});

describe("the profile edit page for a signed-out visitor", () => {
  it("sends the visitor to sign in and reads nothing", async () => {
    getCurrentSession.mockResolvedValue(null);

    await expect(ProfileEditPage()).rejects.toThrow(
      "NEXT_REDIRECT /auth/login?callbackUrl=/profile/edit",
    );
    expect(getOwnerProfile).not.toHaveBeenCalled();
    expect(getCandidateProfile).not.toHaveBeenCalled();
  });
});
