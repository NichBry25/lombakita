// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describePartLoadFailure } from "@/components/institution/competition-editor-parts";
import { HostedReadingPanel } from "@/components/institution/hosted-reading-panel";
import { LanguageProvider } from "@/components/language/language-context";
import { NOTHING_FOUND_MESSAGE } from "@/components/reposts/repost-reading-control";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatRupiah } from "@/lib/finance/payment-display";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { applyHostedReadingChecks } from "@/server/competitions/hosted-reading-checks";
import type { HostedProposal } from "@/server/competitions/hosted-reading-proposal";
import type { ReadingSource } from "@/server/reposts/repost-reading-checks";
import { calendarMonthInWib } from "@/server/reposts/repost-reading-proposal";
import { stubStorageUploads } from "@/test/fake-storage-upload";

const COMPETITION_ID = "comp_1";
const BASE = `/api/v1/competitions/${COMPETITION_ID}`;

const requestLog: string[] = [];
const requestBodies: Record<string, unknown> = {};

const proposal = {
  competition: {
    title: "Olimpiade Sains Contoh",
    locationCity: "Bandung",
    registrationStartAt: "2026-11-30T17:00:00.000Z",
  },
  contacts: [
    { name: "Rina Pratama", phone: "6281234567890", roleLabel: "Ketua" },
    { name: "Budi Santoso", phone: "6281234567891", roleLabel: "Humas" },
  ],
  cabang: [
    {
      id: null,
      title: "Cabang Esai",
      registrationEnd: { date: "2026-12-20", time: null },
      submissionDeadline: { date: "2026-12-28", time: null },
      audience: [],
      mode: "individual",
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeBasis: null,
      feeWaves: [],
      prizeTotalAmount: null,
      prizeFirstAmount: null,
      topics: ["essay"],
      description: null,
      minimumParticipantEntries: null,
      resultAnnouncement: null,
    },
  ],
};

const reading = {
  proposal,
  checks: [],
  imageCutOff: false,
  imagesSent: 1,
  leftOutImagePositions: [],
  documentRead: false,
  websiteRead: false,
  websiteSkipReason: null,
};

const storedCabang = {
  id: "cat_1",
  position: 0,
  title: "Cabang 1",
  registrationEnd: null,
  submissionDeadline: null,
  audience: [],
  mode: null,
  minTeamSize: null,
  maxTeamSize: null,
  feeState: null,
  feeWaves: [],
  topics: [],
  description: null,
  minimumParticipantEntries: null,
  groupLinks: [{ url: "https://chat.whatsapp.com/Tersimpan", description: "Grup lama" }],
  resultAnnouncement: null,
};

const savedContact = {
  id: "ct_1",
  name: "Sari Dewi",
  phone: "6281200000000",
  roleLabel: "Panitia",
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type StubOptions = { readingBody?: unknown; savedContacts?: (typeof savedContact)[] };

const stubFetch = (refusals: Record<string, Response> = {}, options: StubOptions = {}) => {
  const readingBody = options.readingBody ?? reading;
  const savedContacts = options.savedContacts ?? [savedContact];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const entry = `${init?.method ?? "GET"} ${String(input)}`;
      requestLog.push(entry);
      if (init?.body) requestBodies[entry] = JSON.parse(String(init.body));
      const refusal = refusals[entry];
      if (refusal) return refusal;
      if (entry === `POST ${BASE}/reading`) return jsonResponse(200, readingBody);
      if (entry === `GET ${BASE}/categories`) {
        return jsonResponse(200, { categories: [storedCabang], locked: false });
      }
      if (entry === `GET ${BASE}/contacts`) return jsonResponse(200, { contacts: savedContacts });
      if (entry === `PUT ${BASE}/categories`) {
        return jsonResponse(200, { categories: [storedCabang], locked: false });
      }
      if (entry === `PUT ${BASE}/contacts`) return jsonResponse(200, { contacts: [] });
      return jsonResponse(200, { competition: {} });
    }),
  );
};

const CURRENT_VALUES = {
  title: "",
  description: "",
  location: "",
  locationCity: "",
  guidebookUrl: "",
  registrationStartAt: "",
  eventStartAt: "",
  eventEndAt: "",
};

