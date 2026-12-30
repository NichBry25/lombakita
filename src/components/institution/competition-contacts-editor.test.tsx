// @vitest-environment jsdom
//
// The contact persons editor on its own, and as a part of the edit shell: on a draft's step 5
// Terbitkan saves it before publishing, and in section 1 of a published competition Simpan saves it.
// The shell harness is the one of institution-competition-edit-shell.test.tsx.

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { HOST_CHECK_PENDING_LOCK_MESSAGE } from "@/lib/competitions/host-check-copy";
import type { CompetitionPublishReadiness } from "@/server/competitions/competition-publish-readiness";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import { CompetitionContactsEditor } from "./competition-contacts-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";

const { mockPush, mockReplace } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
}));

// PageTransitionProvider reads the pathname; the shell reads the router for its navigations.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mockPush, replace: mockReplace }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit",
}));

// jsdom does no layout, so it has no scrollIntoView; a failed Lanjut or Simpan scrolls to the first error.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

// The vitest config clears no mocks between tests.
beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
});

const DRAFT_NOTICE =
  "Dengan menerbitkan, Anda menyatakan setiap orang di daftar ini setuju kontaknya tampil untuk umum dan dapat muncul di mesin pencari.";
const LIVE_NOTICE =
  "Dengan menyimpan, Anda menyatakan setiap orang di daftar ini setuju kontaknya tampil untuk umum dan dapat muncul di mesin pencari.";
const HELP_LINE =
  "Orang yang bisa dihubungi peserta, sebanyak-banyaknya 10. Nomor tampil di halaman lomba dan membuka WhatsApp.";
const PHONE_INVALID_MESSAGE =
  "Nomor belum valid. Tulis nomor dengan awalan 0, 62, atau kode negara dengan tanda +, misalnya 0812 3456 7890.";

const NAME_LABEL = /^Nama(?: \* \(wajib\)| \(wajib\))?$/;
const PHONE_LABEL = /^WhatsApp atau telepon(?: \* \(wajib\)| \(wajib\))?$/;
const ROLE_LABEL = /^Peran(?: \* \(wajib\)| \(wajib\))?$/;

const okJson = (body: unknown): Response =>
  ({ ok: true, json: async () => body }) as unknown as Response;

const refusedJson = (status: number, error: Record<string, unknown>): Response =>
  new Response(JSON.stringify({ error }), { status });

const STORED_BUDI = {
  id: "contact_1",
  name: "Budi Santoso",
  phone: "6281234567890",
  roleLabel: "Ketua panitia",
};

const DRAFT_WITH_NUMBER = {
  contacts: [],
  isDraft: true,
  suggestion: { mobileNumber: "0812-3456-7890" },
};

// Answers the GET with `loaded`, and every PUT with `saved`. A body is read once, so a test that
// saves twice passes a function that builds each answer.
const stubFetch = (loaded: Response, saved?: Response | (() => Response | Promise<Response>)) => {
  const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    void input;
    if (init?.method !== "PUT") return loaded;
    if (typeof saved === "function") return saved();
    return saved ?? okJson({ contacts: [] });
  });
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
};

const renderEditor = () => {
  const reportPart = vi.fn<ReportCompetitionEditorPart>();
  const lastReportedPart = () => {
    const reports = reportPart.mock.calls.filter(([key]) => key === "contact");
    return reports[reports.length - 1]?.[1];
  };
  render(
    <UIPrimitivesProvider>
      <CompetitionEditorPartsContext.Provider value={reportPart}>
        <CompetitionContactsEditor competitionId="comp_1" expectedUserId="org_1" />
      </CompetitionEditorPartsContext.Provider>
    </UIPrimitivesProvider>,
  );
  return { lastReportedPart };
};

const saveThroughPart = async (
  lastReportedPart: ReturnType<typeof renderEditor>["lastReportedPart"],
): Promise<CompetitionPartSaveResult | undefined> => {
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await lastReportedPart()?.save();
  });
  return result;
};

// A request that answers only when the test lets it.
const heldAnswer = () => {
  let release!: (response: Response) => void;
  const answer = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { answer, release };
};

const inputValuesOf = (label: RegExp): string[] =>
  screen
    .queryAllByRole("textbox", { name: label })
    .map((input) => (input as HTMLInputElement).value);

const typeInto = (label: RegExp, value: string, row = 0): void => {
  const input = screen.getAllByRole("textbox", { name: label })[row]!;
  fireEvent.change(input, { target: { value } });
};

const fillFirstRow = async (name: string, phone: string, role: string) => {
  fireEvent.change((await screen.findAllByLabelText(NAME_LABEL))[0]!, { target: { value: name } });
  fireEvent.change(screen.getAllByLabelText(PHONE_LABEL)[0]!, { target: { value: phone } });
  fireEvent.change(screen.getAllByLabelText(ROLE_LABEL)[0]!, { target: { value: role } });
};

