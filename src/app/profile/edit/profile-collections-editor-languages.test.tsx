// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  emptyProfileCollections,
  type ProfileCollections,
} from "@/server/user-profile/profile-collections-core";
import { stubStorageUploads } from "@/test/fake-storage-upload";
import { ProfileCollectionsEditor } from "./profile-collections-editor";

const EXPERIENCE = {
  id: "exp-1",
  title: "Analyst intern",
  organizationName: "Lombakita",
  location: null,
  startDate: null,
  endDate: null,
  isCurrent: false,
  description: null,
};

const EDUCATION = {
  id: "edu-1",
  school: "Universitas Indonesia",
  degree: null,
  fieldOfStudy: null,
  description: null,
  startYear: null,
  endYear: null,
};

const CERTIFICATION = {
  id: "cert-1",
  name: "Data certificate",
  issuer: null,
  issueDate: null,
  expiryDate: null,
  credentialId: null,
  credentialUrl: null,
  fileName: "old.pdf",
  fileUrl: "https://files.test/old.pdf",
};

const SOCIAL_LINK = { id: "link-1", platform: "github" as const, url: "https://github.test/dimas" };

const FILLED: ProfileCollections = {
  experiences: [EXPERIENCE],
  educations: [EDUCATION],
  certifications: [CERTIFICATION],
  skills: [
    { id: "skill-1", name: "SQL", position: 1, links: [] },
    {
      id: "skill-2",
      name: "Python",
      position: 2,
      links: [{ kind: "experience", id: "exp-1", title: "Analyst intern" }],
    },
  ],
  socialLinks: [SOCIAL_LINK],
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const answerWith = (answer: () => Response) => {
  const fetchMock = vi.fn(async () => answer());
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const renderEditor = (
  initial: ProfileCollections = FILLED,
  language: AppLanguage = "en",
): HTMLElement =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <ProfileCollectionsEditor
          expectedUserId="user-1"
          initial={initial}
          handleRef={null}
          isCvImportPending={false}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  ).container;

const sectionHeaded = (name: string) =>
  within(screen.getByRole("heading", { name, level: 2 }).closest("section")!);

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

const typeInto = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each([
  {
    heading: "Experience",
    addName: "Add experience",
    newHeading: "Experience 2",
    entryName: "Experience 1",
    labels: [
      /^Position/,
      /^Organization/,
      /^Location/,
      /^Start/,
      /^End/,
      /^Still ongoing/,
      /^Description/,
    ],
    added: { ...EXPERIENCE, id: "exp-2", title: "Barista" },
    addedToast: "Experience added.",
    updatedToast: "Experience updated.",
    editName: "Edit experience Analyst intern",
    deleteName: "Delete experience Analyst intern",
    question: "Delete this experience?",
    deleteButton: "Delete experience",
    body: "“Analyst intern” will be deleted from your profile.",
  },
  {
    heading: "Education",
    addName: "Add education",
    newHeading: "Education 2",
    entryName: "Education 1",
    labels: [/^Institution/, /^Degree/, /^Field of study/, /^Start year/, /^Graduation year/],
    added: { ...EDUCATION, id: "edu-2", school: "ITB" },
    addedToast: "Education added.",
    updatedToast: "Education updated.",
    editName: "Edit education entry Universitas Indonesia",
    deleteName: "Delete education entry Universitas Indonesia",
    question: "Delete this education entry?",
    deleteButton: "Delete education entry",
    body: "“Universitas Indonesia” will be deleted from your profile.",
  },
  {
    heading: "Certifications & licenses",
    addName: "Add certification",
    newHeading: "Certification 2",
    entryName: "Certification 1",
    labels: [
      /^Certificate name/,
      /^Issuer/,
      /^Issue date/,
      /^Valid until/,
      /^Credential ID/,
      /^Credential URL/,
    ],
    added: { ...CERTIFICATION, id: "cert-2", name: "AWS", fileName: null, fileUrl: null },
    addedToast: "Certification added.",
    updatedToast: "Certification updated.",
    editName: "Edit certification Data certificate",
    deleteName: "Delete certification Data certificate",
    question: "Delete this certification?",
    deleteButton: "Delete certification",
    body: "“Data certificate” will be deleted from your profile.",
  },
  {
    heading: "Social links",
    addName: "Add link",
    newHeading: "Link 2",
    entryName: "Link 1",
    labels: [/^Platform/, /^URL/],
    added: { id: "link-2", platform: "website", url: "https://dimas.test" },
    addedToast: "Link added.",
    updatedToast: "Link updated.",
    editName: "Edit link GitHub",
    deleteName: "Delete link GitHub",
    question: "Delete this link?",
    deleteButton: "Delete link",
    body: "“GitHub” will be deleted from your profile.",
  },
])("the section $heading in English", (section) => {
  it("names its entries, its buttons and the labels of its open form", () => {
    renderEditor();
    const scope = sectionHeaded(section.heading);

    expect(scope.getByText(section.entryName)).toBeTruthy();
    expect(scope.getByRole("button", { name: section.editName })).toBeTruthy();
    expect(scope.getByRole("button", { name: section.deleteName })).toBeTruthy();

    fireEvent.click(scope.getByRole("button", { name: section.addName }));

    expect(scope.getByText(section.newHeading)).toBeTruthy();
    for (const label of section.labels) {
      expect(scope.getAllByLabelText(label).length).toBeGreaterThan(0);
    }
    expect(scope.getByRole("button", { name: "Save" })).toBeTruthy();
    expect(scope.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("says that an entry is added", async () => {
    answerWith(() => jsonResponse({ entry: section.added }));
    renderEditor();

    press(section.addName);
    press("Save");

    expect(await screen.findByText(section.addedToast)).toBeTruthy();
  });

  it("says that an entry is changed", async () => {
    answerWith(() => jsonResponse({ entry: section.added }));
    renderEditor();

    press(section.editName);
    press("Save");

    expect(await screen.findByText(section.updatedToast)).toBeTruthy();
  });

  it("asks its own question before it deletes an entry", async () => {
    answerWith(() => jsonResponse({}));
    renderEditor();

    press(section.deleteName);
    const confirm = screen.getByRole("alertdialog");

    expect(within(confirm).getByText(section.question)).toBeTruthy();
    expect(confirm.textContent).toContain(section.body);
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: section.deleteButton }));
    });
    expect(await screen.findByText("Entry deleted.")).toBeTruthy();
  });
});

