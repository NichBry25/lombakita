// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { OwnerProfileResponse } from "@/server/user-profile/profile-core";

const { refresh, push } = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));
vi.mock("./profile-collections-editor", () => ({ ProfileCollectionsEditor: () => null }));
vi.mock("./profile-media-controls", () => ({
  AVATAR_HINT: "Foto profil",
  BANNER_HINT: "Sampul profil",
  AvatarUpload: () => null,
  BannerUpload: () => null,
  ResumeSection: () => null,
}));

import { ProfileEditShell } from "./profile-edit-shell";

const USER_ID = "user-1";
const PROFILE_ADDRESS = "/api/v1/users/me/profile";
const CARD_ADDRESS = "/api/v1/candidate/me/profile";
const CARD_REFUSED_TOAST = "Gagal menyimpan data. Periksa kembali isian Anda.";

const PROFILE = {
  username: "dimas",
  email: "dimas@example.test",
  role: "candidate",
  candidateVerified: true,
  recruiterVerified: false,
  trustedRecruiter: false,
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

const renderShell = () =>
  render(
    <UIPrimitivesProvider>
      <ProfileEditShell profile={PROFILE} expectedUserId={USER_ID} personalData={PERSONAL_DATA} />
    </UIPrimitivesProvider>,
  );

const typeInto = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const valueOf = (label: RegExp): string => (screen.getByLabelText(label) as HTMLInputElement).value;

const pressSimpan = () => fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

const requestAddresses = (): string[] => fetchMock.mock.calls.map(([address]) => String(address));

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

describe("the one Simpan of the profile edit page", () => {
  it("one Simpan saves both sections, the profile first", async () => {
    renderShell();
    typeInto(/^Nama tampil/, "Dimas P.");
    typeInto(/Nomor telepon/, " 089999999999 ");

    pressSimpan();

    expect(await screen.findByText("Data pribadi berhasil disimpan.")).toBeTruthy();
    expect(screen.getByText("Profil berhasil disimpan.")).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS, CARD_ADDRESS]);
    for (const [, request] of fetchMock.mock.calls) {
      expect(request.method).toBe("PATCH");
      expect(new Headers(request.headers).get("x-expected-user-id")).toBe(USER_ID);
    }
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({
      ...PERSONAL_DATA,
      phoneNumber: "089999999999",
    });
    await waitFor(() => expect(screen.queryByText("Belum disimpan")).toBeNull());
  });

  it("a card left unchanged sends no card request", async () => {
    renderShell();
    typeInto(/^Nama tampil/, "Dimas P.");

    pressSimpan();

    expect(await screen.findByText("Profil berhasil disimpan.")).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS]);
  });

  it("a card change alone still sends the profile fields", async () => {
    renderShell();
    typeInto(/Nomor telepon/, "089999999999");

    pressSimpan();

    expect(await screen.findByText("Data pribadi berhasil disimpan.")).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS, CARD_ADDRESS]);
  });

  it("a refused profile save sends no card request and keeps the note", async () => {
    profileAnswer = () => jsonResponse(400, { error: { code: "profile_username_taken" } });
    renderShell();
    typeInto(/^Nama tampil/, "Dimas P.");
    typeInto(/Nomor telepon/, "089999999999");

    pressSimpan();

    expect(await screen.findByText("Username sudah dipakai akun lain.")).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS]);
    expect(screen.getByText("Belum disimpan")).toBeTruthy();
    expect(valueOf(/Nomor telepon/)).toBe("089999999999");
  });

  it("a refused card save keeps the note and leaves the profile save standing", async () => {
    cardAnswer = () => jsonResponse(400, { error: { code: "candidate_profile_invalid_value" } });
    renderShell();
    typeInto(/^Nama tampil/, "Dimas P.");
    typeInto(/Nomor telepon/, "089999999999");

    pressSimpan();

    expect(await screen.findByText(CARD_REFUSED_TOAST)).toBeTruthy();
    expect(screen.getByText("Profil berhasil disimpan.")).toBeTruthy();
    expect(screen.getByText("Belum disimpan")).toBeTruthy();
    expect(valueOf(/Nomor telepon/)).toBe("089999999999");
  });

  it("the card has no Simpan of its own", () => {
    const { container } = renderShell();
    typeInto(/Nomor telepon/, "089999999999");

    const simpanButtons = screen.getAllByRole("button", { name: "Simpan" });
    const card = container.querySelector("#data-pribadi")!;

    expect(simpanButtons).toHaveLength(1);
    expect(card.contains(simpanButtons[0]!)).toBe(false);
    expect(screen.getAllByText("Belum disimpan")).toHaveLength(1);
  });

  it("a card field typed back to its saved value clears the note", () => {
    renderShell();

    typeInto(/Nomor telepon/, "089999999999");
    expect(screen.getByText("Belum disimpan")).toBeTruthy();

    typeInto(/Nomor telepon/, PERSONAL_DATA.phoneNumber);
    expect(screen.queryByText("Belum disimpan")).toBeNull();
  });

  it("a refused profile save keeps the card's unsaved note", async () => {
    profileAnswer = () => jsonResponse(400, { error: { code: "profile_username_taken" } });
    renderShell();
    typeInto(/Nomor telepon/, "089999999999");

    pressSimpan();

    expect(await screen.findByText("Username sudah dipakai akun lain.")).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS]);
    expect(screen.getByText("Belum disimpan")).toBeTruthy();
    expect(valueOf(/Nomor telepon/)).toBe("089999999999");
  });

  it("a refused card save refreshes once, for the profile save only", async () => {
    cardAnswer = () => jsonResponse(400, { error: { code: "candidate_profile_invalid_value" } });
    renderShell();
    typeInto(/Nomor telepon/, "089999999999");

    pressSimpan();

    expect(await screen.findByText(CARD_REFUSED_TOAST)).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS, CARD_ADDRESS]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a saved page refreshes after each section", async () => {
    renderShell();
    typeInto(/Nomor telepon/, "089999999999");

    pressSimpan();

    expect(await screen.findByText("Data pribadi berhasil disimpan.")).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS, CARD_ADDRESS]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("an Enter that ends a composition does not save", async () => {
    renderShell();
    typeInto(/Nama lengkap/, "Dimas Pratama Putra");

    fireEvent.keyDown(screen.getByLabelText(/Nama lengkap/), { key: "Enter", isComposing: true });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Enter in a card field runs the bar's save", async () => {
    renderShell();
    typeInto(/Nomor telepon/, "089999999999");

    fireEvent.keyDown(screen.getByLabelText(/Nama lengkap/), { key: "Enter" });

    expect(await screen.findByText("Data pribadi berhasil disimpan.")).toBeTruthy();
    expect(requestAddresses()).toEqual([PROFILE_ADDRESS, CARD_ADDRESS]);
    expect(push).not.toHaveBeenCalled();
  });
});