describe("CompetitionContactsEditor", () => {
  it("shows the heading with its help in the info bubble, the labels and the add button", async () => {
    stubFetch(okJson(DRAFT_WITH_NUMBER));
    renderEditor();

    expect(await screen.findByRole("heading", { name: "Kontak panitia" })).toBeTruthy();
    expect(screen.getByRole("tooltip").textContent).toBe(HELP_LINE);
    expect(screen.getAllByLabelText(NAME_LABEL)).toHaveLength(1);
    expect(screen.getAllByLabelText(PHONE_LABEL)).toHaveLength(1);
    expect(screen.getAllByLabelText(ROLE_LABEL)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Tambah kontak" })).toBeTruthy();
    // The contacts save with the edit page's own save bar, so the section has no button of its own.
    expect(screen.queryByRole("button", { name: /^Simpan/ })).toBeNull();
  });

  it("fills a draft with no rows with one row holding the sign-up number, under the publish notice", async () => {
    const fetchSpy = stubFetch(okJson(DRAFT_WITH_NUMBER));
    const { lastReportedPart } = renderEditor();

    const phone = (await screen.findAllByLabelText(PHONE_LABEL)) as HTMLInputElement[];
    expect(phone).toHaveLength(1);
    expect(phone[0]!.value).toBe("0812-3456-7890");
    expect((screen.getByLabelText(NAME_LABEL) as HTMLInputElement).value).toBe("");
    expect(screen.getByText(DRAFT_NOTICE)).toBeTruthy();
    // The prefilled row is a suggestion: it is not saved until the host fills it and saves.
    await waitFor(() => expect(lastReportedPart()).toBeDefined());
    expect(lastReportedPart()?.isDirty).toBe(false);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/competitions/comp_1/contacts",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("shows saved contacts as stored, with nothing to save, under the save notice", async () => {
    stubFetch(okJson({ contacts: [STORED_BUDI], isDraft: false, suggestion: null }));
    const { lastReportedPart } = renderEditor();

    expect(((await screen.findByLabelText(NAME_LABEL)) as HTMLInputElement).value).toBe(
      "Budi Santoso",
    );
    expect((screen.getByLabelText(PHONE_LABEL) as HTMLInputElement).value).toBe("+6281234567890");
    expect((screen.getByLabelText(ROLE_LABEL) as HTMLInputElement).value).toBe("Ketua panitia");
    expect(screen.getByText(LIVE_NOTICE)).toBeTruthy();
    await waitFor(() => expect(lastReportedPart()).toBeDefined());
    expect(lastReportedPart()?.isDirty).toBe(false);
  });

  it("adds a row, removes a row by its number and stops adding at ten", async () => {
    stubFetch(okJson({ contacts: [STORED_BUDI], isDraft: false, suggestion: null }));
    const { lastReportedPart } = renderEditor();
    await screen.findByLabelText(NAME_LABEL);

    fireEvent.click(screen.getByRole("button", { name: "Tambah kontak" }));
    expect(screen.getAllByLabelText(NAME_LABEL)).toHaveLength(2);
    expect(lastReportedPart()?.isDirty).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Hapus kontak 2" }));
    expect(screen.getAllByLabelText(NAME_LABEL)).toHaveLength(1);
    expect(lastReportedPart()?.isDirty).toBe(false);

    for (let added = 1; added < 10; added += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Tambah kontak" }));
    }
    expect(screen.getAllByLabelText(NAME_LABEL)).toHaveLength(10);
    expect(screen.queryByRole("button", { name: "Tambah kontak" })).toBeNull();
  });

  it("saves the typed rows through sessionFetch and shows them as stored", async () => {
    const fetchSpy = stubFetch(okJson(DRAFT_WITH_NUMBER), okJson({ contacts: [STORED_BUDI] }));
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("Budi Santoso", "0812-3456-7890", "Ketua panitia");
    expect(lastReportedPart()?.isDirty).toBe(true);

    await saveThroughPart(lastReportedPart);

    await waitFor(() =>
      expect((screen.getByLabelText(PHONE_LABEL) as HTMLInputElement).value).toBe("+6281234567890"),
    );
    const putCall = fetchSpy.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(putCall?.[0]).toBe("/api/v1/competitions/comp_1/contacts");
    const headers = new Headers(putCall?.[1]?.headers);
    expect(headers.get("X-Expected-User-Id")).toBe("org_1");
    expect(JSON.parse(putCall?.[1]?.body as string)).toEqual({
      contacts: [{ name: "Budi Santoso", phone: "0812-3456-7890", roleLabel: "Ketua panitia" }],
    });
    expect(lastReportedPart()?.isDirty).toBe(false);
  });

  it("saves through the part the shell calls, and reports the saved result", async () => {
    stubFetch(okJson(DRAFT_WITH_NUMBER), okJson({ contacts: [STORED_BUDI] }));
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("Budi Santoso", "0812-3456-7890", "Ketua panitia");

    const result = await saveThroughPart(lastReportedPart);

    expect(result).toEqual({ ok: true });
  });

  it("says why a number was refused, under the field and to the shell", async () => {
    stubFetch(
      okJson(DRAFT_WITH_NUMBER),
      refusedJson(422, {
        code: "competition_contacts_invalid",
        details: { fields: ["contacts.0.phone"] },
      }),
    );
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("Budi Santoso", "abc", "Ketua panitia");

    const result = await saveThroughPart(lastReportedPart);

    expect(result).toEqual({ ok: false, errorMessage: PHONE_INVALID_MESSAGE });
    const phone = screen.getByLabelText(PHONE_LABEL);
    expect(phone.getAttribute("aria-invalid")).toBe("true");
    const describedBy = phone.getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe(PHONE_INVALID_MESSAGE);
  });

  it("tells a missing name from a name that is too long, and a missing role", async () => {
    stubFetch(okJson(DRAFT_WITH_NUMBER), () =>
      refusedJson(422, {
        code: "competition_contacts_invalid",
        details: { fields: ["contacts.0.name"] },
      }),
    );
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("", "0812-3456-7890", "Ketua panitia");
    expect(await saveThroughPart(lastReportedPart)).toEqual({
      ok: false,
      errorMessage: "Nama kontak wajib diisi.",
    });

    fireEvent.change(screen.getByLabelText(NAME_LABEL), { target: { value: "a".repeat(101) } });
    expect(await saveThroughPart(lastReportedPart)).toEqual({
      ok: false,
      errorMessage: "Nama kontak terlalu panjang. Maksimal 100 karakter.",
    });
  });

  it("says a role is missing, an empty list is refused and ten is the most", async () => {
    stubFetch(
      okJson(DRAFT_WITH_NUMBER),
      refusedJson(422, {
        code: "competition_contacts_invalid",
        details: { fields: ["contacts.0.roleLabel"] },
      }),
    );
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("Budi Santoso", "0812-3456-7890", "");
    expect(await saveThroughPart(lastReportedPart)).toEqual({
      ok: false,
      errorMessage: "Peran kontak wajib diisi.",
    });

    stubFetch(
      okJson(DRAFT_WITH_NUMBER),
      refusedJson(422, { code: "competition_contacts_required" }),
    );
    expect(await saveThroughPart(lastReportedPart)).toEqual({
      ok: false,
      errorMessage: "Tambahkan minimal satu kontak panitia.",
    });

    stubFetch(
      okJson(DRAFT_WITH_NUMBER),
      refusedJson(422, {
        code: "competition_contacts_invalid",
        details: { fields: ["contacts.10"] },
      }),
    );
    expect(await saveThroughPart(lastReportedPart)).toEqual({
      ok: false,
      errorMessage: "Maksimal 10 kontak panitia.",
    });
  });

  it("names a competition that is frozen and falls back for an unknown refusal", async () => {
    stubFetch(okJson(DRAFT_WITH_NUMBER), refusedJson(409, { code: "competition_frozen" }));
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("Budi Santoso", "0812-3456-7890", "Ketua panitia");
    expect(await saveThroughPart(lastReportedPart)).toEqual({
      ok: false,
      errorMessage: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
    });

    stubFetch(okJson(DRAFT_WITH_NUMBER), refusedJson(500, { code: "unexpected" }));
    expect(await saveThroughPart(lastReportedPart)).toEqual({
      ok: false,
      errorMessage: "Kontak gagal disimpan. Coba lagi.",
    });
  });

  it("says a number staff removed cannot be shown again, under its field", async () => {
    stubFetch(
      okJson(DRAFT_WITH_NUMBER),
      refusedJson(422, {
        code: "competition_contacts_invalid",
        details: { fields: ["contacts.0.phone"], reason: "contact_number_removed" },
      }),
    );
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("Budi Santoso", "0812-3456-7890", "Ketua panitia");
    const removedMessage =
      "Nomor ini sudah dihapus atas permintaan pemiliknya dan tidak dapat ditampilkan lagi.";

    const result = await saveThroughPart(lastReportedPart);

    expect(result).toEqual({ ok: false, errorMessage: removedMessage });
    const describedBy = screen.getByLabelText(PHONE_LABEL).getAttribute("aria-describedby");
    expect(document.getElementById(describedBy!)?.textContent).toBe(removedMessage);
  });

  it("names a draft locked by a pending host check", async () => {
    stubFetch(
      okJson(DRAFT_WITH_NUMBER),
      refusedJson(409, { code: "competition_host_check_pending" }),
    );
    const { lastReportedPart } = renderEditor();
    await fillFirstRow("Budi Santoso", "0812-3456-7890", "Ketua panitia");

    const result = await saveThroughPart(lastReportedPart);

    expect(result).toEqual({ ok: false, errorMessage: HOST_CHECK_PENDING_LOCK_MESSAGE });
  });

  it("shows the load failure in place of the fields and reports nothing to save", async () => {
    stubFetch(new Response(null, { status: 500 }));
    const { lastReportedPart } = renderEditor();

    expect(
      await screen.findByText("Kontak panitia gagal dimuat. Muat ulang halaman lalu coba lagi."),
    ).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(lastReportedPart()?.isDirty).toBe(false);
  });
});

const STORED_SARI = {
  id: "contact_2",
  name: "Sari Dewi",
  phone: "628111222333",
  roleLabel: "Humas",
};

describe("CompetitionContactsEditor while its save runs", () => {
  const storedList = (contacts: unknown[]) => okJson({ contacts, isDraft: true, suggestion: null });

  const mountAndHoldSave = async (contacts: unknown[]) => {
    const held = heldAnswer();
    const fetchSpy = stubFetch(storedList(contacts), () => held.answer);
    const { lastReportedPart } = renderEditor();
    await screen.findAllByRole("textbox", { name: NAME_LABEL });
    return { fetchSpy, held, lastReportedPart };
  };

  const startSave = (lastReportedPart: ReturnType<typeof renderEditor>["lastReportedPart"]) => {
    let pending!: Promise<CompetitionPartSaveResult>;
    act(() => {
      pending = lastReportedPart()!.save();
    });
    return pending;
  };

  const answerSave = async (
    held: ReturnType<typeof heldAnswer>,
    pending: Promise<CompetitionPartSaveResult>,
    body: unknown,
  ) => {
    let result: CompetitionPartSaveResult | undefined;
    await act(async () => {
      held.release(okJson(body));
      result = await pending;
    });
    return result;
  };

  const putBodiesOf = (fetchSpy: ReturnType<typeof stubFetch>) =>
    fetchSpy.mock.calls
      .filter(([, init]) => init?.method === "PUT")
      .map(([, init]) => JSON.parse(init?.body as string));

  it("keeps a second field typed during the save and counts the part as unsaved", async () => {
    const { fetchSpy, held, lastReportedPart } = await mountAndHoldSave([STORED_BUDI]);
    typeInto(NAME_LABEL, "Budi Hartono");
    const pending = startSave(lastReportedPart);
    typeInto(ROLE_LABEL, "Bendahara");

    const result = await answerSave(held, pending, {
      contacts: [{ ...STORED_BUDI, name: "Budi Hartono" }],
    });

    expect(result).toEqual({ ok: true });
    expect(inputValuesOf(NAME_LABEL)).toEqual(["Budi Hartono"]);
    expect(inputValuesOf(ROLE_LABEL)).toEqual(["Bendahara"]);
    expect(lastReportedPart()?.isDirty).toBe(true);
    startSave(lastReportedPart);
    expect(putBodiesOf(fetchSpy)[1]).toEqual({
      contacts: [{ name: "Budi Hartono", phone: "+6281234567890", roleLabel: "Bendahara" }],
    });
  });

  it("keeps a contact added during the save", async () => {
    const { held, lastReportedPart } = await mountAndHoldSave([STORED_BUDI]);
    const pending = startSave(lastReportedPart);
    fireEvent.click(screen.getByRole("button", { name: "Tambah kontak" }));
    typeInto(NAME_LABEL, "Sari Dewi", 1);

    await answerSave(held, pending, { contacts: [STORED_BUDI] });

    expect(inputValuesOf(NAME_LABEL)).toEqual(["Budi Santoso", "Sari Dewi"]);
    expect(lastReportedPart()?.isDirty).toBe(true);
  });

  it("keeps a contact removed during the save off the list", async () => {
    const { held, lastReportedPart } = await mountAndHoldSave([STORED_BUDI, STORED_SARI]);
    const pending = startSave(lastReportedPart);
    fireEvent.click(screen.getByRole("button", { name: "Hapus kontak 1" }));

    await answerSave(held, pending, { contacts: [STORED_BUDI, STORED_SARI] });

    expect(inputValuesOf(NAME_LABEL)).toEqual(["Sari Dewi"]);
    expect(lastReportedPart()?.isDirty).toBe(true);
  });

  it("shows the stored values when nothing was typed during the save", async () => {
    const { held, lastReportedPart } = await mountAndHoldSave([STORED_BUDI]);
    typeInto(PHONE_LABEL, "0811 1222 333");
    const pending = startSave(lastReportedPart);

    await answerSave(held, pending, { contacts: [{ ...STORED_BUDI, phone: "628111222333" }] });

    expect(inputValuesOf(PHONE_LABEL)).toEqual(["+628111222333"]);
    expect(lastReportedPart()?.isDirty).toBe(false);
  });

  it("keeps typed outer spaces the server removed and counts nothing as unsaved", async () => {
    const { held, lastReportedPart } = await mountAndHoldSave([STORED_BUDI]);
    typeInto(NAME_LABEL, "Budi ");
    typeInto(ROLE_LABEL, " Bendahara");
    const pending = startSave(lastReportedPart);

    await answerSave(held, pending, {
      contacts: [{ ...STORED_BUDI, name: "Budi", roleLabel: "Bendahara" }],
    });

    expect(inputValuesOf(NAME_LABEL)).toEqual(["Budi "]);
    expect(inputValuesOf(ROLE_LABEL)).toEqual([" Bendahara"]);
    expect(lastReportedPart()?.isDirty).toBe(false);
  });

  it("loads the list again for an answer without one when nothing was typed since", async () => {
    const { fetchSpy, held, lastReportedPart } = await mountAndHoldSave([STORED_BUDI]);
    const pending = startSave(lastReportedPart);

    const result = await answerSave(held, pending, {});

    expect(result).toEqual({ ok: true });
    expect(fetchSpy.mock.calls.filter(([, init]) => init?.method !== "PUT")).toHaveLength(2);
    expect(inputValuesOf(NAME_LABEL)).toEqual(["Budi Santoso"]);
  });

  it("does not send the same contacts again when that reload fails", async () => {
    const answers = [() => storedList([STORED_BUDI]), () => new Response("{}", { status: 500 })];
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? okJson({}) : answers.shift()!(),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { lastReportedPart } = renderEditor();
    await screen.findAllByRole("textbox", { name: NAME_LABEL });
    typeInto(NAME_LABEL, "Budi Hartono");

    const result = await saveThroughPart(lastReportedPart);

    expect(result).toEqual({ ok: true });
    expect(fetchSpy.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual([
      "GET",
      "PUT",
      "GET",
    ]);
    expect(inputValuesOf(NAME_LABEL)).toEqual(["Budi Hartono"]);
    expect(lastReportedPart()?.isDirty).toBe(false);
  });

  it("does not load again for an answer without a list when something was typed since", async () => {
    const { fetchSpy, held, lastReportedPart } = await mountAndHoldSave([STORED_BUDI]);
    typeInto(NAME_LABEL, "Budi Hartono");
    const pending = startSave(lastReportedPart);
    typeInto(ROLE_LABEL, "Bendahara");

    const result = await answerSave(held, pending, {});

    expect(result).toEqual({ ok: true });
    expect(fetchSpy.mock.calls.filter(([, init]) => init?.method !== "PUT")).toHaveLength(1);
    expect(inputValuesOf(NAME_LABEL)).toEqual(["Budi Hartono"]);
    expect(inputValuesOf(ROLE_LABEL)).toEqual(["Bendahara"]);
    expect(lastReportedPart()?.isDirty).toBe(true);
    // What was sent is the saved list now, so undoing the later text leaves nothing to save.
    typeInto(ROLE_LABEL, "Ketua panitia");
    expect(lastReportedPart()?.isDirty).toBe(false);
  });
});

// ── The part inside the edit shell ───────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;

const validTimeline = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now + 7 * DAY).toISOString(),
    registrationEndAt: new Date(now + 14 * DAY).toISOString(),
    eventStartAt: new Date(now + 30 * DAY).toISOString(),
    eventEndAt: new Date(now + 31 * DAY).toISOString(),
    resultAnnouncementAt: new Date(now + 40 * DAY).toISOString(),
  };
};

