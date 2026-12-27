// @vitest-environment jsdom
//
// The committee contacts read the language of the page, and the edit page still knows a draft that a
// staff check locked when this section hands the refusal back in either language.

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionContactsEditor } from "./competition-contacts-editor";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";
import {
  CompetitionEditorPartsContext,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh/edit",
}));

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

const CONTACT = { name: "Rani", phone: "+6281234567890", roleLabel: "Panitia" };

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string, details?: unknown): Response =>
  new Response(JSON.stringify({ error: { code, details } }), { status: 409 });

const stubRoutes = ({
  load = () => okJson({ contacts: [CONTACT], isDraft: true, suggestion: null }),
  save = () => okJson({ contacts: [CONTACT] }),
}: {
  load?: () => Response;
  save?: () => Response;
} = {}) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? save() : load(),
    ),
  );
};

const mountEditor = async (language: AppLanguage = "en") => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionContactsEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});
};

const lastPart = () => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "contact");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the contacts editor reported no part");
  return part;
};

const save = async (): Promise<CompetitionPartSaveResult> => {
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await lastPart().save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

describe("the committee contacts in English", () => {
  it("shows the heading, the hint, the fields and the notice of a draft", async () => {
    stubRoutes();

    await mountEditor();

    expect(screen.getByRole("heading", { name: "Committee contacts" })).toBeTruthy();
    expect(
      screen.getByText(
        "People that participants can contact, up to 10. The number is shown on the competition page and opens WhatsApp.",
      ),
    ).toBeTruthy();
    expect(screen.getByLabelText(/^Name/)).toBeTruthy();
    expect(screen.getByLabelText(/^WhatsApp or phone/)).toBeTruthy();
    expect(screen.getByLabelText(/^Role/)).toBeTruthy();
    expect(
      screen.getByText(
        "By publishing, you state that every person on this list agrees that their contact details are shown to the public and can appear in search engines.",
      ),
    ).toBeTruthy();
    expect(lastPart().label).toBe("Committee contacts");
  });

  it("gives the notice of a live competition", async () => {
    stubRoutes({ load: () => okJson({ contacts: [CONTACT], isDraft: false, suggestion: null }) });

    await mountEditor();

    expect(
      screen.getByText(
        "By saving, you state that every person on this list agrees that their contact details are shown to the public and can appear in search engines.",
      ),
    ).toBeTruthy();
  });

  it("adds a contact and deletes it", async () => {
    stubRoutes();
    await mountEditor();

    fireEvent.click(screen.getByRole("button", { name: "Add contact" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete contact 2" }));

    expect(screen.queryByRole("button", { name: "Delete contact 2" })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete contact 1" })).toBeTruthy();
  });

  it("says that it could not load", async () => {
    stubRoutes({ load: () => refusedWith("forbidden") });

    await mountEditor();

    expect(
      screen.getByText("Could not load the committee contacts. Reload the page, then try again."),
    ).toBeTruthy();
  });

  it("says that the save could not be sent", async () => {
    stubRoutes({
      save: () => {
        throw new TypeError("offline");
      },
    });
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Could not send the request because of a connection problem.",
    });
  });

  it.each([
    ["contacts.0.name", null, { name: "" }, "The contact name is required."],
    [
      "contacts.0.name",
      null,
      { name: "Rani" },
      "The contact name is too long. Use 100 characters at most.",
    ],
    ["contacts.0.roleLabel", null, { roleLabel: "" }, "The contact role is required."],
    [
      "contacts.0.roleLabel",
      null,
      { roleLabel: "Panitia" },
      "The contact role is too long. Use 100 characters at most.",
    ],
    [
      "contacts.0.phone",
      null,
      {},
      "The number is not valid yet. Write the number starting with 0, 62 or a country code with a + sign, for example 0812 3456 7890.",
    ],
    [
      "contacts.0.phone",
      "contact_number_removed",
      {},
      "This number was deleted at its owner's request and cannot be shown again.",
    ],
    ["contacts.10", null, {}, "At most 10 committee contacts."],
  ])("names what is wrong with %s (%s)", async (field, reason, sent, sentence) => {
    const stored = { ...CONTACT, ...sent };
    stubRoutes({
      load: () => okJson({ contacts: [stored], isDraft: true, suggestion: null }),
      save: () => refusedWith("competition_contacts_invalid", { fields: [field], reason }),
    });
    await mountEditor();

    expect(await save()).toEqual({ ok: false, errorMessage: sentence });
    expect(screen.getByText(sentence)).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "competition_host_check_pending",
      "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
      "The draft is locked while the check runs. Withdraw the check request to change it.",
    ],
    [
      "forbidden",
      "Anda tidak memiliki akses ke lomba institusi ini.",
      "You do not have access to the competitions of this institution.",
    ],
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "competition_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_contacts_required",
      "Tambahkan minimal satu kontak panitia.",
      "Add at least one committee contact.",
    ],
    [
      "no_such_code",
      "Kontak gagal disimpan. Coba lagi.",
      "Could not save the contacts. Try again.",
    ],
  ])("answers %s", async (code, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      stubRoutes({ save: () => refusedWith(code) });
      await mountEditor(language);

      expect(await save()).toEqual({ ok: false, errorMessage: sentence });
      cleanup();
    }
  });
});

