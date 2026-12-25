// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MotifTile } from "@/components/brand/motif-tile";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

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

const PROFILE_WITHOUT_PICTURE = { avatarUrl: { status: "empty", value: null } };
const PROFILE_WITH_PICTURE = {
  avatarUrl: { status: "populated", value: "https://files.test/avatar.png" },
};

const CANDIDATE_DETAILS = {
  fullName: "Dimas Pratama",
  phoneNumber: "081234567890",
  occupation: "college_student",
  dateOfBirth: "2004-05-17",
};

const signIn = (role: string, verifiedRoles: string[]) => {
  getOwnerProfile.mockResolvedValue(PROFILE_WITHOUT_PICTURE);
  getCurrentSession.mockResolvedValue({
    user: { id: "user-1", role, verifiedRoles },
    expires: new Date(Date.now() + 60_000).toISOString(),
  });
};

const personalDataGivenToShell = async (): Promise<unknown> => {
  renderToStaticMarkup(await ProfileEditPage());
  return shellProps.mock.calls[0]![0].personalData;
};

afterEach(() => vi.clearAllMocks());

describe("the header of the profile edit page", () => {
  const headerOf = async (profile: object = PROFILE_WITHOUT_PICTURE): Promise<string> => {
    signIn("candidate", ["candidate"]);
    getOwnerProfile.mockResolvedValue(profile);
    getCandidateProfile.mockResolvedValue(null);
    const html = renderToStaticMarkup(await ProfileEditPage());
    return html.slice(html.indexOf('<header class="tile-header">'), html.indexOf("</header>"));
  };

  it("shows the profile picture as the tile when the person has one", async () => {
    const header = await headerOf(PROFILE_WITH_PICTURE);

    expect(header).toContain('<img src="https://files.test/avatar.png"');
    expect(header).not.toContain("motif-tile");
  });

  it("shows the motif tile when the person has no profile picture", async () => {
    const header = await headerOf();

    expect(header).toContain('class="motif-tile"');
    expect(header).not.toContain("<img");
  });

  it("has no back arrow in the header, because the form action bar holds it", async () => {
    const header = await headerOf();

    expect(header.startsWith('<header class="tile-header">')).toBe(true);
    expect(header).toContain("<h1>Edit profil</h1>");
    expect(header).not.toContain("Kembali");
  });
});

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

describe("the profile edit page in English", () => {
  const headerIn = async (language: AppLanguage): Promise<string> => {
    signIn("candidate", ["candidate"]);
    getCandidateProfile.mockResolvedValue(null);
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    const html = renderToStaticMarkup(
      <LanguageProvider language={language}>{await ProfileEditPage()}</LanguageProvider>,
    );
    return html.slice(html.indexOf('<header class="tile-header">'), html.indexOf("</header>"));
  };

  const tileOf = (header: string): string => header.slice(0, header.indexOf("<h1>"));

  it("has the English title and the line under it", async () => {
    const header = await headerIn("en");

    expect(header).toContain("<h1>Edit profile</h1>");
    expect(header).toContain(
      ">Update your public identity and the details of your roles. A locked field needs the verification of its role.<",
    );
  });

  it("draws the tile picture from the same text in both languages", async () => {
    const englishTile = tileOf(await headerIn("en"));
    const indonesianTile = tileOf(await headerIn("id"));
    const tileOfIndonesianTitle = renderToStaticMarkup(<MotifTile seedText="Edit profil" />);
    const tileOfEnglishTitle = renderToStaticMarkup(<MotifTile seedText="Edit profile" />);

    expect(tileOfEnglishTitle).not.toBe(tileOfIndonesianTitle);
    expect(englishTile).toContain(tileOfIndonesianTitle);
    expect(englishTile).toBe(indonesianTile);
  });
});