const COMPETITION = {
  id: "comp_1",
  slug: "lomba-contoh-2026",
  title: "Lomba Contoh 2026",
  description: "Deskripsi lomba untuk pengujian.",
  mode: "individual",
  location: "online",
  minTeamSize: null,
  maxTeamSize: null,
  status: "draft",
  minimumParticipantEntries: 0,
  allowCancellation: false,
  cancellationCutoffDays: null,
  ...validTimeline(),
};

const READY = { canPublish: true, blockers: [] as const };
const CONTACT_MISSING = {
  canPublish: false,
  blockers: ["competition_organizer_contact_missing" as const],
};
const CONTACT_MISSING_REASON = "Tambahkan minimal satu kontak panitia sebelum menerbitkan.";

// A competition read carries the stored topics beside it, like the route does.
const withStoredTopics = (body: unknown): unknown => {
  if (typeof body !== "object" || body === null) return body;
  if (!("competition" in body) || "topics" in body) return body;
  return { ...body, topics: ["hackathon"] };
};

const okShellJson = (body: unknown): Response =>
  ({ ok: true, json: async () => withStoredTopics(body) }) as unknown as Response;

const failedJson = (body: unknown): Response =>
  ({ ok: false, json: async () => body }) as unknown as Response;

const loadOk = (publishReadiness: unknown) =>
  okShellJson({ competition: COMPETITION, publishReadiness });