const onSaved = vi.fn();

const mountPanel = (
  props: {
    startsOpen?: boolean;
    isReadOnly?: boolean;
    isPublished?: boolean;
    currentValues?: typeof CURRENT_VALUES;
    mainEditedAt?: string;
  } = {},
) =>
  render(
    <UIPrimitivesProvider>
      <HostedReadingPanel
        competitionId={COMPETITION_ID}
        expectedUserId="user_host"
        isPublished={props.isPublished ?? false}
        startsOpen={props.startsOpen ?? true}
        isReadOnly={props.isReadOnly ?? false}
        currentValues={props.currentValues ?? CURRENT_VALUES}
        mainEditedAt={props.mainEditedAt ?? null}
        onSaved={onSaved}
      />
    </UIPrimitivesProvider>,
  );

// Opens the result pop-up on its first page.
const readFiles = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Isian AI" }));
  await screen.findByText(/^Halaman 1 dari/);
};

const pressNext = () => fireEvent.click(screen.getByRole("button", { name: "Berikutnya" }));

// Pages forward to the last page and presses its Simpan yang dipilih.
const saveFromLastPage = async () => {
  while (screen.queryByRole("button", { name: "Berikutnya" }) !== null) pressNext();
  fireEvent.click(await screen.findByRole("button", { name: "Simpan yang dipilih" }));
};

