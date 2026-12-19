// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HostedReadingPanel } from "@/components/institution/hosted-reading-panel";
import { UIPrimitivesProvider } from "@/components/ui/primitives";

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

type StubOptions = { readingBody?: typeof reading; savedContacts?: (typeof savedContact)[] };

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
  props: { startsOpen?: boolean; isReadOnly?: boolean; currentValues?: typeof CURRENT_VALUES } = {},
) =>
  render(
    <UIPrimitivesProvider>
      <HostedReadingPanel
        competitionId={COMPETITION_ID}
        expectedUserId="user_host"
        isPublished={false}
        startsOpen={props.startsOpen ?? true}
        isReadOnly={props.isReadOnly ?? false}
        currentValues={props.currentValues ?? CURRENT_VALUES}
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

  it("ends the panel with the main Baca button, after the Pilih button and the website field", () => {
    const { container } = mountPanel();

    const controls = [...container.querySelectorAll(".ui-button, input[type='url']")];
    const names = controls.map((control) => control.textContent || control.getAttribute("type"));
    const read = screen.getByRole("button", { name: "Isian AI" });
    expect({ names, variant: read.getAttribute("data-variant") }).toEqual({
      names: ["Pilih", "url", "Isian AI"],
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