const draftContacts = (mobileNumber: string | null) =>
  okShellJson({
    contacts: [],
    isDraft: true,
    suggestion: { mobileNumber },
  });

const SAVED_CONTACTS = () => okShellJson({ contacts: [STORED_BUDI] });

const CATEGORIES_FREE = {
  categories: [
    {
      id: "cat_1",
      position: 0,
      title: "Cabang 1",
      registrationEnd: { date: "2027-03-10", time: null },
      submissionDeadline: { date: "2027-03-24", time: null },
      audience: ["umum"],
      mode: "individual",
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeWaves: [],
      topics: ["hackathon"],
      description: null,
      minimumParticipantEntries: null,
      groupLinks: [],
      resultAnnouncement: { date: "2027-03-27", time: null },
    },
  ] satisfies HostedCategoryResponse[],
  locked: false,
};

const CATEGORIES_URL = "/api/v1/competitions/comp_1/categories";

// Answers in the order the shell asks, and records what it asked, so a test that drifts out of
// sequence fails loudly instead of silently reading the wrong response. Each answer waits one
// macrotask, as a network answer does, so a reload commits its skeleton and remounts the parts. The
// shell reads the stored cabang beside its own reads. Those answers sit outside the queue and the
// calls list, so the sequence stays the sequence of the reads a test is about.
const stubFetchSequence = (responses: Array<() => Response | Promise<Response>>) => {
  const queue = [...responses];
  const calls: string[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === CATEGORIES_URL && init?.method === undefined) {
        return okShellJson(CATEGORIES_FREE);
      }
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      const next = queue.shift();
      if (!next) throw new Error(`unexpected request: ${calls[calls.length - 1]}`);
      await new Promise((resolve) => setTimeout(resolve, 0));
      return next();
    }),
  );

  return calls;
};

