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

const stubFetch = (refusals: Record<string, Response> = {}) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const entry = `${init?.method ?? "GET"} ${String(input)}`;
      requestLog.push(entry);
      if (init?.body) requestBodies[entry] = JSON.parse(String(init.body));
      const refusal = refusals[entry];
      if (refusal) return refusal;
      if (entry === `POST ${BASE}/reading`) return jsonResponse(200, reading);
      if (entry === `GET ${BASE}/categories`) {
        return jsonResponse(200, { categories: [storedCabang], locked: false });
      }
      if (entry === `GET ${BASE}/contacts`) return jsonResponse(200, { contacts: [savedContact] });
      if (entry === `PUT ${BASE}/categories`) {
        return jsonResponse(200, { categories: [storedCabang], locked: false });
      }
      if (entry === `PUT ${BASE}/contacts`) return jsonResponse(200, { contacts: [] });
      return jsonResponse(200, { competition: {} });
    }),
  );
};

const CURRENT_VALUES = {
  title: "Lomba Baru",
  description: "",
  location: "",
  locationCity: "",
  guidebookUrl: "",
  registrationStartAt: "",
  eventStartAt: "",
  eventEndAt: "",
};

const onSaved = vi.fn();

const mountPanel = (props: { startsOpen?: boolean; isReadOnly?: boolean } = {}) =>
  render(
    <UIPrimitivesProvider>
      <HostedReadingPanel
        competitionId={COMPETITION_ID}
        expectedUserId="user_host"
        isPublished={false}
        startsOpen={props.startsOpen ?? true}
        isReadOnly={props.isReadOnly ?? false}
        currentValues={CURRENT_VALUES}
        onSaved={onSaved}
      />
    </UIPrimitivesProvider>,
  );

const readFiles = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Baca dan isi" }));
  await screen.findByRole("button", { name: "Simpan yang dipilih" });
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
  it("shows the help line, the website field and Baca dan isi", () => {
    mountPanel();

    expect(
      screen.getByText(
        "Unggah poster di atas, lalu tambahkan buku panduan atau tautan situs lomba bila ada. Hasil bacaan hanya usulan dan baru tersimpan setelah Anda memilih dan menyimpannya.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Baca dan isi" })).toBeTruthy();
    expect(screen.getByLabelText(/Tautan situs lomba/)).toBeTruthy();
  });

  it("opens collapsed unless the address asks for it open", () => {
    const { container, unmount } = mountPanel({ startsOpen: false });
    expect(container.querySelector("details")?.open).toBe(false);
    unmount();

    const opened = mountPanel({ startsOpen: true });
    expect(opened.container.querySelector("details")?.open).toBe(true);
  });

  it("cannot start a reading while the competition is frozen or a host check is pending", () => {
    mountPanel({ isReadOnly: true });

    expect(
      (screen.getByRole("button", { name: "Baca dan isi" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("lists the three groups after a proposal, each value ticked, and writes nothing yet", async () => {
    mountPanel();

    await readFiles();

    expect(screen.getByRole("heading", { name: "Data lomba" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Kontak panitia" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Cabang Esai" })).toBeTruthy();
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.length).toBeGreaterThan(0);
    expect(boxes.every((box) => box.checked)).toBe(true);
    expect(requestLog.filter((line) => /^(PATCH|PUT) /.test(line))).toEqual([]);
  });

  it("offers filling the only cabang, chosen by default after the reader button", async () => {
    mountPanel({ startsOpen: true });

    await readFiles();

    const fills = screen.getByRole("radio", { name: "Isi cabang yang sudah ada" });
    const adds = screen.getByRole("radio", { name: "Tambahkan sebagai cabang baru" });
    expect(fills.getAttribute("aria-checked")).toBe("true");
    expect(adds.getAttribute("aria-checked")).toBe("false");
  });

  it("saves the competition, then the cabang, then the contacts, leaving out an unticked contact", async () => {
    mountPanel();
    await readFiles();

    fireEvent.click(screen.getByRole("checkbox", { name: /Budi Santoso/ }));
    fireEvent.click(screen.getByRole("button", { name: "Simpan yang dipilih" }));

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

  it("stops at the first refusal and shows that part's refusal text", async () => {
    vi.unstubAllGlobals();
    stubFetch({
      [`PATCH ${BASE}`]: jsonResponse(409, { error: { code: "competition_frozen" } }),
    });
    mountPanel();
    await readFiles();

    fireEvent.click(screen.getByRole("button", { name: "Simpan yang dipilih" }));

    await waitFor(() =>
      expect(requestLog.filter((line) => /^(PATCH|PUT) /.test(line))).toEqual([`PATCH ${BASE}`]),
    );
    expect(screen.queryByText("Cabang tersimpan.")).toBeNull();
    expect(screen.queryByText("Kontak tersimpan.")).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
