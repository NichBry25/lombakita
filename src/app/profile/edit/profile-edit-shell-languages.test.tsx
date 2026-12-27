// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { OwnerProfileResponse } from "@/server/user-profile/profile-core";

const { refresh, push } = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));
vi.mock("./profile-collections-editor", () => ({ ProfileCollectionsEditor: () => null }));
vi.mock("./profile-media-controls", () => ({
  AvatarUpload: () => null,
  BannerUpload: () => null,
  ResumeSection: () => null,
}));

import { ProfileEditShell } from "./profile-edit-shell";

const PROFILE_ADDRESS = "/api/v1/users/me/profile";
const CARD_ADDRESS = "/api/v1/candidate/me/profile";

const PROFILE = {
  username: "dimas",
  displayName: { status: "populated", value: "Dimas" },
  bio: { status: "empty", value: null },
  location: { status: "empty", value: null },
  avatarUrl: { status: "empty", value: null },
  bannerUrl: { status: "empty", value: null },
  resume: null,
  collections: {},
} as unknown as OwnerProfileResponse;

const PERSONAL_DATA = {
  fullName: "Dimas Pratama",
  phoneNumber: "081234567890",
  occupation: "college_student",
  dateOfBirth: "2004-05-17",
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const fetchMock = vi.fn();
let profileAnswer: () => Response;
let cardAnswer: () => Response;

const breakConnection = (): Response => {
  throw new Error("offline");
};

const shellIn = (language: AppLanguage) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <ProfileEditShell profile={PROFILE} expectedUserId="user-1" personalData={PERSONAL_DATA} />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const typeInto = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const valueOf = (label: RegExp): string => (screen.getByLabelText(label) as HTMLInputElement).value;

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  profileAnswer = () => jsonResponse(200, {});
  cardAnswer = () => jsonResponse(200, { profile: {} });
  fetchMock.mockImplementation(async (address: string) => {
    if (address === PROFILE_ADDRESS) return profileAnswer();
    if (address === CARD_ADDRESS) return cardAnswer();
    throw new Error(`unexpected fetch to ${address}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("the profile fields and the private details in English", () => {
  it("has every heading, label and button", () => {
    render(shellIn("en"));

    for (const heading of ["Private details", "Public profile address", "Public identity"]) {
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    }
    for (const label of [
      /^Username/,
      /^Display name/,
      /^Location/,
      /^Bio/,
      /^Full name/,
      /^Phone number/,
      /^Date of birth/,
    ]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getByText("Profile photo")).toBeTruthy();
    expect(screen.getByText("Profile cover")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Current status/ })).toBeTruthy();
    expect(screen.getByText("University student")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to Dimas" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("offers the five occupations in English", () => {
    render(shellIn("en"));

    fireEvent.click(screen.getByRole("combobox", { name: /Current status/ }));

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "School student (high school or equivalent)",
      "University student",
      "New graduate",
      "Professional / employed",
      "Other",
    ]);
  });

  it("has both picture hints and the hint of the private details", () => {
    render(shellIn("en"));

    const hintNamed = (name: string): string | null | undefined =>
      screen.getByRole("button", { name }).nextElementSibling?.textContent;

    expect(hintNamed("About the profile photo")).toBe("JPG, PNG or WebP · max. 5 MB");
    expect(hintNamed("About the profile cover")).toBe(
      "JPG, PNG or WebP · max. 8 MB · cropped to 1584×396",
    );
    expect(hintNamed("About the private details")).toBe(
      "These details are never shown on your public profile.",
    );
  });

  it("says that a change is not saved, then that the profile and the card are saved", async () => {
    render(shellIn("en"));
    typeInto(/^Phone number/, "089999999999");
    expect(screen.getByText("Not saved yet")).toBeTruthy();

    press("Save");

    expect(await screen.findByText("Private details saved.")).toBeTruthy();
    expect(screen.getByText("Profile saved.")).toBeTruthy();
  });

  it("names a broken connection at the profile save", async () => {
    profileAnswer = breakConnection;
    render(shellIn("en"));

    press("Save");

    expect(await screen.findByText("Could not reach the server. Try again.")).toBeTruthy();
  });

  it("names a broken connection at the card save", async () => {
    cardAnswer = breakConnection;
    render(shellIn("en"));
    typeInto(/^Phone number/, "089999999999");

    press("Save");

    expect(
      await screen.findByText("Could not save the details because of a connection problem."),
    ).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const saveNames: Record<AppLanguage, string> = { id: "Simpan", en: "Save" };

  it.each([
    [
      "profile_invalid_value",
      "username",
      "Username tidak valid. Gunakan 3 sampai 30 huruf kecil, angka, atau garis bawah.",
      "This username is not valid. Use 3 to 30 lowercase letters, numbers or underscores.",
    ],
    [
      "profile_invalid_value",
      "displayName",
      "Nama tampil maksimal 120 karakter.",
      "A display name has 120 characters at most.",
    ],
    [
      "profile_invalid_value",
      "location",
      "Lokasi maksimal 120 karakter.",
      "A location has 120 characters at most.",
    ],
    [
      "profile_invalid_value",
      "bio",
      "Bio maksimal 300 karakter.",
      "A bio has 300 characters at most.",
    ],
    [
      "profile_username_reserved",
      undefined,
      "Username ini tidak tersedia.",
      "This username is not available.",
    ],
    [
      "profile_username_taken",
      undefined,
      "Username sudah dipakai akun lain.",
      "This username is already used by another account.",
    ],
    [
      "profile_username_conflicts_with_institution",
      undefined,
      "Username ini sudah dipakai oleh institusi. Pilih username lain.",
      "This username is already used by an institution. Choose another one.",
    ],
    [
      "a_code_with_no_sentence",
      undefined,
      "Gagal menyimpan profil. Coba lagi.",
      "Could not save the profile. Try again.",
    ],
  ])("says the sentence of %s %s of the profile save", async (code, field, indonesian, english) => {
    const details = field ? { fields: [field] } : undefined;
    profileAnswer = () => jsonResponse(400, { error: { code, details } });

    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      render(shellIn(language));
      press(saveNames[language]);
      expect(await screen.findByText(sentence)).toBeTruthy();
      cleanup();
    }
  });

  it.each([
    [
      "candidate_profile_invalid_value",
      "Gagal menyimpan data. Periksa kembali isian Anda.",
      "Could not save the details. Check your entries.",
    ],
    [
      "session_user_mismatch",
      "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
      "The session has changed to another account. Reload the page and try again.",
    ],
  ])("says the sentence of %s of the card save", async (code, indonesian, english) => {
    cardAnswer = () => jsonResponse(400, { error: { code } });

    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      render(shellIn(language));
      typeInto(language === "id" ? /^Nomor telepon/ : /^Phone number/, "089999999999");
      press(saveNames[language]);
      expect(await screen.findByText(sentence)).toBeTruthy();
      cleanup();
    }
  });
});

describe("a typed draft when the language of the page changes", () => {
  it("stays in its field under the label of the new language", () => {
    const { rerender } = render(shellIn("id"));
    typeInto(/^Nama tampil/, "Dimas P.");
    typeInto(/^Nomor telepon/, "089999999999");

    rerender(shellIn("en"));

    expect(valueOf(/^Display name/)).toBe("Dimas P.");
    expect(valueOf(/^Phone number/)).toBe("089999999999");
    expect(screen.queryByLabelText(/^Nama tampil/)).toBeNull();
    expect(screen.getByText("Not saved yet")).toBeTruthy();
  });
});

describe("a refusal that any route can send, on the profile page", () => {
  it("is said in English", async () => {
    profileAnswer = () => jsonResponse(401, { error: { code: "unauthenticated" } });
    render(shellIn("en"));

    press("Save");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