const shellWithContactAt = (
  step: 1 | 2 | 5,
  initialPublishReadiness: CompetitionPublishReadiness,
) => (
  <UIPrimitivesProvider>
    <PageTransitionProvider>
      <InstitutionCompetitionEditShell
        institutionSlug="institusi-contoh"
        competitionId="comp_1"
        expectedUserId="org_1"
        initialPublishReadiness={initialPublishReadiness}
        step={step}
        stepChildren={{ 1: <p>Sub-editor langkah 1</p> }}
        contactEditor={<CompetitionContactsEditor competitionId="comp_1" expectedUserId="org_1" />}
      />
    </PageTransitionProvider>
  </UIPrimitivesProvider>
);

const readinessNote = () => document.getElementById("publish-readiness-message");
const publishButton = () => screen.getByRole("button", { name: "Terbitkan" });

const COMPETITION_URL = "GET /api/v1/competitions/comp_1";
const COMPETITION_PATCH = "PATCH /api/v1/competitions/comp_1";
const CONTACTS_GET = "GET /api/v1/competitions/comp_1/contacts";
const CONTACTS_PUT = "PUT /api/v1/competitions/comp_1/contacts";
const PUBLISH_POST = "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/publish";

// The shell reads the saved contacts after the competition has loaded. Any request sent before
// that read takes the answer queued for it, so a test on step 5 waits here before it acts or ends.
const waitForContactsRequest = (calls: string[]) =>
  waitFor(() => expect(calls).toContain(CONTACTS_GET));

