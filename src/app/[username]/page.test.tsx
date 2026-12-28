// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { buildPublicProfileResponse } from "@/server/user-profile/profile-core";
import { emptyProfileCollections } from "@/server/user-profile/profile-collections-core";

const {
  mockGetCurrentSession,
  mockGetPublicProfile,
  mockIsUsernameOwnedBy,
  mockNotFound,
  mockRedirect,
} = vi.hoisted(() => ({
  mockGetCurrentSession: vi.fn(),
  mockGetPublicProfile: vi.fn(),
  mockIsUsernameOwnedBy: vi.fn(),
  mockNotFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  mockRedirect: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: mockNotFound, redirect: mockRedirect }));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/server/user-profile/profile-service", () => ({
  getPublicProfile: mockGetPublicProfile,
  isUsernameOwnedBy: mockIsUsernameOwnedBy,
}));

import PublicProfilePage, { generateMetadata } from "@/app/[username]/page";
import { readRequestLanguage } from "@/server/language/request-language";

const baseRow = {
  id: "u1",
  username: "john_abc1",
  email: "john@example.com",
  role: "candidate",
  recruiterVerificationTier: "unverified" as const,
  displayName: "John Doe",
  summary: "A developer",
  location: "Jakarta",
  avatarUrl: null,
};

const renderPublicProfile = async () => {
  const page = await PublicProfilePage({ params: Promise.resolve({ username: "john_abc1" }) });
  return renderToStaticMarkup(page);
};

describe("the public profile badges", () => {
  afterEach(() => vi.clearAllMocks());

  it("shows no recruiter badge for a recruiter platform ops have not approved", async () => {
    mockGetCurrentSession.mockResolvedValue(null);
    mockIsUsernameOwnedBy.mockResolvedValue(false);
    mockGetPublicProfile.mockResolvedValue(
      buildPublicProfileResponse(
        {
          ...baseRow,
          candidateVerifiedAt: null,
          recruiterVerifiedAt: new Date(),
          recruiterVerificationTier: "minimal",
        },
        emptyProfileCollections(),
      ),
    );

    const html = await renderPublicProfile();

    expect(html).not.toContain("Rekruter Terverifikasi");
    expect(html).not.toContain("Penyelenggara terverifikasi");
    expect(html).not.toContain("pf-badges");
  });

  it("shows the trusted badge for a recruiter platform ops approved", async () => {
    mockGetCurrentSession.mockResolvedValue(null);
    mockIsUsernameOwnedBy.mockResolvedValue(false);
    mockGetPublicProfile.mockResolvedValue(
      buildPublicProfileResponse(
        {
          ...baseRow,
          candidateVerifiedAt: null,
          recruiterVerifiedAt: new Date(),
          recruiterVerificationTier: "elevated",
        },
        emptyProfileCollections(),
      ),
    );

    const html = await renderPublicProfile();

    expect(html).toContain("Penyelenggara terverifikasi");
    expect(html).not.toContain("Rekruter Terverifikasi");
  });

  it("shows only the candidate badge for a candidate whose recruiter role awaits approval", async () => {
    mockGetCurrentSession.mockResolvedValue(null);
    mockIsUsernameOwnedBy.mockResolvedValue(false);
    mockGetPublicProfile.mockResolvedValue(
      buildPublicProfileResponse(
        {
          ...baseRow,
          candidateVerifiedAt: new Date(),
          recruiterVerifiedAt: new Date(),
          recruiterVerificationTier: "minimal",
        },
        emptyProfileCollections(),
      ),
    );

    const html = await renderPublicProfile();

    expect(html).toContain("Kandidat Terverifikasi");
    expect(html).toContain('data-status="verified"');
    expect(html).not.toContain('data-status="open"');
    expect(html).not.toContain("Rekruter Terverifikasi");
    expect(html).not.toContain("Penyelenggara terverifikasi");
  });
});

describe("the public profile page without a profile", () => {
  afterEach(() => vi.clearAllMocks());

  it("shows the not-found page and the not-found tab title for an account with no public profile", async () => {
    const notFoundError = new Error("NEXT_NOT_FOUND");
    mockGetCurrentSession.mockResolvedValue(null);
    mockIsUsernameOwnedBy.mockResolvedValue(false);
    mockGetPublicProfile.mockResolvedValue(null);
    const params = Promise.resolve({ username: "john_abc1" });

    await expect(PublicProfilePage({ params })).rejects.toThrow(notFoundError);
    await expect(generateMetadata({ params })).resolves.toMatchObject({
      title: "Halaman tidak ditemukan · Lombakita",
    });
  });
});

describe("the public profile's tab and description in English", () => {
  afterEach(() => vi.clearAllMocks());

  const englishMetadataOf = async (profile: unknown) => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce("en");
    mockGetPublicProfile.mockResolvedValue(profile);
    return generateMetadata({ params: Promise.resolve({ username: "john_abc1" }) });
  };

  it("describes a profile without a bio", async () => {
    const profile = buildPublicProfileResponse(
      {
        ...baseRow,
        candidateVerifiedAt: null,
        recruiterVerifiedAt: null,
      },
      emptyProfileCollections(),
    );

    const metadata = await englishMetadataOf({ ...profile, bio: null });

    expect(metadata.description).toBe("Profile of John Doe on Lombakita.");
  });

  it("titles a missing profile as not found", async () => {
    const metadata = await englishMetadataOf(null);

    expect(metadata).toStrictEqual({ title: "Page not found · Lombakita" });
  });
});

describe("the public profile of a deleted account", () => {
  afterEach(() => vi.clearAllMocks());

  const deletedProfile = () =>
    buildPublicProfileResponse(
      {
        ...baseRow,
        displayName: "Akun dihapus",
        candidateVerifiedAt: null,
        recruiterVerifiedAt: null,
      },
      emptyProfileCollections(),
    );

  const serveDeletedProfile = (language: "id" | "en") => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    mockGetCurrentSession.mockResolvedValue(null);
    mockIsUsernameOwnedBy.mockResolvedValue(false);
    mockGetPublicProfile.mockResolvedValue(deletedProfile());
  };

  it.each([
    ["id", "Akun dihapus · Lombakita"],
    ["en", "Deleted account · Lombakita"],
  ] as const)("is named in the tab in %s", async (language, title) => {
    serveDeletedProfile(language);

    const metadata = await generateMetadata({
      params: Promise.resolve({ username: "john_abc1" }),
    });

    expect(metadata.title).toBe(title);
  });

  it.each([
    ["id", "Akun dihapus"],
    ["en", "Deleted account"],
  ] as const)("is named on the page in %s", async (language, shownName) => {
    serveDeletedProfile(language);

    const html = await renderPublicProfile();

    expect(html).toContain(`>${shownName}</h1>`);
  });
});
