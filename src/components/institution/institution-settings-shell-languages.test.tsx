// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { TickPath } from "@/server/institution-verification/tick-transition";
import { InstitutionSettingsShell } from "./institution-settings-shell";

const { push, replace } = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push, replace }),
  usePathname: () => "/institution/academy/settings",
}));

const SETTINGS_URL = "/api/v1/institutions/academy/settings";
const PROFILE_URL = "/api/v1/institutions/academy/profile";
const PAYMENT_INSTRUCTIONS_URL = "/api/v1/institutions/academy/payment-instructions";

const institution = (displayName: string, slug = "academy") => ({
  institution: {
    institutionId: "inst_1",
    displayName,
    slug,
    institutionType: "university",
  },
});

const PROFILE = {
  profile: {
    about: null,
    contactName: null,
    contactEmail: null,
    contactPhone: null,
    websiteUrl: null,
    logoUrl: null,
    bannerUrl: null,
    socialLinks: [],
  },
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const refused = (code: string) => () => jsonResponse(409, { error: { code, message: "x" } });

let readSettings: () => Response;
let readProfile: () => Response;
let writeSettings: () => Response | Promise<Response>;
let writeProfile: () => Response | Promise<Response>;

const answer = async (input: RequestInfo | URL, init?: RequestInit) => {
  // A renamed institution is read again under its new slug.
  const address = String(input).replace("akademi-baru", "academy");
  const request = `${init?.method ?? "GET"} ${address}`;
  if (request === `GET ${SETTINGS_URL}`) return readSettings();
  if (request === `GET ${PROFILE_URL}`) return readProfile();
  if (request === `PATCH ${SETTINGS_URL}`) return writeSettings();
  if (request === `PATCH ${PROFILE_URL}`) return writeProfile();
  if (request === `GET ${PAYMENT_INSTRUCTIONS_URL}`) {
    return jsonResponse(200, { instructions: null });
  }
  throw new Error(`unexpected request: ${request}`);
};

const fetchMock = vi.fn(answer);

beforeEach(() => {
  readSettings = () => jsonResponse(200, institution("Akademi Lama"));
  readProfile = () => jsonResponse(200, PROFILE);
  writeSettings = () => jsonResponse(200, institution("Akademi Baru"));
  writeProfile = () => jsonResponse(200, PROFILE);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  // Unmounted first, so that no section reads after the stub is gone.
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const pageIn = (language: AppLanguage, tickPath: TickPath | null = null) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionSettingsShell
          institutionSlug="academy"
          expectedUserId="user-42"
          tickPath={tickPath}
          institutionName="Akademi Lama"
          logoUrl={null}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const NAMES = {
  id: {
    name: /^Nama institusi/,
    contactName: /^Nama Narahubung/,
    website: /^Website/,
    save: "Simpan",
    renameAnyway: "Ganti nama dan cabut centang",
    saveAnyway: "Simpan dan cabut centang",
  },
  en: {
    name: /^Institution name/,
    contactName: /^Contact name/,
    website: /^Website/,
    save: "Save",
    renameAnyway: "Change the name and remove the checkmark",
    saveAnyway: "Save and remove the checkmark",
  },
};

const change = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const pressSave = (language: AppLanguage) =>
  fireEvent.click(screen.getByRole("button", { name: NAMES[language].save }));

const loaded = async (language: AppLanguage) => {
  await screen.findByLabelText(NAMES[language].name);
  await screen.findByLabelText(NAMES[language].contactName);
};

const renderLoaded = async (language: AppLanguage = "en", tickPath: TickPath | null = null) => {
  const view = render(pageIn(language, tickPath));
  await loaded(language);
  return view;
};

const rename = (language: AppLanguage) => {
  change(NAMES[language].name, "Akademi Baru");
  pressSave(language);
};

const changeContact = (language: AppLanguage) => {
  change(NAMES[language].contactName, "Rina");
  pressSave(language);
};

describe("the settings in English", () => {
  it("reads every heading, label and hint", async () => {
    const { container } = await renderLoaded();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Institution settingsUniversity",
    );
    expect(screen.getByRole("heading", { name: "Institution identity" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Organizer profile" })).toBeTruthy();
    expect(
      screen.getByText("This information appears on the pages of the competitions you organize."),
    ).toBeTruthy();
    expect(
      screen.getByText("A short description of your organization (up to 2,000 characters)."),
    ).toBeTruthy();
    expect(screen.getByText("Leave a link empty if you do not want to show it.")).toBeTruthy();
    const labels = Array.from(container.querySelectorAll("label, .form-label"), (label) =>
      (label.textContent ?? "").replace(/\s*(\*.*|\(.*\))$/, "").trim(),
    );
    expect(labels).toEqual(
      expect.arrayContaining([
        "Institution name",
        "Slug",
        "Logo",
        "Cover",
        "About",
        "Contact name",
        "Contact email",
        "Contact phone",
      ]),
    );
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("names the parts it is still loading", async () => {
    render(pageIn("en"));

    expect(screen.getByLabelText("Loading institution data")).toBeTruthy();
    expect(screen.getByLabelText("Loading organizer profile")).toBeTruthy();
    await loaded("en");
  });

  it("goes back to the English address of the institution", async () => {
    await renderLoaded();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(push).toHaveBeenCalledWith("/en/institution/academy");
  });

  it("says that the identity is saved", async () => {
    await renderLoaded();

    rename("en");

    expect(await screen.findByText("Institution settings saved.")).toBeTruthy();
  });

  it("says that the profile is saved and that something is not saved yet", async () => {
    await renderLoaded();
    change(NAMES.en.contactName, "Rina");
    expect(screen.getByText("Not saved yet")).toBeTruthy();

    pressSave("en");

    expect(await screen.findByText("Organizer profile saved.")).toBeTruthy();
  });

  it("says that it moves to the new address of a renamed institution", async () => {
    writeSettings = () => jsonResponse(200, institution("Akademi Baru", "akademi-baru"));
    readSettings = () => jsonResponse(200, institution("Akademi Lama"));
    await renderLoaded();

    change(/^Slug/, "akademi-baru");
    pressSave("en");

    expect(await screen.findByText("Moving to the new address…")).toBeTruthy();
    expect(replace).toHaveBeenCalledWith("/institution/akademi-baru/settings");
  });

  it.each([
    [/^Institution name/, "a", "The institution name needs at least 2 characters."],
    [/^Slug/, "ab", "The slug needs at least 3 characters."],
  ])("refuses a short entry of %s", async (label, value, sentence) => {
    await renderLoaded();

    change(label, value);
    pressSave("en");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("warns about the link in the bio when the address changes", async () => {
    await renderLoaded("en", "instagram");

    change(/^Slug/, "akademi-baru");

    expect(
      screen.getByText("Also update the link in your social media bio to the new address."),
    ).toBeTruthy();
  });

  it.each([
    [
      "rename",
      "The new name differs from the name that was checked, so this institution loses its checkmark. Without the checkmark, new paid competitions cannot be published and running competitions take no new paid registrations. Participants who already have a payment waiting can still pay.",
    ],
    [
      "website",
      "Changing the website of a verified institution removes its checkmark until it passes a check again. Without the checkmark, new paid competitions cannot be published and running competitions take no new paid registrations. Participants who already have a payment waiting can still pay.",
    ],
  ])("asks before a %s removes the checkmark", async (kind, body) => {
    writeSettings = refused("institution_tick_removal_unconfirmed");
    writeProfile = refused("institution_tick_removal_unconfirmed");
    await renderLoaded("en", "domain");

    if (kind === "rename") rename("en");
    else changeContact("en");

    const dialog = await screen.findByRole("alertdialog", {
      name: "The checkmark will be removed",
    });
    expect(dialog.textContent).toContain(body);
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    const confirm = kind === "rename" ? NAMES.en.renameAnyway : NAMES.en.saveAnyway;
    expect(within(dialog).getByRole("button", { name: confirm })).toBeTruthy();
  });

  it("says in the pop-up that the request could not be sent", async () => {
    writeSettings = refused("institution_tick_removal_unconfirmed");
    await renderLoaded("en", "domain");
    rename("en");
    const dialog = await screen.findByRole("alertdialog");
    writeSettings = () => Promise.reject(new Error("offline"));

    fireEvent.click(within(dialog).getByRole("button", { name: NAMES.en.renameAnyway }));

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });

  it("says that the profile is not saved because of a connection problem", async () => {
    writeProfile = () => Promise.reject(new Error("offline"));
    await renderLoaded();

    changeContact("en");

    expect(
      await screen.findByText("Could not save the profile because of a connection problem."),
    ).toBeTruthy();
  });

  it("says that the profile could not be loaded", async () => {
    readProfile = () => jsonResponse(500, {});

    render(pageIn("en"));

    expect(await screen.findByText("Could not load the organizer profile.")).toBeTruthy();
    await screen.findByLabelText(NAMES.en.name);
  });
});

describe("a change of the language on the settings page", () => {
  it("turns the words and reads nothing again over what was typed", async () => {
    const view = await renderLoaded("id");
    change(NAMES.id.name, "Belum Disimpan");
    const requestCount = fetchMock.mock.calls.length;

    view.rerender(pageIn("en"));
    await new Promise((resolve) => window.setTimeout(resolve, 20));

    const nameInput = screen.getByLabelText(NAMES.en.name) as HTMLInputElement;
    expect(nameInput.value).toBe("Belum Disimpan");
    expect(fetchMock.mock.calls).toHaveLength(requestCount);
  });
});

describe("every refusal in both languages", () => {
  const LOAD = [
    [
      "institution_invalid_value",
      "Institusi tidak ditemukan. Periksa tautan lalu coba lagi.",
      "The institution was not found. Check the link, then try again.",
    ],
    [
      "forbidden",
      "Hanya pemilik institusi yang dapat membuka pengaturan ini.",
      "Only an owner of the institution can open these settings.",
    ],
    [
      "code_without_a_sentence",
      "Pengaturan institusi gagal dimuat. Muat ulang halaman lalu coba lagi.",
      "Could not load the institution settings. Reload the page, then try again.",
    ],
  ] as const;

  const INVALID_PAYLOAD = [
    "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
    "The request cannot be processed. Reload the page, then try again.",
  ] as const;

  const IDENTITY = [
    [
      "forbidden",
      "Hanya pemilik institusi yang dapat mengubah pengaturan ini.",
      "Only an owner of the institution can change these settings.",
    ],
    ["institution_invalid_payload", ...INVALID_PAYLOAD],
    ["institution_protected_fields", ...INVALID_PAYLOAD],
    ["institution_invalid_fields", ...INVALID_PAYLOAD],
    [
      "institution_invalid_value",
      "Periksa nama institusi dan slug lalu coba lagi.",
      "Check the institution name and the slug, then try again.",
    ],
    [
      "institution_display_name_reserved",
      "Nama institusi ini tidak dapat digunakan. Pilih nama lain.",
      "This institution name cannot be used. Choose another name.",
    ],
    [
      "institution_slug_reserved",
      "Slug ini tidak dapat digunakan. Pilih slug lain.",
      "This slug cannot be used. Choose another slug.",
    ],
    [
      "institution_slug_conflicts_with_username",
      "Slug ini sudah dipakai sebagai username. Pilih slug lain.",
      "This slug is already used as a username. Choose another slug.",
    ],
    [
      "code_without_a_sentence",
      "Pengaturan institusi gagal disimpan. Coba lagi.",
      "Could not save the institution settings. Try again.",
    ],
  ] as const;

  const PROFILE_CODES = [
    [
      "forbidden",
      "Hanya pemilik institusi yang dapat mengubah profil penyelenggara.",
      "Only an owner of the institution can change the organizer profile.",
    ],
    ["institution_profile_invalid_payload", ...INVALID_PAYLOAD],
    ["institution_profile_invalid_fields", ...INVALID_PAYLOAD],
    [
      "institution_profile_invalid_value",
      "Periksa kontak, situs web, dan tautan media sosial lalu coba lagi.",
      "Check the contact details, the website and the social media links, then try again.",
    ],
    [
      "code_without_a_sentence",
      "Gagal menyimpan profil. Coba lagi.",
      "Could not save the profile. Try again.",
    ],
  ] as const;

  const inBothLanguages = (rows: readonly (readonly [string, string, string])[]) =>
    rows.flatMap(([code, indonesian, english]) => [
      ["id", code, indonesian] as const,
      ["en", code, english] as const,
    ]);

  it.each(inBothLanguages(LOAD))("in %s: load %s", async (language, code, sentence) => {
    readSettings = refused(code);

    render(pageIn(language));

    expect(await screen.findByText(sentence)).toBeTruthy();
    await screen.findByLabelText(NAMES[language].contactName);
  });

  it.each(inBothLanguages(IDENTITY))("in %s: identity %s", async (language, code, sentence) => {
    writeSettings = refused(code);
    await renderLoaded(language);

    rename(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each(inBothLanguages(PROFILE_CODES))("in %s: profile %s", async (language, code, sentence) => {
    writeProfile = refused(code);
    await renderLoaded(language);

    changeContact(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  // This code opens the warning, so its sentence is the answer to the confirmed request.
  it.each([
    ["id", "identity"],
    ["en", "identity"],
    ["id", "profile"],
    ["en", "profile"],
  ] as const)("in %s: %s unconfirmed after the warning", async (language, form) => {
    const sentences = {
      id: "Perubahan ini mencabut centang. Setujui peringatannya dulu.",
      en: "This change removes the checkmark. Approve the warning first.",
    };
    writeSettings = refused("institution_tick_removal_unconfirmed");
    writeProfile = refused("institution_tick_removal_unconfirmed");
    await renderLoaded(language, "domain");
    if (form === "identity") rename(language);
    else changeContact(language);
    const dialog = await screen.findByRole("alertdialog");
    const names = NAMES[language];
    const confirm = form === "identity" ? names.renameAnyway : names.saveAnyway;

    fireEvent.click(within(dialog).getByRole("button", { name: confirm }));

    await waitFor(() =>
      expect(screen.getByRole("alertdialog").textContent).toContain(sentences[language]),
    );
  });
});

describe("a sentence any route can send, on the settings page in English", () => {
  const SENTENCE = "Your session has ended. Sign in again, then try again.";

  it("reads in English when the settings cannot load", async () => {
    readSettings = refused("unauthenticated");

    render(pageIn("en"));

    expect(await screen.findByText(SENTENCE)).toBeTruthy();
    await screen.findByLabelText(NAMES.en.contactName);
  });

  it.each([
    ["identity", rename],
    ["profile", changeContact],
  ] as const)("reads in English when the %s save is refused", async (_form, edit) => {
    writeSettings = refused("unauthenticated");
    writeProfile = refused("unauthenticated");
    await renderLoaded();

    edit("en");

    expect(await screen.findByText(SENTENCE)).toBeTruthy();
  });

  it.each([
    ["identity", rename, NAMES.en.renameAnyway],
    ["profile", changeContact, NAMES.en.saveAnyway],
  ] as const)(
    "reads in English when the confirmed %s save is refused",
    async (_form, edit, confirm) => {
      writeSettings = refused("institution_tick_removal_unconfirmed");
      writeProfile = refused("institution_tick_removal_unconfirmed");
      await renderLoaded("en", "domain");
      edit("en");
      const dialog = await screen.findByRole("alertdialog");
      writeSettings = refused("unauthenticated");
      writeProfile = refused("unauthenticated");

      fireEvent.click(within(dialog).getByRole("button", { name: confirm }));

      await waitFor(() => expect(screen.getByRole("alertdialog").textContent).toContain(SENTENCE));
    },
  );
});
