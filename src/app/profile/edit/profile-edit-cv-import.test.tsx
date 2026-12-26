// @vitest-environment jsdom

// The CV import of the whole profile edit page: the real resume section, CV panel and collection
// editors, with only the router, the network and the storage upload replaced.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { OwnerProfileResponse } from "@/server/user-profile/profile-core";
import {
  emptyProfileCollections,
  type ProfileCollections,
} from "@/server/user-profile/profile-collections-core";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";

const { refresh, push } = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

import { ProfileEditShell } from "./profile-edit-shell";

const USER_ID = "user-1";
const IMPORT_ADDRESS = "/api/v1/users/me/profile/resume-import";
const FORM_STILL_OPEN =
  "Simpan atau tutup isian yang sedang terbuka dulu, supaya isinya tidak hilang.";

const experienceNamed = (title: string): ProfileCollections["experiences"][number] => ({
  id: title,
  title,
  organizationName: null,
  location: null,
  startDate: null,
  endDate: null,
  isCurrent: false,
  description: null,
});

const profileWith = (experienceTitle: string) =>
  ({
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
    collections: {
      ...emptyProfileCollections(),
      experiences: [experienceNamed(experienceTitle)],
    },
  }) as unknown as OwnerProfileResponse;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const fetchMock = vi.fn();
let answerImport: (response: Response) => void = () => {};

const pageOf = (profile: OwnerProfileResponse) => (
  <UIPrimitivesProvider>
    <ProfileEditShell profile={profile} expectedUserId={USER_ID} personalData={null} />
  </UIPrimitivesProvider>
);

// Uploads a first resume and waits for the panel that shows what was read from it.
const openCvPanel = async () => {
  const page = render(pageOf(profileWith("Magang Lama")));
  const resumeInput = page.container.querySelector<HTMLInputElement>('input[accept*="pdf"]')!;
  const file = new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" });
  fireEvent.change(resumeInput, { target: { files: [file] } });
  await screen.findByRole("heading", { name: "CV" });
  return page;
};

const pressImport = async () => {
  const panel = screen.getByRole("region", { name: "CV" });
  await act(async () => {
    fireEvent.click(within(panel).getByRole("button", { name: "Simpan" }));
  });
};

const importRequestCount = (): number =>
  fetchMock.mock.calls.filter(([address]) => address === IMPORT_ADDRESS).length;

const buttonNamed = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

const skillField = () => screen.getByRole("textbox", { name: "Nama keahlian" }) as HTMLInputElement;

const ADD_BUTTONS = [
  "Tambah pengalaman",
  "Tambah pendidikan",
  "Tambah sertifikasi",
  "Tambah tautan",
];

const restOfTheForms = () => ({
  addButtons: ADD_BUTTONS.map((name) => buttonNamed(name).disabled),
  editButton: buttonNamed("Ubah pengalaman Magang Lama").disabled,
  skillField: skillField().disabled,
});

const RESTING = { addButtons: [true, true, true, true], editButton: true, skillField: true };
const FREE = { addButtons: [false, false, false, false], editButton: false, skillField: false };

beforeEach(() => {
  fetchMock.mockImplementation(async (address: string) => {
    if (address === IMPORT_ADDRESS) {
      return new Promise<Response>((resolve) => (answerImport = resolve));
    }
    if (address.endsWith("/uploads/resume/upload-url")) {
      return jsonResponse(200, { uploadUrl: "https://storage.test/put", fileKey: "cv-1" });
    }
    if (address.endsWith("/uploads/resume/reading")) {
      return jsonResponse(200, { proposal: { skills: [{ name: "Go" }] } });
    }
    return jsonResponse(200, {});
  });
  vi.stubGlobal("fetch", fetchMock);
  answerStorageUploadsWithFetch();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("a press on the import while the page holds input", () => {
  it.each(ADD_BUTTONS)("sends nothing while the form of %s is open", async (addButton) => {
    await openCvPanel();
    fireEvent.click(buttonNamed(addButton));

    await pressImport();

    expect(importRequestCount()).toBe(0);
    expect(screen.getByText(FORM_STILL_OPEN)).toBeTruthy();
  });

  it("sends nothing while a saved entry is being edited", async () => {
    await openCvPanel();
    fireEvent.click(buttonNamed("Ubah pengalaman Magang Lama"));

    await pressImport();

    expect(importRequestCount()).toBe(0);
    expect(screen.getByText(FORM_STILL_OPEN)).toBeTruthy();
  });

  it("sends nothing while the field of Keahlian holds text", async () => {
    await openCvPanel();
    fireEvent.change(skillField(), { target: { value: "Python" } });

    await pressImport();

    expect(importRequestCount()).toBe(0);
    expect(screen.getByText(FORM_STILL_OPEN)).toBeTruthy();
  });

  it("sends the import when no form is open and the field is empty", async () => {
    await openCvPanel();

    await pressImport();

    expect(importRequestCount()).toBe(1);
    expect(screen.queryByText(FORM_STILL_OPEN)).toBeNull();
  });
});

describe("the forms of the page during an import", () => {
  it("rest from the press until the new lists stand on the page", async () => {
    const page = await openCvPanel();
    expect(restOfTheForms()).toEqual(FREE);

    await pressImport();
    expect(restOfTheForms()).toEqual(RESTING);

    await act(async () => answerImport(jsonResponse(200, {})));
    expect(restOfTheForms()).toEqual(RESTING);

    page.rerender(pageOf(profileWith("Magang Baru")));

    expect(buttonNamed("Ubah pengalaman Magang Baru").disabled).toBe(false);
    expect(ADD_BUTTONS.map((name) => buttonNamed(name).disabled)).toEqual(FREE.addButtons);
    expect(skillField().disabled).toBe(false);
  });

  it("are free again after a failed import", async () => {
    await openCvPanel();
    await pressImport();

    await act(async () => answerImport(jsonResponse(500, {})));

    expect(restOfTheForms()).toEqual(FREE);
  });
});