describe("the skills in English", () => {
  it("names the field, the handle, the link and the buttons of a skill", () => {
    renderEditor();
    const skills = sectionHeaded("Skills");

    expect(skills.getByPlaceholderText("Add a skill")).toBeTruthy();
    expect(skills.getByRole("textbox", { name: "Skill name" })).toBeTruthy();
    expect(skills.getByRole("button", { name: "Add a skill" })).toBeTruthy();
    expect(
      skills.getByRole("button", { name: "Move SQL, position 1. Press the up or down arrow." }),
    ).toBeTruthy();
    expect(skills.getByRole("button", { name: "Delete skill SQL" })).toBeTruthy();
    expect(skills.getByRole("list", { name: "Related to Python" })).toBeTruthy();
    expect(skills.getByRole("button", { name: "Unlink Analyst intern from Python" })).toBeTruthy();

    const linkSelect = skills.getByRole("combobox", { name: /Link SQL/ });
    expect(linkSelect.textContent).toContain("Link to an experience or a certification");
    fireEvent.click(linkSelect);
    expect(screen.getByRole("option", { name: "Experience: Analyst intern" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Certification: Data certificate" })).toBeTruthy();
  });

  it("says that a skill is added", async () => {
    answerWith(() => jsonResponse({ entry: { id: "skill-3", name: "Figma", position: 3 } }));
    renderEditor();

    typeInto(/^Skill name/, "Figma");
    press("Add a skill");

    expect(await screen.findByText("Skill added.")).toBeTruthy();
  });

  it("says that a skill is deleted", async () => {
    answerWith(() => jsonResponse({}));
    renderEditor();

    press("Delete skill SQL");

    expect(await screen.findByText("Entry deleted.")).toBeTruthy();
  });
});

describe("the file of a certificate in English", () => {
  const chooseFile = async (answer: (address: string) => Response) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (address: string) => answer(address)),
    );
    const uploads = stubStorageUploads();
    const container = renderEditor();
    const input = container.querySelector('.pf-cert-file input[type="file"]')!;
    const file = new File(["%PDF-1.4"], "new.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    return uploads;
  };

  const grantedOrRecorded = (address: string): Response =>
    address.endsWith("/upload-url")
      ? jsonResponse({ uploadUrl: "https://storage.example.test/put", fileKey: "c-1" })
      : jsonResponse({});

  it("names the file and its four actions", () => {
    renderEditor();

    expect(screen.getByText("File: old.pdf", { exact: false })).toBeTruthy();
    expect(screen.getByRole("link", { name: "View" })).toBeTruthy();
    const replace = screen.getByRole("button", { name: "Choose file to replace the current one" });
    expect(replace.textContent).toBe("Choose file");
    expect(screen.getByRole("button", { name: "Delete file" })).toBeTruthy();
  });

  it("says that there is no file yet", () => {
    renderEditor({
      ...emptyProfileCollections(),
      certifications: [{ ...CERTIFICATION, fileName: null, fileUrl: null }],
    });

    expect(screen.getByText("No file yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
  });

  it("says that a file is uploaded", async () => {
    const uploads = await chooseFile(grantedOrRecorded);
    await waitFor(() => expect(uploads).toHaveLength(1));

    act(() => uploads[0]!.answer(200));

    expect(await screen.findByText("Certificate file uploaded.")).toBeTruthy();
  });

  it("names a refused upload in English", async () => {
    await chooseFile(() => jsonResponse({ error: { code: "rate_limited" } }, 429));

    expect(
      await screen.findByText("Too many upload requests. Try again in a few minutes."),
    ).toBeTruthy();
  });

  it("says that a file is deleted", async () => {
    answerWith(() => jsonResponse({}));
    renderEditor();

    press("Delete file");

    expect(await screen.findByText("Certificate file deleted.")).toBeTruthy();
  });

  it("names a refused delete of the file in English", async () => {
    answerWith(() => jsonResponse({ error: { code: "profile_file_not_found" } }, 404));
    renderEditor();

    press("Delete file");

    expect(
      await screen.findByText("This certificate no longer exists. Reload the page."),
    ).toBeTruthy();
  });

  it("names a failed delete that has no code", async () => {
    answerWith(() => jsonResponse({}, 500));
    renderEditor();

    press("Delete file");

    expect(await screen.findByText("Could not delete the file. Try again.")).toBeTruthy();
  });
});

describe("every refusal of a list in both languages", () => {
  type Words = Record<
    AppLanguage,
    {
      skillName: RegExp;
      addSkill: string;
      handle: RegExp;
      edit: string;
      save: string;
      drop: string;
    }
  >;

  const NAMES: Words = {
    id: {
      skillName: /^Nama keahlian/,
      addSkill: "Tambah keahlian",
      handle: /^Pindahkan SQL/,
      edit: "Ubah pengalaman Analyst intern",
      save: "Simpan",
      drop: "Hapus keahlian SQL",
    },
    en: {
      skillName: /^Skill name/,
      addSkill: "Add a skill",
      handle: /^Move SQL/,
      edit: "Edit experience Analyst intern",
      save: "Save",
      drop: "Delete skill SQL",
    },
  };

  // Each sends one request of its method through the control a person uses.
  const SEND: Record<"POST" | "PUT" | "PATCH" | "DELETE", (language: AppLanguage) => void> = {
    POST: (language) => {
      typeInto(NAMES[language].skillName, "Figma");
      press(NAMES[language].addSkill);
    },
    PUT: (language) => {
      const handle = screen.getByRole("button", { name: NAMES[language].handle });
      fireEvent.keyDown(handle, { key: "ArrowDown" });
    },
    PATCH: (language) => {
      press(NAMES[language].edit);
      press(NAMES[language].save);
    },
    DELETE: (language) => press(NAMES[language].drop),
  };

  const expectSentences = async (
    method: keyof typeof SEND,
    sentences: Record<AppLanguage, string>,
  ) => {
    for (const language of ["id", "en"] as const) {
      renderEditor(FILLED, language);
      SEND[method](language);
      expect(await screen.findByText(sentences[language])).toBeTruthy();
      cleanup();
    }
  };

  it.each([
    [
      "profile_collection_invalid_value",
      undefined,
      "Gagal menyimpan data. Periksa kembali isian Anda.",
      "Could not save the details. Check your entries.",
    ],
    [
      "profile_collection_not_found",
      undefined,
      "Entri ini sudah tidak ada. Muat ulang halaman.",
      "This entry no longer exists. Reload the page.",
    ],
    [
      "profile_collection_duplicate",
      "name",
      "Keahlian ini sudah ditambahkan.",
      "This skill has already been added.",
    ],
    [
      "profile_collection_duplicate",
      "platform",
      "Tautan untuk platform ini sudah ditambahkan.",
      "A link for this platform has already been added.",
    ],
    [
      "profile_collection_limit_reached",
      undefined,
      "Satu bagian paling banyak berisi 50 entri.",
      "One section holds 50 entries at most.",
    ],
  ])("says the sentence of %s %s", async (code, field, indonesian, english) => {
    const details = field ? { fields: [field] } : undefined;
    answerWith(() => jsonResponse({ error: { code, details } }, 409));

    await expectSentences("POST", { id: indonesian, en: english });
  });

  it.each([
    ["POST", "Gagal menambahkan entri. Coba lagi.", "Could not add the entry. Try again."],
    ["PUT", "Gagal menyimpan urutan. Coba lagi.", "Could not save the order. Try again."],
    ["PATCH", "Gagal menyimpan perubahan. Coba lagi.", "Could not save the changes. Try again."],
    ["DELETE", "Gagal menghapus entri. Coba lagi.", "Could not delete the entry. Try again."],
  ] as const)("says what a failed %s request could not do", async (method, indonesian, english) => {
    answerWith(() => jsonResponse({}, 500));

    await expectSentences(method, { id: indonesian, en: english });
  });

  it("names a connection that cannot be made", async () => {
    answerWith(() => {
      throw new Error("offline");
    });

    await expectSentences("POST", {
      id: "Gagal terhubung ke server. Coba lagi.",
      en: "Could not reach the server. Try again.",
    });
  });
});

describe("a refusal that any route can send, in a profile list", () => {
  it("is said in English", async () => {
    answerWith(() => jsonResponse({ error: { code: "unauthenticated" } }, 401));
    renderEditor(FILLED, "en");

    typeInto(/^Skill name/, "Figma");
    press("Add a skill");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
