// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { CompetitionPart } from "@/server/db/schema";
import { CompetitionCabangEditor } from "./competition-cabang-editor";
import {
  changedPartNameOf,
  colleagueChangeTextOf,
  type ColleagueChange,
} from "./competition-colleague-change";
import { CompetitionContactsEditor } from "./competition-contacts-editor";
import { CompetitionEligibilityEditor } from "./competition-eligibility-editor";
import { CompetitionFeeSection } from "./competition-fee-section";
import { CompetitionPrizesEditor } from "./competition-prizes-editor";
import { CompetitionRequiredDocumentsEditor } from "./competition-required-documents-editor";
import { CompetitionRoundsEditor } from "./competition-rounds-editor";
import type { CompetitionStep } from "./competition-steps";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";
import { AUTOSAVE_DELAY_MS } from "./use-draft-autosave";

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mockPush, replace: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit",
  useSearchParams: () => new URLSearchParams(),
}));

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

beforeEach(() => {
  mockPush.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const BASE = "/api/v1/competitions/comp_1";
const READ_AT = "2026-01-05T01:00:00.000Z";
const CHANGED_AT = new Date().toISOString();
const CHANGED_AGAIN_AT = new Date(Date.parse(CHANGED_AT) + 1).toISOString();
const CHANGED_TIME = formatWib(CHANGED_AT, "clockTime", "id");

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const DRAFT = {
  id: "comp_1",
  slug: "lomba-contoh-2026",
  title: "Lomba Contoh 2026",
  description: "Deskripsi lomba untuk pengujian.",
  mode: "individual",
  location: "online",
  status: "draft",
  allowCancellation: false,
  cancellationCutoffDays: null,
  registrationStartAt: inDays(7),
  eventStartAt: inDays(30),
  eventEndAt: inDays(31),
};
const READY = { canPublish: true, blockers: [] };

const CABANG = {
  id: "cat_1",
  position: 0,
  title: "Cabang 1",
  registrationEnd: null,
  submissionDeadline: null,
  audience: ["umum"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 3,
  feeState: "stated",
  feeWaves: [{ amount: 150_000, endsOn: null }],
  topics: ["hackathon"],
  description: null,
  minimumParticipantEntries: 5,
  groupLinks: [],
  resultAnnouncement: null,
};
const CONTACT = { id: "ct_1", name: "Sari", phone: "6281200000000", roleLabel: "Panitia" };

// What every read and write answers unless a test says otherwise, keyed by method and path.
const ANSWERS: Record<string, unknown> = {
  "GET ": { editedAt: READ_AT, competition: DRAFT, publishReadiness: READY },
  "GET /categories": { editedAt: READ_AT, categories: [CABANG], locked: false },
  "PUT /categories": { categories: [CABANG], locked: false },
  "GET /eligibility": { editedAt: READ_AT, eligibilityNote: null },
  "GET /required-documents": {
    editedAt: READ_AT,
    documents: [],
    takesTeams: false,
    listClosed: false,
    addingPausedUntilStart: false,
  },
  "GET /rounds": { editedAt: READ_AT, rounds: [] },
  "GET /prizes?categoryId=cat_1": { editedAt: READ_AT, prizes: [], locked: false },
  "GET /fee": { editedAt: READ_AT, pricing: { paymentWindowDays: 3 } },
  "GET /contacts": { editedAt: READ_AT, contacts: [CONTACT], isDraft: true, suggestion: null },
  "PUT /contacts": { contacts: [CONTACT] },
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type Answer = () => Response | Promise<Response>;

const answered =
  (body: unknown): Answer =>
  () =>
    jsonResponse(200, body);

const refusedFor =
  (part: CompetitionPart, editorName: string | undefined, editedAt = CHANGED_AT): Answer =>
  () =>
    jsonResponse(409, {
      error: {
        code: "competition_changed_by_other",
        details: { editorName, editedAt, part },
      },
    });

const heldAnswer = () => {
  let release: (response: Response) => void = () => {};
  const held = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const answer: Answer = () => held;
  return { answer, release };
};

type Call = { key: string; body: Record<string, unknown> | undefined };

// A key answers its list in order and then its last entry again.
const stubServer = (overrides: Record<string, Answer[]> = {}) => {
  const calls: Call[] = [];
  const queues = new Map(Object.entries(overrides).map(([key, list]) => [key, [...list]]));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${String(input).replace(BASE, "")}`;
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ key, body });
      const queue = queues.get(key);
      const answer = queue && queue.length > 1 ? queue.shift() : queue?.[0];
      return answer ? answer() : jsonResponse(200, ANSWERS[key] ?? {});
    }),
  );
  const sent = (key: string) => calls.filter((call) => call.key === key).map((call) => call.body);
  return { sent };
};

type PageOptions = { language?: AppLanguage; withReader?: boolean };

const pageAt = (step: CompetitionStep, { language = "id", withReader }: PageOptions) => {
  const route = { competitionId: "comp_1", expectedUserId: "org_1" };
  return (
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionEditShell
            institutionSlug="institusi-contoh"
            {...route}
            initialPublishReadiness={{ canPublish: true, blockers: [] }}
            initialImages={withReader ? [] : undefined}
            step={step}
            contactEditor={<CompetitionContactsEditor {...route} />}
            stepChildren={{
              2: (
                <>
                  <CompetitionEligibilityEditor {...route} />
                  <CompetitionRequiredDocumentsEditor {...route} />
                  <CompetitionCabangEditor {...route} />
                </>
              ),
              3: <CompetitionRoundsEditor {...route} />,
              4: (
                <>
                  <CompetitionPrizesEditor {...route} categoryId="cat_1" categoryTitle="Biologi" />
                  <CompetitionFeeSection {...route} />
                </>
              ),
            }}
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>
  );
};

const mountAt = (step: CompetitionStep, language: AppLanguage = "id") =>
  render(pageAt(step, { language }));

const mountWithReader = (step: CompetitionStep) => {
  const view = render(pageAt(step, { withReader: true }));
  const goTo = (next: CompetitionStep) => view.rerender(pageAt(next, { withReader: true }));
  return { goTo };
};

const field = async (label: RegExp) => (await screen.findByLabelText(label)) as HTMLInputElement;
const type = async (label: RegExp, value: string) => {
  fireEvent.change(await field(label), { target: { value } });
};

const DESCRIPTION = /^Deskripsi/;
const NOTE = /^Catatan kelayakan/;
const WINDOW = /^Batas waktu pembayaran/;

const addDocument = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name: "Tambah dokumen" }));
  await type(/^Nama dokumen/, name);
};
const addStage = async (name: string) => {
  const [add] = await screen.findAllByRole("button", {
    name: /^Tambah tahapan$|tambahkan sebagai tahapan$/,
  });
  fireEvent.click(add!);
  await type(/^Nama tahapan/, name);
};
const addPrize = async (name: string) => {
  fireEvent.click(await screen.findByRole("button", { name: "Tambah hadiah" }));
  await type(/^Nama hadiah/, name);
  await type(/^Nominal tunai/, "100000");
};

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const TITLE = "Dewi baru saja mengubah bagian ini";
const bodyNaming = (partName: string, name = "Dewi") =>
  `${name} mengubah ${partName} pukul ${CHANGED_TIME}, setelah Anda membuka halaman ini. ` +
  "Isian Anda belum disimpan.";
const question = (title = TITLE) => screen.findByRole("alertdialog", { name: title });
const choose = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole("button", { name }));
const noPopUp = () => waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
const passTime = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS * 3);
  });

type PartCase = {
  part: CompetitionPart;
  step: CompetitionStep;
  write: string;
  partName: string;
  edit: () => Promise<void>;
};

const PART_CASES: PartCase[] = [
  {
    part: "main_fields",
    step: 1,
    write: "PATCH ",
    partName: "Data lomba",
    edit: () => type(DESCRIPTION, "Deskripsi baru"),
  },
  {
    part: "contacts",
    step: 1,
    write: "PUT /contacts",
    partName: "Kontak panitia",
    edit: () => type(/^Nama(?: \* \(wajib\)| \(wajib\))?$/, "Budi"),
  },
  {
    part: "eligibility",
    step: 2,
    write: "PUT /eligibility",
    partName: "Kelayakan",
    edit: () => type(NOTE, "Terbuka untuk umum."),
  },
  {
    part: "required_documents",
    step: 2,
    write: "PUT /required-documents",
    partName: "Dokumen peserta",
    edit: () => addDocument("Kartu pelajar"),
  },
  {
    part: "cabang",
    step: 2,
    write: "PUT /categories",
    partName: "Detail lomba",
    edit: () => type(/^Minimum peserta/, "6"),
  },
  {
    part: "stages",
    step: 3,
    write: "PUT /rounds",
    partName: "Linimasa",
    edit: () => addStage("Penyisihan"),
  },
  {
    part: "prizes",
    step: 4,
    write: "PUT /prizes",
    partName: "Hadiah cabang Biologi",
    edit: () => addPrize("Medali"),
  },
  {
    part: "payment_window",
    step: 4,
    write: "PATCH /fee",
    partName: "Biaya pendaftaran",
    edit: () => type(WINDOW, "5"),
  },
];

describe("a save over a colleague's change, for every part", () => {
  it.each(PART_CASES)(
    "sends the time of the read, asks about $part and saves my version with the refusal's time",
    async ({ part, step, write, partName, edit }) => {
      const server = stubServer({
        [write]: [refusedFor(part, "Dewi"), answered(ANSWERS[write] ?? {})],
      });
      mountAt(step);
      await edit();

      press("Lanjut");

      const dialog = await question();
      expect(within(dialog).getByText(bodyNaming(partName))).toBeTruthy();
      expect(server.sent(write)).toHaveLength(1);
      expect(server.sent(write)[0]?.seenEditedAt).toBe(READ_AT);
      expect(document.querySelector(".page-transition")).toBeNull();
      expect(mockPush).not.toHaveBeenCalled();

      choose(dialog, "Simpan versi saya");

      await waitFor(() => expect(server.sent(write)).toHaveLength(2));
      expect(server.sent(write)[1]).toEqual({ ...server.sent(write)[0], seenEditedAt: CHANGED_AT });
      await noPopUp();
    },
  );
});

describe("the choices of the question", () => {
  const openOnEligibility = async (overrides: Record<string, Answer[]> = {}) => {
    const server = stubServer({
      "PUT /eligibility": [refusedFor("eligibility", "Dewi"), answered({})],
      ...overrides,
    });
    mountAt(2);
    await type(NOTE, "Catatan saya");
    await addDocument("Kartu pelajar");
    press("Lanjut");
    const dialog = await question();
    return { server, dialog };
  };

  it("offers the way back first, then the latest version, with my version as the main action", async () => {
    const { dialog } = await openOnEligibility();

    const names = [...dialog.querySelectorAll("button")].map((button) => button.textContent);
    expect(names).toEqual(["Simpan versi saya", "Kembali ke formulir", "Pakai versi terbaru"]);
    expect(dialog.querySelector("[data-modal-focus='safe']")?.textContent).toBe(
      "Kembali ke formulir",
    );
  });

  it.each([
    ["Kembali ke formulir", (dialog: HTMLElement) => choose(dialog, "Kembali ke formulir")],
    ["Esc", () => fireEvent.keyDown(document, { key: "Escape" })],
  ])("changes and sends nothing on %s", async (_name, leave) => {
    const { server, dialog } = await openOnEligibility();

    leave(dialog);

    await noPopUp();
    expect((await field(NOTE)).value).toBe("Catatan saya");
    expect(server.sent("PUT /eligibility")).toHaveLength(1);
  });

  it("reads the part again in place for the latest version and keeps what is typed elsewhere", async () => {
    const held = heldAnswer();
    const { server, dialog } = await openOnEligibility({
      "GET /eligibility": [answered(ANSWERS["GET /eligibility"]), held.answer],
    });

    choose(dialog, "Pakai versi terbaru");

    expect(await screen.findByText("Memuat…")).toBeTruthy();
    await act(async () => {
      held.release(jsonResponse(200, { editedAt: CHANGED_AT, eligibilityNote: "Catatan Dewi" }));
    });
    expect((await field(NOTE)).value).toBe("Catatan Dewi");
    expect((await field(/^Nama dokumen/)).value).toBe("Kartu pelajar");
    expect(server.sent("PUT /eligibility")).toHaveLength(1);

    await type(NOTE, "Catatan berikutnya");
    press("Lanjut");
    await waitFor(() => expect(server.sent("PUT /eligibility")).toHaveLength(2));
    expect(server.sent("PUT /eligibility")[1]?.seenEditedAt).toBe(CHANGED_AT);
  });

  it("shows a failed read of the latest version in the part and keeps what is typed", async () => {
    const { dialog } = await openOnEligibility({
      "GET /eligibility": [answered(ANSWERS["GET /eligibility"]), () => jsonResponse(500, {})],
    });

    choose(dialog, "Pakai versi terbaru");

    const failure = await screen.findByText(/^Kelayakan gagal dimuat\./, {
      selector: ".content-section *",
    });
    expect(failure).toBeTruthy();
    expect((await field(NOTE)).value).toBe("Catatan saya");
  });

  it("asks again when my version meets another change, after the first pop-up has closed", async () => {
    const { server, dialog } = await openOnEligibility({
      "PUT /eligibility": [
        refusedFor("eligibility", "Dewi"),
        refusedFor("eligibility", "Budi", CHANGED_AGAIN_AT),
        answered({}),
      ],
    });

    choose(dialog, "Simpan versi saya");

    const second = await question("Budi baru saja mengubah bagian ini");
    expect(within(second).getByText(bodyNaming("Kelayakan", "Budi"))).toBeTruthy();
    choose(second, "Simpan versi saya");
    await waitFor(() => expect(server.sent("PUT /eligibility")).toHaveLength(3));
    expect(server.sent("PUT /eligibility")[2]?.seenEditedAt).toBe(CHANGED_AGAIN_AT);
    await noPopUp();
  });

  it("shows the usual message when my version is refused for another reason", async () => {
    const { dialog } = await openOnEligibility({
      "PUT /eligibility": [
        refusedFor("eligibility", "Dewi"),
        () => jsonResponse(409, { error: { code: "no_such_code" } }),
      ],
    });

    choose(dialog, "Simpan versi saya");

    expect(await screen.findByText(/^Kelayakan belum tersimpan\./)).toBeTruthy();
    await noPopUp();
  });

  it("keeps a typed prize while the cabang are read again", async () => {
    const held = heldAnswer();
    stubServer({
      "PUT /categories": [refusedFor("cabang", "Dewi")],
      "GET /categories": [answered(ANSWERS["GET /categories"]), held.answer],
    });
    mountAt(2);
    await type(/^Minimum peserta/, "6");
    await addPrize("Medali");
    press("Lanjut");

    choose(await question(), "Pakai versi terbaru");

    expect(await screen.findByText("Memuat…")).toBeTruthy();
    expect((await field(/^Nama hadiah/)).value).toBe("Medali");
    await act(async () => {
      held.release(jsonResponse(200, ANSWERS["GET /categories"]));
    });
    expect((await field(/^Minimum peserta/)).value).toBe("5");
    expect((await field(/^Nama hadiah/)).value).toBe("Medali");
  });
});

describe("the question about the main fields", () => {
  const STORED = {
    editedAt: CHANGED_AT,
    competition: { ...DRAFT, title: "Judul dari Dewi", description: "Deskripsi saya" },
    publishReadiness: READY,
  };

  const openOnDescription = async (stored: unknown) => {
    const server = stubServer({
      "GET ": [answered(ANSWERS["GET "]), answered(stored)],
      "PATCH ": [refusedFor("main_fields", "Dewi"), answered({})],
    });
    mountAt(1);
    await type(DESCRIPTION, "Deskripsi saya");
    press("Lanjut");
    const dialog = await question();
    return { server, dialog };
  };

  it("saves only what I changed and then shows the stored values in every other field", async () => {
    const { server, dialog } = await openOnDescription(STORED);

    choose(dialog, "Simpan versi saya");

    await waitFor(async () => expect((await field(/^Judul/)).value).toBe("Judul dari Dewi"));
    expect((await field(DESCRIPTION)).value).toBe("Deskripsi saya");
    expect(server.sent("PATCH ")[1]).toEqual({
      description: "Deskripsi saya",
      seenEditedAt: CHANGED_AT,
    });
  });

  it("replaces every main field with the latest version", async () => {
    const stored = { ...STORED, competition: { ...STORED.competition, description: "Dari Dewi" } };
    const { server, dialog } = await openOnDescription(stored);

    choose(dialog, "Pakai versi terbaru");

    await waitFor(async () => expect((await field(DESCRIPTION)).value).toBe("Dari Dewi"));
    expect((await field(/^Judul/)).value).toBe("Judul dari Dewi");
    expect(server.sent("PATCH ")).toHaveLength(1);
  });

  it("says that the latest version could not be read and keeps what is typed", async () => {
    const server = stubServer({
      "GET ": [answered(ANSWERS["GET "]), () => jsonResponse(500, {})],
      "PATCH ": [refusedFor("main_fields", "Dewi")],
    });
    mountAt(1);
    await type(DESCRIPTION, "Deskripsi saya");
    press("Lanjut");

    choose(await question(), "Pakai versi terbaru");

    expect(await screen.findByText(/^Data lomba gagal dimuat\./)).toBeTruthy();
    expect((await field(DESCRIPTION)).value).toBe("Deskripsi saya");
    expect(server.sent("PATCH ")).toHaveLength(1);
  });
});

describe("the autosave of a part with a question", () => {
  const typeWindowAndLeave = async (days: string) => {
    await type(WINDOW, days);
    fireEvent.blur(await field(WINDOW));
  };

  const openByAutosave = async (answers: Answer[]) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubServer({ "PATCH /fee": answers });
    mountAt(4);
    await typeWindowAndLeave("5");
    const dialog = await question();
    return { server, dialog };
  };

  it("rests after the way back, while the other parts keep saving, until Lanjut", async () => {
    const { server, dialog } = await openByAutosave([refusedFor("payment_window", "Dewi")]);

    choose(dialog, "Kembali ke formulir");
    fireEvent.blur(await field(WINDOW));
    await passTime();

    expect(server.sent("PATCH /fee")).toHaveLength(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await addPrize("Medali");
    await passTime();
    expect(server.sent("PUT /prizes")).toHaveLength(1);
    expect(server.sent("PATCH /fee")).toHaveLength(1);

    press("Lanjut");
    await question();
    expect(server.sent("PATCH /fee")).toHaveLength(2);
  });

  it("wakes after my version", async () => {
    const { server, dialog } = await openByAutosave([
      refusedFor("payment_window", "Dewi"),
      answered({}),
    ]);

    choose(dialog, "Simpan versi saya");
    await noPopUp();
    await typeWindowAndLeave("6");

    await waitFor(() => expect(server.sent("PATCH /fee")).toHaveLength(3));
  });

  it("wakes after the latest version", async () => {
    const { server, dialog } = await openByAutosave([
      refusedFor("payment_window", "Dewi"),
      answered({}),
    ]);

    choose(dialog, "Pakai versi terbaru");
    await waitFor(async () => expect((await field(WINDOW)).value).toBe("3"));
    await typeWindowAndLeave("6");

    await waitFor(() => expect(server.sent("PATCH /fee")).toHaveLength(2));
  });

  it("rests while another pop-up is open, and the question waits for it to close", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const held = heldAnswer();
    const server = stubServer({ "PATCH /fee": [held.answer] });
    mountAt(4);
    await typeWindowAndLeave("5");
    press("Kembali");
    const leaving = await screen.findByRole("alertdialog", { name: "Keluar tanpa menyimpan?" });

    await act(async () => {
      held.release(await refusedFor("payment_window", "Dewi")());
    });
    await passTime();

    expect(screen.queryByRole("alertdialog", { name: TITLE })).toBeNull();
    expect(server.sent("PATCH /fee")).toHaveLength(1);

    choose(leaving, "Tetap di sini");
    expect(await question()).toBeTruthy();
  });

  it("starts no autosave while a pop-up is open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubServer();
    mountAt(4);
    await type(WINDOW, "5");
    press("Kembali");
    const leaving = await screen.findByRole("alertdialog");

    await passTime();
    expect(server.sent("PATCH /fee")).toHaveLength(0);

    choose(leaving, "Tetap di sini");
    await passTime();
    expect(server.sent("PATCH /fee")).toHaveLength(1);
  });
});

describe("the words of the question", () => {
  const PART_NAMES: Array<[CompetitionPart, string, string]> = [
    ["main_fields", "Data lomba", "Main competition data"],
    ["eligibility", "Kelayakan", "Eligibility"],
    ["payment_window", "Biaya pendaftaran", "Registration fee"],
    ["cabang", "label", "label"],
    ["contacts", "Kontak panitia", "Committee contacts"],
    ["prizes", "label", "label"],
    ["stages", "Linimasa", "Timeline"],
    ["required_documents", "Dokumen peserta", "Participant documents"],
  ];

  it.each(PART_NAMES)("names the part %s in both languages", (part, indonesian, english) => {
    expect(changedPartNameOf(part, "label", "id")).toBe(indonesian);
    expect(changedPartNameOf(part, "label", "en")).toBe(english);
  });

  it("puts the date before the time of a change from another day", () => {
    const change: ColleagueChange = {
      editorName: "Dewi",
      editedAt: "2020-01-05T03:12:00.000Z",
      part: "prizes",
    };
    const textIn = (language: AppLanguage) =>
      colleagueChangeTextOf(change, "Hadiah", language).body;

    expect(textIn("id")).toBe(
      "Dewi mengubah Hadiah pada 5 Januari 2020 pukul 10.12, setelah Anda membuka halaman ini. " +
        "Isian Anda belum disimpan.",
    );
    expect(textIn("en")).toBe(
      "Dewi changed Hadiah on 5 January 2020 at 10.12, after you opened this page. " +
        "What you typed is not saved yet.",
    );
  });

  it.each([
    ["Dewi", "Dewi"],
    [undefined, "Someone or a connected app"],
  ])("asks in English about a change by %s", async (editorName, shownName) => {
    stubServer({ "PUT /eligibility": [refusedFor("eligibility", editorName)] });
    mountAt(2, "en");
    await type(/^Eligibility note/, "My note");

    press("Continue");

    const dialog = await question(`${shownName} just changed this part`);
    expect(
      within(dialog).getByText(
        `${shownName} changed Eligibility at ${CHANGED_TIME}, after you opened this page. ` +
          "What you typed is not saved yet.",
      ),
    ).toBeTruthy();
    for (const name of ["Use the latest version", "Save my version", "Back to the form"]) {
      expect(within(dialog).getByRole("button", { name })).toBeTruthy();
    }
  });

  it("names nobody for a change without an editor", async () => {
    stubServer({ "PUT /eligibility": [refusedFor("eligibility", undefined)] });
    mountAt(2);
    await type(NOTE, "Catatan saya");

    press("Lanjut");

    expect(
      await question("Seseorang atau aplikasi terhubung baru saja mengubah bagian ini"),
    ).toBeTruthy();
  });
});

const readingOf = (proposal: Partial<Record<"competition" | "contacts" | "cabang", unknown>>) =>
  answered({
    proposal: { competition: {}, contacts: [], cabang: [], ...proposal },
    checks: [],
    imageCutOff: false,
    imagesSent: 1,
    leftOutImagePositions: [],
    documentRead: false,
    websiteRead: false,
    websiteSkipReason: null,
  });

const PROPOSED_CONTACT = { name: "Rina", phone: "6281234567890", roleLabel: "Ketua" };
const PROPOSED_CABANG = {
  id: null,
  title: "Cabang Esai",
  registrationEnd: null,
  submissionDeadline: null,
  audience: [],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: null,
  feeBasis: null,
  feeWaves: [],
  prizeTotalAmount: null,
  prizeFirstAmount: null,
  topics: [],
  description: null,
  minimumParticipantEntries: null,
  resultAnnouncement: null,
};

const readAt = (key: string, editedAt: string): Answer =>
  answered({ ...(ANSWERS[key] as object), editedAt });

const pressReader = () => press("Isian AI");
const saveFromReader = async () => {
  await screen.findByText(/^Halaman 1 dari/);
  while (screen.queryByRole("button", { name: "Berikutnya" }) !== null) press("Berikutnya");
  fireEvent.click(await screen.findByRole("button", { name: "Simpan yang dipilih" }));
};

// The draft's cabang fields have shown once the minimum can be typed in.
const seeCabangFields = () => field(/^Minimum peserta/);
type Server = ReturnType<typeof stubServer>;

// The Linimasa has the cabang once the shell's own read of them, the given one, is back.
const seeTimeline = async (server: Server, readNumber: number) => {
  await waitFor(() => expect(server.sent("GET /categories")).toHaveLength(readNumber));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
};

describe("the time the reader panel sends for a part the page has shown", () => {
  it.each([
    ["the cabang fields of step 2", 2],
    ["the Linimasa of step 3", 3],
  ] as const)("is the time of %s, not of the reader's own read", async (_name, shownStep) => {
    const server = stubServer({
      "GET /categories": [
        answered(ANSWERS["GET /categories"]),
        readAt("GET /categories", CHANGED_AT),
      ],
      "POST /reading": [readingOf({ cabang: [PROPOSED_CABANG] })],
    });
    const { goTo } = mountWithReader(shownStep);
    if (shownStep === 2) await seeCabangFields();
    else await seeTimeline(server, 1);

    goTo(1);
    await field(DESCRIPTION);
    pressReader();
    await saveFromReader();

    await waitFor(() => expect(server.sent("PUT /categories")).toHaveLength(1));
    expect(server.sent("PUT /categories")[0]?.seenEditedAt).toBe(READ_AT);
  });

  it("stays the time of the cabang fields after the Linimasa read them again", async () => {
    const server = stubServer({
      "GET /categories": [
        answered(ANSWERS["GET /categories"]),
        readAt("GET /categories", CHANGED_AT),
      ],
      "POST /reading": [readingOf({ cabang: [PROPOSED_CABANG] })],
    });
    const { goTo } = mountWithReader(2);
    await seeCabangFields();

    goTo(3);
    await seeTimeline(server, 2);
    goTo(1);
    await field(DESCRIPTION);
    pressReader();
    await saveFromReader();

    await waitFor(() => expect(server.sent("PUT /categories")).toHaveLength(1));
    expect(server.sent("PUT /categories")[0]?.seenEditedAt).toBe(READ_AT);
  });

  it("is the time of the contacts shown on step 1", async () => {
    const server = stubServer({
      "GET /contacts": [answered(ANSWERS["GET /contacts"]), readAt("GET /contacts", CHANGED_AT)],
      "POST /reading": [readingOf({ contacts: [PROPOSED_CONTACT] })],
    });
    mountWithReader(1);
    await screen.findByDisplayValue("Sari");

    pressReader();
    await saveFromReader();

    await waitFor(() => expect(server.sent("PUT /contacts")).toHaveLength(1));
    expect(server.sent("PUT /contacts")[0]?.seenEditedAt).toBe(READ_AT);
  });

  it("is the time of the refusal once my version of the contacts was saved", async () => {
    const server = stubServer({
      "PUT /contacts": [refusedFor("contacts", "Dewi"), answered(ANSWERS["PUT /contacts"])],
      "POST /reading": [readingOf({ contacts: [PROPOSED_CONTACT] })],
    });
    mountWithReader(1);
    await type(/^Nama(?: \* \(wajib\)| \(wajib\))?$/, "Budi");
    fireEvent.blur(await field(/^Nama(?: \* \(wajib\)| \(wajib\))?$/));
    choose(await question(), "Simpan versi saya");
    await noPopUp();

    pressReader();
    await saveFromReader();

    await waitFor(() => expect(server.sent("PUT /contacts")).toHaveLength(3));
    expect(server.sent("PUT /contacts")[2]?.seenEditedAt).toBe(CHANGED_AT);
  });
});

describe("a main field whose save got no answer", () => {
  const noAnswer: Answer = () => {
    throw new TypeError("Failed to fetch");
  };

  it("is sent when the old text is typed back, and not again once a save confirms it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubServer({ "PATCH ": [noAnswer, answered({})] });
    mountAt(1);
    await type(DESCRIPTION, "Deskripsi baru");
    fireEvent.blur(await field(DESCRIPTION));
    await waitFor(() => expect(server.sent("PATCH ")).toHaveLength(1));

    await type(DESCRIPTION, DRAFT.description);
    await passTime();

    expect(server.sent("PATCH ")[1]).toEqual({
      description: DRAFT.description,
      seenEditedAt: READ_AT,
    });
    fireEvent.blur(await field(DESCRIPTION));
    await passTime();
    expect(server.sent("PATCH ")).toHaveLength(2);
  });

  it("counts a server error as no answer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const serverError: Answer = () => jsonResponse(500, {});
    const server = stubServer({ "PATCH ": [serverError, answered({})] });
    mountAt(1);
    await type(DESCRIPTION, "Deskripsi baru");
    fireEvent.blur(await field(DESCRIPTION));
    await waitFor(() => expect(server.sent("PATCH ")).toHaveLength(1));

    await type(DESCRIPTION, DRAFT.description);
    await passTime();

    expect(server.sent("PATCH ")[1]).toEqual({
      description: DRAFT.description,
      seenEditedAt: READ_AT,
    });
  });

  it("no longer counts as changed once a read confirms it", async () => {
    const server = stubServer({ "PATCH ": [noAnswer, refusedFor("main_fields", "Dewi")] });
    mountAt(1);
    await type(DESCRIPTION, "Deskripsi baru");
    press("Lanjut");
    await waitFor(() => expect(server.sent("PATCH ")).toHaveLength(1));
    await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
    press("Lanjut");
    choose(await question(), "Pakai versi terbaru");
    await waitFor(async () => expect((await field(DESCRIPTION)).value).toBe(DRAFT.description));

    press("Lanjut");

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    expect(server.sent("PATCH ")).toHaveLength(2);
  });
});

const isClosed = (element: Element) => element.matches(":disabled");

describe("the main fields while the read after my version has failed", () => {
  const STORED = {
    editedAt: CHANGED_AGAIN_AT,
    competition: { ...DRAFT, title: "Judul dari Dewi", description: "Deskripsi saya" },
    publishReadiness: READY,
  };

  const failTheReadAfterMyVersion = async () => {
    const server = stubServer({
      "GET ": [answered(ANSWERS["GET "]), () => jsonResponse(500, {}), answered(STORED)],
      "PATCH ": [refusedFor("main_fields", "Dewi"), answered({})],
    });
    const view = mountWithReader(1);
    await type(DESCRIPTION, "Deskripsi saya");
    press("Lanjut");
    choose(await question(), "Simpan versi saya");
    await screen.findByRole("button", { name: "Coba lagi" });
    return { server, ...view };
  };

  it("take no typing and offer a retry that opens them with the stored values", async () => {
    await failTheReadAfterMyVersion();
    expect(isClosed(await field(/^Judul/))).toBe(true);
    expect(isClosed(await field(DESCRIPTION))).toBe(true);

    press("Coba lagi");

    await waitFor(async () => expect((await field(/^Judul/)).value).toBe("Judul dari Dewi"));
    expect(isClosed(await field(/^Judul/))).toBe(false);
    expect(screen.queryByRole("button", { name: "Coba lagi" })).toBeNull();
  });

  it("stay closed on another step, the dates of the Linimasa included", async () => {
    const { goTo } = await failTheReadAfterMyVersion();

    goTo(3);

    const date = await field(/Tanggal dan jam$/);
    expect(isClosed(date)).toBe(true);
    press("Coba lagi");
    await waitFor(async () => expect(isClosed(await field(/Tanggal dan jam$/))).toBe(false));
  });
});

describe("the reader button while a question rests", () => {
  const restTheMainFields = async (overrides: Record<string, Answer[]> = {}) => {
    const server = stubServer({
      "PATCH ": [refusedFor("main_fields", "Dewi"), answered({})],
      "POST /reading": [readingOf({ contacts: [PROPOSED_CONTACT] })],
      ...overrides,
    });
    mountWithReader(1);
    await type(DESCRIPTION, "Deskripsi saya");
    press("Lanjut");
    choose(await question(), "Kembali ke formulir");
    await noPopUp();
    return server;
  };

  it("asks the question again and starts no reading", async () => {
    const server = await restTheMainFields();

    pressReader();

    expect(await question()).toBeTruthy();
    expect(server.sent("POST /reading")).toHaveLength(0);
  });

  it("reads again once the question is answered", async () => {
    const server = await restTheMainFields();
    pressReader();
    choose(await question(), "Simpan versi saya");
    await noPopUp();

    pressReader();

    expect(await screen.findByText(/^Halaman 1 dari/)).toBeTruthy();
    expect(server.sent("POST /reading")).toHaveLength(1);
  });

  it("asks instead of opening the panel when the reading answers after the refusal", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const held = heldAnswer();
    stubServer({
      "PATCH ": [refusedFor("main_fields", "Dewi")],
      "POST /reading": [held.answer],
    });
    mountWithReader(1);
    await field(DESCRIPTION);
    pressReader();
    await type(DESCRIPTION, "Deskripsi saya");
    fireEvent.blur(await field(DESCRIPTION));
    choose(await question(), "Kembali ke formulir");
    await noPopUp();

    const reading = await readingOf({ contacts: [PROPOSED_CONTACT] })();
    await act(async () => {
      held.release(reading);
    });

    expect(await question()).toBeTruthy();
    expect(screen.queryByText(/^Halaman 1 dari/)).toBeNull();
    expect((await field(DESCRIPTION)).value).toBe("Deskripsi saya");
  });
});

describe("a question that arrives while the reader panel is open", () => {
  it("is asked after the panel has saved, and what was typed for it is kept", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const held = heldAnswer();
    const server = stubServer({
      "PATCH ": [held.answer, answered({})],
      "POST /reading": [readingOf({ contacts: [PROPOSED_CONTACT] })],
    });
    mountWithReader(1);
    await type(DESCRIPTION, "Deskripsi saya");
    fireEvent.blur(await field(DESCRIPTION));
    await waitFor(() => expect(server.sent("PATCH ")).toHaveLength(1));
    pressReader();
    await screen.findByText(/^Halaman 1 dari/);
    await act(async () => {
      held.release(await refusedFor("main_fields", "Dewi")());
    });

    await saveFromReader();

    const dialog = await question();
    expect(server.sent("PUT /contacts")).toHaveLength(1);
    expect((await field(DESCRIPTION)).value).toBe("Deskripsi saya");
    choose(dialog, "Simpan versi saya");
    await waitFor(() => expect(server.sent("PATCH ")).toHaveLength(2));
    expect(server.sent("PATCH ")[1]).toEqual({
      description: "Deskripsi saya",
      seenEditedAt: CHANGED_AT,
    });
  });
});

describe("a question about the contacts that arrives while the reader panel is open", () => {
  it("is asked after the panel has saved, and the typed contact is kept", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const held = heldAnswer();
    const server = stubServer({
      "PUT /contacts": [held.answer],
      "POST /reading": [readingOf({ cabang: [PROPOSED_CABANG] })],
    });
    mountWithReader(1);
    await type(/^Nama(?: \* \(wajib\)| \(wajib\))?$/, "Budi");
    fireEvent.blur(await field(/^Nama(?: \* \(wajib\)| \(wajib\))?$/));
    await waitFor(() => expect(server.sent("PUT /contacts")).toHaveLength(1));
    pressReader();
    await screen.findByText(/^Halaman 1 dari/);
    await act(async () => {
      held.release(await refusedFor("contacts", "Dewi")());
    });

    await saveFromReader();

    expect(await question()).toBeTruthy();
    expect(server.sent("PUT /categories")).toHaveLength(1);
    expect((await field(/^Nama(?: \* \(wajib\)| \(wajib\))?$/)).value).toBe("Budi");
  });
});

describe("the saved line while a part rests", () => {
  it("does not say that everything is saved until the question is answered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = stubServer({
      "PATCH /fee": [
        refusedFor("payment_window", "Dewi"),
        refusedFor("payment_window", "Dewi"),
        answered({}),
      ],
    });
    mountAt(4);
    await type(WINDOW, "5");
    fireEvent.blur(await field(WINDOW));
    choose(await question(), "Kembali ke formulir");

    await addPrize("Medali");
    await passTime();

    expect(server.sent("PUT /prizes")).toHaveLength(1);
    expect(screen.queryByText("Tersimpan")).toBeNull();
    press("Lanjut");
    choose(await question(), "Simpan versi saya");
    await noPopUp();
    await type(WINDOW, "6");
    await passTime();
    expect(screen.getByText("Tersimpan")).toBeTruthy();
  });
});

describe("an answered question", () => {
  const refusedForAnotherReason: Answer = () =>
    jsonResponse(409, { error: { code: "no_such_code" } });

  it.each(PART_CASES)(
    "leaves the refusal's time for $part when my version is refused for another reason",
    async ({ part, step, write, edit }) => {
      const server = stubServer({
        [write]: [
          refusedFor(part, "Dewi"),
          refusedForAnotherReason,
          answered(ANSWERS[write] ?? {}),
        ],
      });
      mountAt(step);
      await edit();
      press("Lanjut");
      choose(await question(), "Simpan versi saya");
      await waitFor(() => expect(server.sent(write)).toHaveLength(2));
      await noPopUp();

      press("Lanjut");

      await waitFor(() => expect(server.sent(write)).toHaveLength(3));
      expect(server.sent(write)[2]?.seenEditedAt).toBe(CHANGED_AT);
    },
  );
});

describe("a part while the latest version is read", () => {
  it.each([
    ["cabang", 2, "PUT /categories", "GET /categories", /^Minimum peserta/],
    ["payment_window", 4, "PATCH /fee", "GET /fee", WINDOW],
    ["eligibility", 2, "PUT /eligibility", "GET /eligibility", NOTE],
  ] as const)("takes no typing in %s", async (part, step, write, read, label) => {
    const held = heldAnswer();
    stubServer({
      [write]: [refusedFor(part, "Dewi")],
      [read]: [answered(ANSWERS[read]), held.answer],
    });
    mountAt(step);
    const editCase = PART_CASES.find((each) => each.part === part)!;
    await editCase.edit();
    press("Lanjut");

    choose(await question(), "Pakai versi terbaru");

    await waitFor(() => {
      const input = screen.queryByLabelText(label);
      expect(input === null || isClosed(input)).toBe(true);
    });
    await act(async () => {
      held.release(jsonResponse(200, ANSWERS[read]));
    });
    await waitFor(async () => expect(isClosed(await field(label))).toBe(false));
  });

  it("takes no typing in the stages and no new document", async () => {
    const stages = heldAnswer();
    stubServer({
      "PUT /rounds": [refusedFor("stages", "Dewi")],
      "GET /rounds": [answered(ANSWERS["GET /rounds"]), stages.answer],
    });
    mountAt(3);
    await addStage("Penyisihan");
    press("Lanjut");

    choose(await question(), "Pakai versi terbaru");

    await waitFor(async () => expect(isClosed(await field(/^Nama tahapan/))).toBe(true));
    await act(async () => {
      stages.release(jsonResponse(200, ANSWERS["GET /rounds"]));
    });
  });

  it("offers no new document while the documents are read", async () => {
    const documents = heldAnswer();
    stubServer({
      "PUT /required-documents": [refusedFor("required_documents", "Dewi")],
      "GET /required-documents": [answered(ANSWERS["GET /required-documents"]), documents.answer],
    });
    mountAt(2);
    await addDocument("Kartu pelajar");
    press("Lanjut");

    choose(await question(), "Pakai versi terbaru");

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Tambah dokumen" })).toBeNull(),
    );
    await act(async () => {
      documents.release(jsonResponse(200, ANSWERS["GET /required-documents"]));
    });
    expect(await screen.findByRole("button", { name: "Tambah dokumen" })).toBeTruthy();
  });
});
