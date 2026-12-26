// @vitest-environment jsdom

// The CV import of the whole profile edit page: the real resume section, CV panel and collection
// editors, with only the router, the network and the storage upload replaced.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { OwnerProfileResponse } from "@/server/user-profile/profile-core";
import {
  emptyProfileCollections,
  type OwnerResume,
  type ProfileCollections,
} from "@/server/user-profile/profile-collections-core";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";

const { refresh, push } = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

import type { PersonalDataValues } from "./personal-data-card";
import { ProfileEditShell } from "./profile-edit-shell";

const USER_ID = "user-1";
const IMPORT_ADDRESS = "/api/v1/users/me/profile/resume-import";
const PROFILE_ADDRESS = "/api/v1/users/me/profile";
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

const STORED_RESUME: OwnerResume = {
  fileName: "cv.pdf",
  sizeBytes: 2048,
  mimeType: "application/pdf",
  isPublic: false,
  downloadUrl: null,
};

const PERSONAL_DATA: PersonalDataValues = {
  fullName: "Dimas Pratama",
  phoneNumber: "081234567890",
  occupation: "college_student",
  dateOfBirth: "2000-01-31",
};

const LISTS_BESIDE_EXPERIENCES: Partial<ProfileCollections> = {
  educations: [
    {
      id: "education-1",
      school: "Universitas Uji",
      degree: null,
      fieldOfStudy: null,
      startYear: null,
      endYear: null,
      description: null,
    },
  ],
  certifications: [
    {
      id: "certification-1",
      name: "Sertifikat Uji",
      issuer: null,
      issueDate: null,
      expiryDate: null,
      credentialId: null,
      credentialUrl: null,
      fileName: null,
      fileUrl: null,
    },
  ],
  socialLinks: [{ id: "link-1", platform: "github", url: "https://github.com/dimas" }],
};

const profileWith = (experienceTitle: string, resume: OwnerResume | null = null) =>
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
    resume,
    collections: {
      ...emptyProfileCollections(),
      ...LISTS_BESIDE_EXPERIENCES,
      experiences: [experienceNamed(experienceTitle)],
    },
  }) as unknown as OwnerProfileResponse;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const fetchMock = vi.fn();
let answerImport: (response: Response) => void = () => {};

const pageOf = (profile: OwnerProfileResponse, personalData: PersonalDataValues | null = null) => (
  <UIPrimitivesProvider>
    <ProfileEditShell profile={profile} expectedUserId={USER_ID} personalData={personalData} />
  </UIPrimitivesProvider>
);

// Uploads a first resume and waits for the panel that shows what was read from it.
const openCvPanel = async (personalData: PersonalDataValues | null = null) => {
  const page = render(pageOf(profileWith("Magang Lama"), personalData));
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

const editButtonNames = (experienceTitle: string): string[] => [
  `Ubah pengalaman ${experienceTitle}`,
  "Ubah pendidikan Universitas Uji",
  "Ubah sertifikasi Sertifikat Uji",
  "Ubah tautan GitHub",
];

const barSaveButton = (): HTMLButtonElement => {
  const barEnd = document.querySelector<HTMLElement>(".form-action-bar-end")!;
  return within(barEnd).getByRole("button", { name: "Simpan" }) as HTMLButtonElement;
};

const removeResumeButton = () =>
  screen.queryByRole("button", { name: "Hapus resume" }) as HTMLButtonElement | null;

// Which controls of the page are disabled. The button that removes a resume reads null while the
// page shows none.
const disabledControls = (experienceTitle = "Magang Lama") => ({
  addButtons: ADD_BUTTONS.map((name) => buttonNamed(name).disabled),
  editButtons: editButtonNames(experienceTitle).map((name) => buttonNamed(name).disabled),
  skillAddButton: buttonNamed("Tambah keahlian").disabled,
  skillField: skillField().disabled,
  resumeButton: buttonNamed("Resume").disabled,
  removeResumeButton: removeResumeButton()?.disabled ?? null,
  barSaveButton: barSaveButton().disabled,
});

const everyControl = (isDisabled: boolean, resume: OwnerResume | null) => ({
  addButtons: [isDisabled, isDisabled, isDisabled, isDisabled],
  editButtons: [isDisabled, isDisabled, isDisabled, isDisabled],
  skillAddButton: isDisabled,
  skillField: isDisabled,
  resumeButton: isDisabled,
  removeResumeButton: resume ? isDisabled : null,
  barSaveButton: isDisabled,
});

const profileSaveCount = (): number =>
  fetchMock.mock.calls.filter(
    ([address, init]) => address === PROFILE_ADDRESS && init?.method === "PATCH",
  ).length;

const submitProfileForm = () => {
  fireEvent.submit(document.querySelector("form.profile-edit-form")!);
};

const pressEnterInPersonalData = () => {
  fireEvent.keyDown(document.getElementById("candidate-full-name")!, { key: "Enter" });
};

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

describe.each([
  ["the stored resume stands on it", STORED_RESUME],
  ["it shows no stored resume yet", null],
])("the controls of the page during an import while %s", (_case, resume) => {
  // The page reads itself again after the upload, which is when the stored resume appears.
  const openCvPanelOfThisCase = async () => {
    const page = await openCvPanel();
    page.rerender(pageOf(profileWith("Magang Lama", resume)));
    return page;
  };

  it("rest from the press until the new lists stand on the page", async () => {
    const page = await openCvPanelOfThisCase();
    expect(disabledControls()).toEqual(everyControl(false, resume));

    await pressImport();
    expect(disabledControls()).toEqual(everyControl(true, resume));

    await act(async () => answerImport(jsonResponse(200, {})));
    expect(disabledControls()).toEqual(everyControl(true, resume));

    page.rerender(pageOf(profileWith("Magang Baru", resume)));

    expect(disabledControls("Magang Baru")).toEqual(everyControl(false, resume));
  });

  it("are free again after a failed import", async () => {
    await openCvPanelOfThisCase();
    await pressImport();
    expect(disabledControls()).toEqual(everyControl(true, resume));

    await act(async () => answerImport(jsonResponse(500, {})));

    expect(disabledControls()).toEqual(everyControl(false, resume));
  });
});

describe.each([
  ["the submit of the profile form", submitProfileForm],
  ["Enter in a field of the personal data card", pressEnterInPersonalData],
])("a save asked by %s during an import", (_case, askToSave) => {
  it("is sent only once the new lists stand on the page", async () => {
    const page = await openCvPanel(PERSONAL_DATA);
    await pressImport();

    await act(async () => askToSave());
    expect(profileSaveCount()).toBe(0);

    await act(async () => answerImport(jsonResponse(200, {})));
    await act(async () => askToSave());
    expect(profileSaveCount()).toBe(0);

    page.rerender(pageOf(profileWith("Magang Baru"), PERSONAL_DATA));
    await act(async () => askToSave());
    expect(profileSaveCount()).toBe(1);
  });

  it("is sent after a failed import", async () => {
    await openCvPanel(PERSONAL_DATA);
    await pressImport();
    await act(async () => answerImport(jsonResponse(500, {})));

    await act(async () => askToSave());

    expect(profileSaveCount()).toBe(1);
  });
});