beforeEach(() => {
  requestLog.length = 0;
  for (const key of Object.keys(requestBodies)) delete requestBodies[key];
  onSaved.mockClear();
  stubFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the hosted reading panel", () => {
  it("shows the Dokumen lomba section with its help in the ⓘ, the website field and Baca", () => {
    mountPanel();

    expect(screen.getByRole("heading", { name: "Dokumen lomba" })).toBeTruthy();
    expect(
      screen.getByText(
        "Unggah poster, lalu tambahkan buku panduan atau tautan situs lomba bila ada. Hasil bacaan hanya usulan dan baru tersimpan setelah Anda memilih dan menyimpannya.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Isian AI" })).toBeTruthy();
    expect(screen.getByLabelText(/Tautan situs lomba/)).toBeTruthy();
  });

  it("ends the panel with the main Baca button, after the Unggah button and the website field", () => {
    const { container } = mountPanel();

    const controls = [...container.querySelectorAll(".ui-button, input[type='url']")];
    const names = controls.map((control) => control.textContent || control.getAttribute("type"));
    const read = screen.getByRole("button", { name: "Isian AI" });
    expect({ names, variant: read.getAttribute("data-variant") }).toEqual({
      names: ["Unggah", "url", "Isian AI"],
      variant: "primary",
    });
  });

  it("puts an info bubble with the AI sentence beside Isian AI", () => {
    mountPanel();

    const hint = screen.getByText("Dokumen yang Anda unggah dibaca dengan AI.");
    const read = screen.getByRole("button", { name: "Isian AI" });
    expect(hint.closest(".record-actions")).toBe(read.closest(".record-actions"));
    expect(hint.closest(".record-actions")).not.toBeNull();
  });

  it("shows its read controls without a fold, whatever the address asks", () => {
    const { container } = mountPanel({ startsOpen: false });

    expect(container.querySelector("details")).toBeNull();
    expect(screen.getByRole("button", { name: "Isian AI" })).toBeTruthy();
  });

  it("cannot start a reading while the competition is frozen or a host check is pending", () => {
    mountPanel({ isReadOnly: true });

    expect((screen.getByRole("button", { name: "Isian AI" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("keeps a read date on one line", async () => {
    const [firstCabang] = proposal.cabang;
    const timedProposal = {
      ...proposal,
      cabang: [{ ...firstCabang, registrationEnd: { date: "2026-12-20", time: "23.59" } }],
    };
    stubFetch({}, { readingBody: { ...reading, proposal: timedProposal } });
    mountPanel();

    await readFiles();
    const rawText = { normalizer: (text: string) => text };
    const competitionDate = screen.getByText(/^\d+\u00a0\S+\u00a0\d{4}$/, rawText);
    pressNext();
    pressNext();
    const registrationEnd = screen.getByText(
      /^\d+\u00a0\S+\u00a0\d{4} pukul\u00a0\d+\.\d+$/,
      rawText,
    );

    const [datePart, timePart] = (registrationEnd.textContent ?? "").split(" pukul");
    expect(competitionDate.textContent).not.toContain(" ");
    expect(datePart).not.toContain(" ");
    expect(timePart).toBe("\u00a023.59");
  });

  it("pages through the three groups after a proposal, each value ticked, and writes nothing yet", async () => {
    mountPanel();

    await readFiles();

    const headingsSeen: string[] = [];
    for (const heading of ["Data lomba", "Kontak panitia", "Cabang Esai"]) {
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
      const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
      expect(boxes.every((box) => box.checked)).toBe(true);
      headingsSeen.push(heading);
      if (screen.queryByRole("button", { name: "Berikutnya" }) !== null) pressNext();
    }
    expect(headingsSeen).toHaveLength(3);
    expect(screen.getByText("Halaman 3 dari 3")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Simpan yang dipilih" })).toBeTruthy();
    expect(requestLog.filter((line) => /^(PATCH|PUT) /.test(line))).toEqual([]);
  });

  it("offers filling the only cabang, chosen by default after the reader button", async () => {
    mountPanel({ startsOpen: true });

    await readFiles();
    pressNext();
    pressNext();

    const fills = screen.getByRole("radio", { name: "Isi cabang yang sudah ada" });
    const adds = screen.getByRole("radio", { name: "Tambahkan sebagai cabang baru" });
    expect(fills.getAttribute("aria-checked")).toBe("true");
    expect(adds.getAttribute("aria-checked")).toBe("false");
  });

  it("saves the competition, then the cabang, then the contacts, leaving out an unticked contact", async () => {
    mountPanel();
    await readFiles();

    pressNext();
    fireEvent.click(screen.getByRole("checkbox", { name: /Budi Santoso/ }));
    await saveFromLastPage();

    expect(await screen.findByText("Kontak tersimpan.")).toBeTruthy();
    expect(screen.getByText("Data lomba tersimpan.")).toBeTruthy();
    expect(screen.getByText("Cabang tersimpan.")).toBeTruthy();
    const writes = requestLog.filter((line) => /^(PATCH|PUT) /.test(line));
    expect(writes).toEqual([`PATCH ${BASE}`, `PUT ${BASE}/categories`, `PUT ${BASE}/contacts`]);
    expect(requestBodies[`PATCH ${BASE}`]).toEqual({
      title: "Olimpiade Sains Contoh",
      locationCity: "Bandung",
      registrationStartAt: "2026-11-30T17:00:00.000Z",
      seenEditedAt: null,
    });
    const contactsSent = requestBodies[`PUT ${BASE}/contacts`] as {
      contacts: { name: string }[];
    };
    expect(contactsSent.contacts.map((contact) => contact.name)).toEqual([
      "Sari Dewi",
      "Rina Pratama",
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("a cabang save sends back the stored group links", async () => {
    mountPanel();
    await readFiles();

    pressNext();
    await saveFromLastPage();

    expect(await screen.findByText("Cabang tersimpan.")).toBeTruthy();
    const cabangSent = requestBodies[`PUT ${BASE}/categories`] as {
      categories: { groupLinks: { url: string | null; description: string | null }[] }[];
    };
    expect(cabangSent.categories[0]?.groupLinks).toEqual([
      { url: "https://chat.whatsapp.com/Tersimpan", description: "Grup lama" },
    ]);
  });

  it("starts a row that would replace a saved value unticked and a row that fills an empty one ticked", async () => {
    mountPanel({ currentValues: { ...CURRENT_VALUES, title: "Lomba Lama" } });

    await readFiles();

    const titleBox = screen.getByRole("checkbox", { name: "Judul" }) as HTMLInputElement;
    const cityBox = screen.getByRole("checkbox", { name: "Kota" }) as HTMLInputElement;
    expect(titleBox.checked).toBe(false);
    expect(cityBox.checked).toBe(true);
    await saveFromLastPage();
    await screen.findByText("Data lomba tersimpan.");
    expect(requestBodies[`PATCH ${BASE}`]).toEqual({
      locationCity: "Bandung",
      registrationStartAt: "2026-11-30T17:00:00.000Z",
      seenEditedAt: null,
    });
  });

  it("skips a ticked contact whose number is already saved and says how many were left out", async () => {
    vi.unstubAllGlobals();
    stubFetch(
      {},
      {
        readingBody: {
          ...reading,
          proposal: {
            ...proposal,
            contacts: [
              { name: "Sari Dewi Lagi", phone: "6281200000000", roleLabel: "Humas" },
              { name: "Rina Pratama", phone: "6281234567890", roleLabel: "Ketua" },
            ],
          },
        },
      },
    );
    mountPanel();
    await readFiles();

    await saveFromLastPage();

    expect(
      await screen.findByText("1 kontak tidak ditambahkan karena sudah ada atau melebihi 10."),
    ).toBeTruthy();
    const contactsSent = requestBodies[`PUT ${BASE}/contacts`] as {
      contacts: { name: string }[];
    };
    expect(contactsSent.contacts.map((contact) => contact.name)).toEqual([
      "Sari Dewi",
      "Rina Pratama",
    ]);
  });

  it("leaves out the ticked contacts that do not fit under ten and writes none when none fits", async () => {
    vi.unstubAllGlobals();
    const tenSaved = Array.from({ length: 10 }, (_, index) => ({
      id: `ct_${index}`,
      name: `Panitia ${index}`,
      phone: `62812000000${index}0`,
      roleLabel: "Panitia",
    }));
    stubFetch({}, { savedContacts: tenSaved });
    mountPanel();
    await readFiles();

    await saveFromLastPage();

    expect(
      await screen.findByText("2 kontak tidak ditambahkan karena sudah ada atau melebihi 10."),
    ).toBeTruthy();
    expect(requestLog.filter((line) => line === `PUT ${BASE}/contacts`)).toEqual([]);
  });

  it("stops at the first refusal and shows that part's refusal text", async () => {
    vi.unstubAllGlobals();
    stubFetch({
      [`PATCH ${BASE}`]: jsonResponse(409, { error: { code: "competition_frozen" } }),
    });
    mountPanel();
    await readFiles();

    await saveFromLastPage();

    await waitFor(() =>
      expect(requestLog.filter((line) => /^(PATCH|PUT) /.test(line))).toEqual([`PATCH ${BASE}`]),
    );
    expect(screen.queryByText("Cabang tersimpan.")).toBeNull();
    expect(screen.queryByText("Kontak tersimpan.")).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
    // The refusal stays in the pop-up, which stays open on its last page.
    expect(screen.getByText("Halaman 3 dari 3")).toBeTruthy();
  });
});

describe("the hosted reading panel beside a colleague", () => {
  const MAIN_READ_AT = "2026-01-05T01:00:00.000Z";
  const CABANG_READ_AT = "2026-01-05T02:00:00.000Z";
  const CONTACTS_READ_AT = "2026-01-05T03:00:00.000Z";
  const CHANGED_AT = "2026-01-05T04:00:00.000Z";

  const cabangRead = (categories: (typeof storedCabang)[]) =>
    jsonResponse(200, { editedAt: CABANG_READ_AT, categories, locked: false });
  const colleagueCabang = { ...storedCabang, id: "cat_2", position: 1, title: "Cabang Dewi" };

  // Each entry answers its list first and then as the usual stub does.
  const stubAnswersOnce = (answers: Record<string, Response[]>) => {
    stubFetch();
    const usualFetch = globalThis.fetch;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const usual = await usualFetch(input, init);
        return answers[`${init?.method ?? "GET"} ${String(input)}`]?.shift() ?? usual;
      }),
    );
  };

  it("sends each part with the time its own read answered", async () => {
    stubAnswersOnce({
      [`GET ${BASE}/categories`]: [cabangRead([storedCabang])],
      [`GET ${BASE}/contacts`]: [
        jsonResponse(200, { editedAt: CONTACTS_READ_AT, contacts: [savedContact] }),
      ],
    });
    mountPanel({ mainEditedAt: MAIN_READ_AT });
    await readFiles();

    await saveFromLastPage();

    await screen.findByText("Kontak tersimpan.");
    expect(requestBodies[`PATCH ${BASE}`]).toMatchObject({ seenEditedAt: MAIN_READ_AT });
    expect(requestBodies[`PUT ${BASE}/categories`]).toMatchObject({
      seenEditedAt: CABANG_READ_AT,
    });
    expect(requestBodies[`PUT ${BASE}/contacts`]).toMatchObject({
      seenEditedAt: CONTACTS_READ_AT,
    });
  });

  it("keeps a cabang a colleague added and starts the next press at the refused part", async () => {
    const withColleagueCabang = () => cabangRead([storedCabang, colleagueCabang]);
    stubAnswersOnce({
      [`GET ${BASE}/categories`]: [
        cabangRead([storedCabang]),
        withColleagueCabang(),
        withColleagueCabang(),
      ],
      [`PUT ${BASE}/categories`]: [
        jsonResponse(409, {
          error: {
            code: "competition_changed_by_other",
            details: { editorName: "Dewi", editedAt: CHANGED_AT, part: "cabang" },
          },
        }),
      ],
    });
    mountPanel();
    await readFiles();

    const sentCabang = () =>
      requestBodies[`PUT ${BASE}/categories`] as
        | { seenEditedAt: string; categories: { title: string }[] }
        | undefined;
    const sentTitles = () => sentCabang()?.categories.map((cabang) => cabang.title);

    await saveFromLastPage();
    await waitFor(() => expect(sentCabang()).toBeDefined());
    expect(sentTitles()).toContain("Cabang Dewi");
    expect(
      await screen.findByText(/^Dewi mengubah Cabang lomba .*setelah Anda membuka halaman ini/),
    ).toBeTruthy();
    expect(requestLog.filter((line) => line === `PUT ${BASE}/contacts`)).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Simpan yang dipilih" }));

    await screen.findByText("Kontak tersimpan.");
    expect(sentCabang()?.seenEditedAt).toBe(CHANGED_AT);
    expect(sentTitles()).toContain("Cabang Dewi");
    expect(requestLog.filter((line) => line === `PATCH ${BASE}`)).toHaveLength(1);
  });

  const colleagueRefusal = () =>
    jsonResponse(409, {
      error: {
        code: "competition_changed_by_other",
        details: { editorName: "Dewi", editedAt: CHANGED_AT, part: "contacts" },
      },
    });
  const otherRefusal = () => jsonResponse(409, { error: { code: "no_such_code" } });
  const writesTo = (entry: string) => requestLog.filter((line) => line === entry);
  const previousPage = () => fireEvent.click(screen.getByRole("button", { name: "Sebelumnya" }));
  const pressSave = () => saveFromLastPage();

  it.each([
    ["a colleague's change", colleagueRefusal],
    ["another reason", otherRefusal],
  ])("sends a saved part again only when its ticks changed, after %s", async (_name, refusal) => {
    stubAnswersOnce({ [`PUT ${BASE}/contacts`]: [refusal()] });
    mountPanel();
    await readFiles();
    fireEvent.click(screen.getByRole("checkbox", { name: "Kota" }));
    await pressSave();
    await waitFor(() => expect(writesTo(`PUT ${BASE}/contacts`)).toHaveLength(1));
    await screen.findByText("Cabang tersimpan.");

    previousPage();
    previousPage();
    fireEvent.click(screen.getByRole("checkbox", { name: "Kota" }));
    await pressSave();

    await screen.findByText("Kontak tersimpan.");
    expect(writesTo(`PATCH ${BASE}`)).toHaveLength(2);
    expect(requestBodies[`PATCH ${BASE}`]).toMatchObject({ locationCity: "Bandung" });
    expect(writesTo(`PUT ${BASE}/categories`)).toHaveLength(1);
  });

  it("changes the cabang it added when that cabang's ticks changed, and adds no second one", async () => {
    const added = { ...storedCabang, id: "cat_new", position: 1, title: "Cabang Esai" };
    const withAdded = () => cabangRead([storedCabang, added]);
    stubAnswersOnce({
      [`GET ${BASE}/categories`]: [
        cabangRead([storedCabang]),
        cabangRead([storedCabang]),
        withAdded(),
      ],
      [`PUT ${BASE}/categories`]: [withAdded(), withAdded()],
      [`PUT ${BASE}/contacts`]: [otherRefusal()],
    });
    mountPanel({ startsOpen: false });
    await readFiles();
    pressNext();
    pressNext();
    const topicBox = () => screen.getByRole("checkbox", { name: "Topik" });
    fireEvent.click(topicBox());
    await pressSave();
    await waitFor(() => expect(writesTo(`PUT ${BASE}/contacts`)).toHaveLength(1));

    fireEvent.click(topicBox());
    await pressSave();

    await screen.findByText("Kontak tersimpan.");
    expect(writesTo(`PUT ${BASE}/categories`)).toHaveLength(2);
    const sent = requestBodies[`PUT ${BASE}/categories`] as {
      categories: { id: string | null; title: string; topics: string[] }[];
    };
    expect(sent.categories.map((cabang) => cabang.id)).toEqual(["cat_1", "cat_new"]);
    expect(sent.categories[1]?.topics).toEqual(["essay"]);
  });

  it("sends the cabang again when only the choice between new and existing changed", async () => {
    stubAnswersOnce({ [`PUT ${BASE}/contacts`]: [otherRefusal()] });
    mountPanel();
    await readFiles();
    await pressSave();
    await waitFor(() => expect(writesTo(`PUT ${BASE}/contacts`)).toHaveLength(1));

    fireEvent.click(screen.getByRole("radio", { name: "Tambahkan sebagai cabang baru" }));
    await pressSave();

    await screen.findByText("Kontak tersimpan.");
    expect(writesTo(`PUT ${BASE}/categories`)).toHaveLength(2);
  });

  it("sends the times the page shows and reads no contacts when it has shown them", async () => {
    stubAnswersOnce({
      [`GET ${BASE}/categories`]: [cabangRead([storedCabang])],
    });
    render(
      <UIPrimitivesProvider>
        <HostedReadingPanel
          competitionId={COMPETITION_ID}
          expectedUserId="user_host"
          isPublished={false}
          startsOpen
          isReadOnly={false}
          currentValues={CURRENT_VALUES}
          mainEditedAt={MAIN_READ_AT}
          cabangEditedAt={null}
          contactsEditedAt={CONTACTS_READ_AT}
          onSaved={onSaved}
        />
      </UIPrimitivesProvider>,
    );
    await readFiles();
    expect(writesTo(`GET ${BASE}/contacts`)).toEqual([]);

    await pressSave();

    await screen.findByText("Kontak tersimpan.");
    expect(requestBodies[`PUT ${BASE}/categories`]).toMatchObject({ seenEditedAt: null });
    expect(requestBodies[`PUT ${BASE}/contacts`]).toMatchObject({
      seenEditedAt: CONTACTS_READ_AT,
    });
  });

  it.each([
    ["categories", "cabang"],
    ["contacts", "contact"],
  ] as const)("does not open when the read of the %s fails", async (path, partKey) => {
    stubAnswersOnce({ [`GET ${BASE}/${path}`]: [jsonResponse(500, {})] });
    mountPanel();

    fireEvent.click(screen.getByRole("button", { name: "Isian AI" }));

    expect(await screen.findByText(describePartLoadFailure(partKey, "id"))).toBeTruthy();
    expect(screen.queryByText(/^Halaman 1 dari/)).toBeNull();
  });
});

describe("the hosted reading panel on an English page", () => {
  const mountEnglishPanel = () =>
    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <HostedReadingPanel
            competitionId={COMPETITION_ID}
            expectedUserId="user_host"
            isPublished={false}
            startsOpen
            isReadOnly={false}
            currentValues={CURRENT_VALUES}
            mainEditedAt={null}
            onSaved={onSaved}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );

  const readFilesInEnglish = async () => {
    fireEvent.click(screen.getByRole("button", { name: "AI Fill" }));
    await screen.findByText(/^Page 1 of/);
  };

  const saveFromLastEnglishPage = async () => {
    while (screen.queryByRole("button", { name: "Next" }) !== null) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
    }
    fireEvent.click(await screen.findByRole("button", { name: "Save selected" }));
  };

  it("names the documents section and its help in English", () => {
    mountEnglishPanel();

    expect(screen.getByRole("heading", { name: "Competition documents" })).toBeTruthy();
    expect(
      screen.getByText(
        "Upload a poster, then add a guidebook or a competition website link if there is one. The reading result is only a suggestion and is saved only after you choose it and save it.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Guidebook and competition website")).toBeTruthy();
  });

  it.each([
    ["categories", "Could not save the competition branches. Try again."],
    ["contacts", "Could not save the contacts. Try again."],
  ])("gives its own English sentence to a refused %s save without one", async (part, sentence) => {
    vi.unstubAllGlobals();
    stubFetch({
      [`PUT ${BASE}/${part}`]: jsonResponse(409, { error: { code: "no_such_code" } }),
    });
    mountEnglishPanel();
    await readFilesInEnglish();

    await saveFromLastEnglishPage();

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it("hands its language to the refusal of a branch save", async () => {
    vi.unstubAllGlobals();
    stubFetch({
      [`PUT ${BASE}/categories`]: jsonResponse(409, {
        error: { code: "competition_organizer_contact_missing" },
      }),
    });
    mountEnglishPanel();
    await readFilesInEnglish();

    await saveFromLastEnglishPage();

    expect(
      await screen.findByText("Add at least one committee contact before you save."),
    ).toBeTruthy();
  });
});

const NOT_STATED_NOTE = "Perlu dicek: tidak disebut di sumber";
const plain = (text: string): string => text.replace(/\s+/g, " ");

// What the hosted reading route answers for a recorded model answer: the proposal and checks come
// from the production check code, with the proposal's checked values left out.
const readingWithChecks = (
  readingChecks: string[],
  sentSources: ReadingSource[],
  baseProposal: unknown = proposal,
) => {
  const answer = { competition_name: "Olimpiade Sains Contoh", reading_checks: readingChecks };
  const today = calendarMonthInWib(new Date());
  const checked = applyHostedReadingChecks(
    answer,
    baseProposal as HostedProposal,
    sentSources,
    today,
  );
  return {
    ...reading,
    proposal: checked.proposal,
    checks: checked.checks,
    imageCutOff: checked.imageCutOff,
  };
};

const FEE_DIFFERS_LINE = "differ | fee | Cabang Esai | poster: 50000 ; document: 45000";
const FEE_LABEL = `${REPOST_CATEGORY_FIELD_LABELS.feeState} · Cabang Esai`;

const stubReadingBody = (readingBody: unknown) => {
  vi.unstubAllGlobals();
  stubFetch({}, { readingBody });
};

describe("the Perlu dicek rows of the hosted reading pop-up", () => {
  it("shows a check row on the first page with the badge and each value, with no checkbox", async () => {
    stubReadingBody(readingWithChecks([FEE_DIFFERS_LINE], ["poster", "document"]));
    mountPanel();

    await readFiles();

    expect(screen.getByText(FEE_LABEL)).toBeTruthy();
    const feeRow = screen.getByText(FEE_LABEL).closest(".repost-reading-row");
    expect(feeRow?.querySelector('.status-badge[data-status="closing"]')?.textContent).toBe(
      "Perlu dicek",
    );
    expect(screen.getByText(plain(`Poster: ${formatRupiah(50000, "IDR")}`))).toBeTruthy();
    expect(screen.getByText(plain(`Dokumen: ${formatRupiah(45000, "IDR")}`))).toBeTruthy();
    const feeCheckbox = () =>
      screen.queryByRole("checkbox", { name: new RegExp(REPOST_CATEGORY_FIELD_LABELS.feeState) });
    expect(feeCheckbox()).toBeNull();
    expect(within(feeRow as HTMLElement).queryByRole("checkbox")).toBeNull();
    while (screen.queryByRole("button", { name: "Berikutnya" }) !== null) {
      pressNext();
      expect(feeCheckbox()).toBeNull();
    }
  });

  it("opens with only Abaikan when the reading holds only checks", async () => {
    const emptyProposal = { competition: {}, contacts: [], cabang: [] };
    stubReadingBody(readingWithChecks(["qr_only | guidebook_link | |"], ["poster"], emptyProposal));
    mountPanel();

    fireEvent.click(screen.getByRole("button", { name: "Isian AI" }));

    expect(
      await screen.findByText("Hanya ada kode QR. Pindai kodenya lalu isi tautannya."),
    ).toBeTruthy();
    expect(screen.getByText(REPOST_FIELD_LABELS.guidebookUrl)).toBeTruthy();
    expect(screen.queryByText(NOT_STATED_NOTE)).toBeNull();
    expect(screen.getByRole("button", { name: "Abaikan" })).toBeTruthy();
    for (const name of ["Simpan yang dipilih", "Berikutnya", "Batal"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByText(/^Halaman/)).toBeNull();
    expect(screen.queryByText(NOTHING_FOUND_MESSAGE)).toBeNull();
  });

  it("shows the nothing-found notice and no pop-up when the reading found nothing", async () => {
    const emptyProposal = { competition: {}, contacts: [], cabang: [] };
    stubReadingBody(readingWithChecks([], ["poster"], emptyProposal));
    mountPanel();

    fireEvent.click(screen.getByRole("button", { name: "Isian AI" }));

    expect(
      await screen.findByText(
        "Tidak ada isian yang bisa diambil dari postingan ini. Isi kolomnya secara manual.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Abaikan" })).toBeNull();
    expect(screen.queryByText(/^Halaman/)).toBeNull();
  });

  it("says the poster looks cut off on the last page", async () => {
    stubReadingBody(readingWithChecks(["cut_off | | |"], ["poster"]));
    mountPanel();
    await readFiles();
    const cutOffLine =
      "Gambar tampak terpotong. Periksa apakah ada bagian poster di unggahan lain.";

    while (screen.queryByRole("button", { name: "Berikutnya" }) !== null) pressNext();

    expect(screen.getByText(cutOffLine)).toBeTruthy();
  });

  it("shows no cabang check row for a published competition", async () => {
    const lines = [
      FEE_DIFFERS_LINE,
      "differ | guidebook_link | | poster: bit.ly/a ; document: bit.ly/b",
    ];
    stubReadingBody(readingWithChecks(lines, ["poster", "document"]));
    mountPanel({ isPublished: true });

    await readFiles();

    const guidebookRow = screen
      .getByText(REPOST_FIELD_LABELS.guidebookUrl)
      .closest(".repost-reading-row");
    expect(guidebookRow?.querySelector(".status-badge")?.textContent).toBe("Perlu dicek");
    expect(screen.queryByText(FEE_LABEL)).toBeNull();
  });
});

describe("the progress of the document sent to the reader", () => {
  const readingButton = () => screen.getByRole("button", { name: "Isian AI" });

  const startReadingWithADocument = async () => {
    let answerReading: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/reading-document-upload-url")
          ? jsonResponse(201, {
              uploadUrl: "https://storage.example.test/put",
              fileKey: "reading/key-1.pdf",
            })
          : new Promise<Response>((resolve) => (answerReading = resolve)),
      ),
    );
    const uploads = stubStorageUploads();
    mountPanel();
    const file = new File(["%PDF-1.4"], "panduan.pdf", { type: "application/pdf" });
    const input = document.querySelector<HTMLInputElement>('input[type="file"][accept*="pdf"]')!;
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(readingButton());
    await waitFor(() => expect(uploads).toHaveLength(1));
    return { upload: uploads[0]!, answerReading: (response: Response) => answerReading(response) };
  };

  it("shows one bar while the document is sent and none while it is read", async () => {
    const { upload, answerReading } = await startReadingWithADocument();

    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    expect(readingButton().getAttribute("aria-busy")).toBe("true");

    act(() => upload.answer(200));

    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
    expect(readingButton().getAttribute("aria-busy")).toBe("true");
    await act(async () => answerReading(jsonResponse(200, reading)));
  });

  it("shows no bar after a refused upload and names the refusal", async () => {
    const { upload } = await startReadingWithADocument();

    act(() => upload.answer(403));

    expect(await screen.findByText("Dokumen gagal diunggah. Coba lagi.")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