describe("a changed section of a draft that a staff check has locked", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

  const competition = {
    id: "comp_1",
    slug: "lomba-contoh",
    title: "Lomba Contoh",
    description: "Deskripsi lomba untuk pengujian.",
    mode: "individual",
    location: "online",
    minTeamSize: null,
    maxTeamSize: null,
    status: "draft",
    minimumParticipantEntries: 0,
    allowCancellation: false,
    cancellationCutoffDays: null,
    registrationStartAt: inDays(7),
    registrationEndAt: inDays(14),
    eventStartAt: inDays(30),
    eventEndAt: inDays(31),
    resultAnnouncementAt: inDays(40),
  };
  const readiness = { canPublish: true, blockers: [], hostCheck: { state: "needed" as const } };

  const stubLockedContacts = () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/categories")) return okJson({ categories: [], locked: false });
      if (url.endsWith("/contacts")) {
        return init?.method === "PUT"
          ? refusedWith("competition_host_check_pending")
          : okJson({ contacts: [CONTACT], isDraft: true, suggestion: null });
      }
      return okJson({ competition, topics: ["hackathon"], publishReadiness: readiness });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it.each([
    {
      language: "id" as const,
      saveName: "Lanjut",
      sentence:
        "Draf terkunci selama pemeriksaan berjalan, tarik permintaan pemeriksaan untuk mengubahnya.",
    },
    {
      language: "en" as const,
      saveName: "Continue",
      sentence:
        "The draft is locked while the check runs. Withdraw the check request to change it.",
    },
  ])(
    "opens the pop-up and shows no toast in $language",
    async ({ language, saveName, sentence }) => {
      const fetchMock = stubLockedContacts();
      render(
        <LanguageProvider language={language}>
          <UIPrimitivesProvider>
            <PageTransitionProvider>
              <InstitutionCompetitionEditShell
                institutionSlug="institusi-contoh"
                competitionId="comp_1"
                expectedUserId="org_1"
                step={1}
                initialPublishReadiness={readiness}
                contactEditor={
                  <CompetitionContactsEditor competitionId="comp_1" expectedUserId="org_1" />
                }
              />
            </PageTransitionProvider>
          </UIPrimitivesProvider>
        </LanguageProvider>,
      );
      await screen.findByDisplayValue("Rani");

      fireEvent.change(screen.getByDisplayValue("Rani"), { target: { value: "Rina" } });
      fireEvent.click(screen.getByRole("button", { name: saveName }));

      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText(sentence)).toBeTruthy();
      expect(screen.getAllByText(sentence, { exact: false })).toHaveLength(1);
      const sentContacts = fetchMock.mock.calls.filter(
        ([input, init]) => String(input).endsWith("/contacts") && init?.method === "PUT",
      );
      expect(sentContacts).toHaveLength(1);
    },
  );
});

describe("a sentence any route can send, on the committee contacts in English", () => {
  it("reads in English when the save is refused", async () => {
    stubRoutes({ save: () => refusedWith("unauthenticated") });
    await mountEditor("en");

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Your session has ended. Sign in again, then try again.",
    });
    cleanup();
  });
});