describe("the contact persons part in the edit shell", () => {
  const STEP_ONE_HREF =
    "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit?langkah=1";
  const summaryValueOf = (term: string): string | null | undefined =>
    [...document.querySelectorAll(".edit-summary-rows dt")].find(
      (element) => element.textContent === term,
    )?.nextElementSibling?.textContent;

  it("fills the contacts on step 1 of a draft and saves them with Lanjut", async () => {
    const calls = stubFetchSequence([
      () => loadOk(CONTACT_MISSING),
      () => draftContacts("0812-3456-7890"),
      () => okShellJson({ competition: COMPETITION }),
      SAVED_CONTACTS,
      () => loadOk(READY),
      () => okShellJson({ contacts: [STORED_BUDI], isDraft: true, suggestion: null }),
    ]);

    render(shellWithContactAt(1, CONTACT_MISSING));

    const phone = (await screen.findByLabelText(PHONE_LABEL)) as HTMLInputElement;
    expect(phone.value).toBe("0812-3456-7890");
    expect(screen.getByText(DRAFT_NOTICE)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(NAME_LABEL), { target: { value: "Budi Santoso" } });
    fireEvent.change(screen.getByLabelText(ROLE_LABEL), { target: { value: "Ketua panitia" } });
    fireEvent.change(screen.getByLabelText(/^Deskripsi/), { target: { value: "Deskripsi baru" } });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    // Lanjut saves the step's own fields, then the contact card.
    await waitFor(() => expect(calls).toContain(CONTACTS_PUT));
    expect(calls.slice(0, 4)).toEqual([
      COMPETITION_URL,
      CONTACTS_GET,
      COMPETITION_PATCH,
      CONTACTS_PUT,
    ]);
    const putCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PUT");
    expect(JSON.parse(putCall![1]!.body as string)).toEqual({
      contacts: [{ name: "Budi Santoso", phone: "0812-3456-7890", roleLabel: "Ketua panitia" }],
    });
  });

  it("keeps what is typed while a draft's step 1 saves on its own, and sends it next", async () => {
    const held = heldAnswer();
    const storedContacts = () =>
      okShellJson({ contacts: [STORED_BUDI], isDraft: true, suggestion: null });
    // No field of the step's own changes, so each save sends the contacts alone.
    const calls = stubFetchSequence([
      () => loadOk(READY),
      storedContacts,
      () => held.answer,
      SAVED_CONTACTS,
    ]);

    render(shellWithContactAt(1, { canPublish: true, blockers: [] }));
    await screen.findByRole("textbox", { name: NAME_LABEL });

    typeInto(NAME_LABEL, "Budi Hartono");
    fireEvent.blur(screen.getByRole("textbox", { name: NAME_LABEL }));
    await waitFor(() => expect(calls).toContain(CONTACTS_PUT));
    typeInto(ROLE_LABEL, "Bendahara");
    await act(async () => {
      held.release(okShellJson({ contacts: [{ ...STORED_BUDI, name: "Budi Hartono" }] }));
    });

    await waitFor(() => expect(screen.getByText("Tersimpan")).toBeTruthy());
    expect(inputValuesOf(NAME_LABEL)).toEqual(["Budi Hartono"]);
    expect(inputValuesOf(ROLE_LABEL)).toEqual(["Bendahara"]);

    fireEvent.blur(screen.getByRole("textbox", { name: ROLE_LABEL }));
    await waitFor(() => expect(calls.filter((call) => call === CONTACTS_PUT)).toHaveLength(2));
    const putCalls = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(JSON.parse(putCalls[1]![1]!.body as string)).toEqual({
      contacts: [{ name: "Budi Hartono", phone: "+6281234567890", roleLabel: "Bendahara" }],
    });
  });

  it("keeps a draft on step 1 when the contacts are refused", async () => {
    const calls = stubFetchSequence([
      () => loadOk(CONTACT_MISSING),
      () => draftContacts("+1 555 123 4567"),
      () => okShellJson({ competition: COMPETITION }),
      () =>
        new Response(
          JSON.stringify({
            error: {
              code: "competition_contacts_invalid",
              details: { fields: ["contacts.0.phone"] },
            },
          }),
          { status: 422 },
        ),
    ]);

    render(shellWithContactAt(1, CONTACT_MISSING));

    await screen.findByLabelText(PHONE_LABEL);
    fireEvent.change(screen.getByLabelText(NAME_LABEL), { target: { value: "Budi Santoso" } });
    fireEvent.change(screen.getByLabelText(ROLE_LABEL), { target: { value: "Ketua panitia" } });
    fireEvent.change(screen.getByLabelText(/^Deskripsi/), { target: { value: "Deskripsi baru" } });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(
      await screen.findByText(`Kontak panitia belum tersimpan. ${PHONE_INVALID_MESSAGE}`),
    ).toBeTruthy();
    expect(calls).toEqual([COMPETITION_URL, CONTACTS_GET, COMPETITION_PATCH, CONTACTS_PUT]);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("names the missing contact on step 5 with a link to its card on step 1, and holds Terbitkan back", async () => {
    const calls = stubFetchSequence([() => loadOk(CONTACT_MISSING), () => draftContacts(null)]);

    render(shellWithContactAt(5, CONTACT_MISSING));

    expect(await screen.findByText(CONTACT_MISSING_REASON)).toBeTruthy();
    await waitForContactsRequest(calls);
    await waitFor(() => expect(screen.queryByText(/^Isi lomba sedang dimuat/)).toBeNull());
    expect(screen.getByRole("button", { name: "Terbitkan" }).hasAttribute("disabled")).toBe(true);
    // The notice names the reason, and the bar says only that publishing is not possible yet.
    expect(document.querySelector(".form-action-bar-panel .bar-note")?.textContent).toBe(
      "Belum bisa diterbitkan",
    );
    expect(screen.getByRole("link", { name: "Isi kontak panitia" }).getAttribute("href")).toBe(
      `${STEP_ONE_HREF}#kontak-peserta`,
    );
    // Step 5 sums the contact up. Its fields are on step 1.
    expect(screen.queryByLabelText(PHONE_LABEL)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Kontak panitia" })).toBeNull();
    expect(summaryValueOf("Kontak panitia")).toBe("Belum diisi");
  });

  it("sums the saved contacts up in the first summary card of step 5", async () => {
    stubFetchSequence([
      () => loadOk(READY),
      () =>
        okShellJson({
          contacts: [
            STORED_BUDI,
            { id: "contact_2", name: "Sari", phone: "628111222333", roleLabel: "Humas" },
          ],
          isDraft: true,
          suggestion: null,
        }),
    ]);

    render(shellWithContactAt(5, { canPublish: true, blockers: [] }));

    await screen.findByRole("button", { name: "Terbitkan" });
    await waitFor(() =>
      expect(summaryValueOf("Kontak panitia")).toBe(
        "Budi Santoso (Ketua panitia) +6281234567890, Sari (Humas) +628111222333",
      ),
    );
    const firstCard = document.querySelector("#ringkasan section");
    expect(firstCard?.textContent).toContain("Kontak panitia");
    expect(firstCard?.querySelector("a")?.getAttribute("href")).toBe(STEP_ONE_HREF);
  });

  it("shows no contact row on step 5 while the saved contacts cannot be read", async () => {
    const calls = stubFetchSequence([
      () => loadOk(READY),
      () => failedJson({ error: { code: "forbidden" } }),
    ]);

    render(shellWithContactAt(5, { canPublish: true, blockers: [] }));

    await screen.findByRole("button", { name: "Terbitkan" });
    await waitForContactsRequest(calls);
    expect(summaryValueOf("Judul")).toBe(COMPETITION.title);
    expect(summaryValueOf("Kontak panitia")).toBeUndefined();
  });

  it("publishes from step 5 without sending the contacts again", async () => {
    const calls = stubFetchSequence([
      () => loadOk(READY),
      () => okShellJson({ contacts: [STORED_BUDI], isDraft: true, suggestion: null }),
      () => okShellJson({ competition: { ...COMPETITION, status: "published" } }),
    ]);

    render(shellWithContactAt(5, { canPublish: true, blockers: [] }));

    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
    await waitForContactsRequest(calls);
    // Nothing blocks publishing, so the bar holds Terbitkan and no sentence.
    expect(readinessNote()).toBeNull();
    fireEvent.click(publishButton());

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        "/institution/institusi-contoh/competitions/lomba-contoh-2026",
      ),
    );
    expect(calls).toEqual([COMPETITION_URL, CONTACTS_GET, PUBLISH_POST]);
  });

  it("reloads the readiness when the publish is refused", async () => {
    const calls = stubFetchSequence([
      () => loadOk(READY),
      () => okShellJson({ contacts: [STORED_BUDI], isDraft: true, suggestion: null }),
      () => failedJson({ error: { code: "institution_suspended" } }),
      () => loadOk({ canPublish: false, blockers: ["institution_suspended"] }),
    ]);

    render(shellWithContactAt(5, { canPublish: true, blockers: [] }));

    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
    await waitForContactsRequest(calls);
    fireEvent.click(publishButton());

    await waitFor(() => expect(calls).toHaveLength(4));
    expect(calls).toEqual([COMPETITION_URL, CONTACTS_GET, PUBLISH_POST, COMPETITION_URL]);
    // The toast says the same sentence, so the notice's list is read by itself.
    const reasonsList = () => document.querySelector(".publish-reasons-list")?.textContent;
    await waitFor(() =>
      expect(reasonsList()).toContain(
        "Institusi ini sedang ditangguhkan oleh tim Lombakita. Lomba tidak dapat diterbitkan.",
      ),
    );
  });

  describe("when the press may open a host check", () => {
    const WAIT_SENTENCE = "Perkiraan 1x24 jam pada hari kerja.";
    const NEEDED_SENTENCE = `Lomba pertama Anda diperiksa staf sebelum tayang. ${WAIT_SENTENCE}`;
    const PENDING_SENTENCE = `Staf Lombakita sedang memeriksa lomba ini. ${WAIT_SENTENCE}`;
    const SENT_TOAST = `Lomba dikirim untuk diperiksa. ${WAIT_SENTENCE}`;

    const neededReadiness: CompetitionPublishReadiness = {
      canPublish: true,
      blockers: [],
      hostCheck: { state: "needed" },
    };
    const pendingReadiness: CompetitionPublishReadiness = {
      canPublish: true,
      blockers: [],
      hostCheck: { state: "pending" },
    };
    const savedContacts = () =>
      okShellJson({ contacts: [STORED_BUDI], isDraft: true, suggestion: null });
    const acceptedAsHostCheck = () =>
      ({
        ok: true,
        status: 202,
        json: async () => ({
          hostCheck: {
            id: "check_1",
            status: "pending_review",
            submittedAt: "2026-11-25T08:00:00.000Z",
          },
        }),
      }) as unknown as Response;

    it("sends the draft for a host check from step 5 and opens the management page without saying it was published", async () => {
      const calls = stubFetchSequence([
        () => loadOk(neededReadiness),
        savedContacts,
        acceptedAsHostCheck,
      ]);

      render(shellWithContactAt(5, neededReadiness));

      expect(await screen.findByText(NEEDED_SENTENCE)).toBeTruthy();
      const sendButton = () => screen.getByRole("button", { name: "Kirim untuk diperiksa" });
      await waitFor(() => expect(sendButton().hasAttribute("disabled")).toBe(false));
      await waitForContactsRequest(calls);

      fireEvent.click(sendButton());

      expect(await screen.findByText(SENT_TOAST)).toBeTruthy();
      expect(screen.queryByText("Lomba diterbitkan.")).toBeNull();
      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith(
          "/institution/institusi-contoh/competitions/lomba-contoh-2026",
        ),
      );
      expect(calls).toEqual([COMPETITION_URL, CONTACTS_GET, PUBLISH_POST]);
    });

    it("shows Sedang diperiksa on step 5 and sends nothing when it is pressed", async () => {
      const calls = stubFetchSequence([() => loadOk(pendingReadiness), savedContacts]);

      render(shellWithContactAt(5, pendingReadiness));

      const waitingButton = await screen.findByRole("button", { name: "Sedang diperiksa" });
      expect(waitingButton.hasAttribute("disabled")).toBe(true);
      expect(waitingButton.getAttribute("aria-describedby")).toBe("publish-host-check-note");
      expect(screen.getByText(PENDING_SENTENCE)).toBeTruthy();

      fireEvent.click(waitingButton);

      await waitFor(() => expect(calls).toEqual([COMPETITION_URL, CONTACTS_GET]));
    });
  });

  it("keeps the contacts in section 1 of a published competition and saves them with Simpan", async () => {
    const published = { ...COMPETITION, status: "published" };
    const calls = stubFetchSequence([
      () => okShellJson({ competition: published, publishReadiness: READY }),
      () => okShellJson({ contacts: [], isDraft: false, suggestion: null }),
      SAVED_CONTACTS,
      () => okShellJson({ competition: published, publishReadiness: READY }),
      () => okShellJson({ contacts: [STORED_BUDI], isDraft: false, suggestion: null }),
    ]);

    render(shellWithContactAt(1, { canPublish: true, blockers: [] }));

    const phone = (await screen.findByLabelText(PHONE_LABEL)) as HTMLInputElement;
    expect(phone.value).toBe("");
    expect(screen.getByText(LIVE_NOTICE)).toBeTruthy();

    await fillFirstRow("Budi Santoso", "0812 3456 7890", "Ketua panitia");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(calls).toHaveLength(5));
    expect(calls).toEqual([
      COMPETITION_URL,
      CONTACTS_GET,
      CONTACTS_PUT,
      COMPETITION_URL,
      CONTACTS_GET,
    ]);
    const putCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PUT");
    expect(JSON.parse(putCall![1]!.body as string)).toEqual({
      contacts: [{ name: "Budi Santoso", phone: "0812 3456 7890", roleLabel: "Ketua panitia" }],
    });
  });

  it("names the contacts refused because the competition is frozen", async () => {
    const published = { ...COMPETITION, status: "published" };
    stubFetchSequence([
      () => okShellJson({ competition: published, publishReadiness: READY }),
      () => okShellJson({ contacts: [], isDraft: false, suggestion: null }),
      () =>
        new Response(JSON.stringify({ error: { code: "competition_frozen" } }), { status: 409 }),
    ]);

    render(shellWithContactAt(1, { canPublish: true, blockers: [] }));

    await screen.findByLabelText(PHONE_LABEL);
    await fillFirstRow("Budi Santoso", "0812 3456 7890", "Ketua panitia");
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(
      await screen.findByText(
        `Kontak panitia belum tersimpan. ${ORGANIZER_COMPETITION_FROZEN_MESSAGE}`,
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Kontak gagal disimpan. Coba lagi.")).toBeNull();
  });

  it("shows the contacts on step 1 of a draft, under Informasi utama, and marks the step while none is saved", async () => {
    stubFetchSequence([() => loadOk(CONTACT_MISSING), () => draftContacts(null)]);

    render(shellWithContactAt(1, CONTACT_MISSING));

    const basics = await screen.findByRole("heading", { name: "Informasi utama" });
    const contacts = await screen.findByRole("heading", { name: "Kontak panitia" });
    expect(
      basics.compareDocumentPosition(contacts) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(document.getElementById("kontak-peserta")?.contains(contacts)).toBe(true);
  });

  it("shows no contact fields on a later step of a draft", async () => {
    const calls = stubFetchSequence([() => loadOk(READY)]);

    render(shellWithContactAt(2, { canPublish: true, blockers: [] }));

    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => expect(document.querySelector(".skeleton")).toBeNull());
    expect(screen.queryByRole("heading", { name: "Kontak panitia" })).toBeNull();
    expect(screen.queryByLabelText(PHONE_LABEL)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

// The row's remove control carries the row's number, so a column of rows never announces one word.
describe("the remove controls of the contact rows", () => {
  it("name the row they remove", async () => {
    stubFetch(
      okJson({
        contacts: [STORED_BUDI, { ...STORED_BUDI, id: "contact_2", name: "Sari Dewi" }],
        isDraft: false,
        suggestion: null,
      }),
    );
    renderEditor();
    await screen.findAllByLabelText(NAME_LABEL);

    const section = screen.getByRole("heading", { name: "Kontak panitia" }).closest("section")!;
    expect(within(section).getByRole("button", { name: "Hapus kontak 1" })).toBeTruthy();
    expect(within(section).getByRole("button", { name: "Hapus kontak 2" })).toBeTruthy();
  });
});
