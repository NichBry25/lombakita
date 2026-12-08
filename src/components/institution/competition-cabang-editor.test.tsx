// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  CompetitionEditorPartsContext,
  CompetitionTitleContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "@/components/institution/competition-editor-parts";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import { CompetitionCabangEditor } from "./competition-cabang-editor";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/institution/inst/competitions/comp/edit",
  useSearchParams: () => new URLSearchParams(),
}));

const COMPETITION_ID = "comp_1";
const CATEGORIES_URL = `/api/v1/competitions/${COMPETITION_ID}/categories`;

const BIOLOGI: HostedCategoryResponse = {
  id: "cat_1",
  position: 0,
  title: "Biologi",
  registrationEnd: { date: "2027-03-10", time: null },
  submissionDeadline: { date: "2027-03-24", time: "17:00" },
  audience: ["umum"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 3,
  feeState: "stated",
  feeWaves: [
    { amount: 50000, endsOn: "2027-03-01" },
    { amount: 75000, endsOn: null },
  ],
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: 5,
  resultAnnouncement: { date: "2027-03-27", time: null },
};

const FISIKA: HostedCategoryResponse = {
  ...BIOLOGI,
  id: "cat_2",
  position: 1,
  title: "Fisika",
  feeState: "free",
  feeWaves: [],
};

const TWO_CABANG = [BIOLOGI, FISIKA];

const reportedParts = new Map<string, CompetitionEditorPart>();

const reportPart: ReportCompetitionEditorPart = (key, part) => {
  if (part === null) reportedParts.delete(key);
  else reportedParts.set(key, part);
};

const jsonAnswer = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

type Call = { url: string; init: RequestInit | undefined };

// Serves the categories GET, the categories PUT and every prize GET by URL.
const stubRoutes = (
  categories: HostedCategoryResponse[],
  options: { locked?: boolean; putAnswer?: () => Response } = {},
) => {
  const calls: Call[] = [];
  const locked = options.locked ?? false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/prizes")) return jsonAnswer({ prizes: [], locked: false });
      if (init?.method === "PUT") {
        return options.putAnswer ? options.putAnswer() : jsonAnswer({ categories, locked });
      }
      return jsonAnswer({ categories, locked });
    }),
  );
  return calls;
};

const COMPETITION_TITLE = "Olimpiade Sains Nasional";

const mountEditor = async (expectedUserId = "user_owner", firstCardName = "Cabang 1") => {
  render(
    <UIPrimitivesProvider>
      <CompetitionEditorPartsContext.Provider value={reportPart}>
        <CompetitionTitleContext.Provider value={COMPETITION_TITLE}>
          <CompetitionCabangEditor competitionId={COMPETITION_ID} expectedUserId={expectedUserId} />
        </CompetitionTitleContext.Provider>
      </CompetitionEditorPartsContext.Provider>
    </UIPrimitivesProvider>,
  );
  if (firstCardName === "Detail lomba") {
    await screen.findByRole("group", { name: "Detail lomba" });
    return;
  }
  await screen.findAllByRole("tab");
};

// Several cabang sit in tabs, so a cabang's fields are read after its tab is opened.
const cabangCard = (number: number) => {
  const tab = screen.getAllByRole("tab")[number - 1];
  if (!tab) throw new Error(`no tab for cabang ${number}`);
  fireEvent.click(tab);
  return within(screen.getByRole("group", { name: `Cabang ${number}` }));
};

const cabangPart = (): CompetitionEditorPart => {
  const part = reportedParts.get("cabang");
  if (!part) throw new Error("the cabang editor reported no part");
  return part;
};

const saveCabangPart = async (): Promise<CompetitionPartSaveResult> => {
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await cabangPart().save();
  });
  if (!result) throw new Error("the save returned nothing");
  return result;
};

const putCalls = (calls: Call[]) => calls.filter((call) => call.init?.method === "PUT");

beforeEach(() => {
  reportedParts.clear();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the hosted cabang editor", () => {
  it("shows the hosted cabang card without the repost-only fields", async () => {
    stubRoutes(TWO_CABANG);
    await mountEditor();

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Biologi", "Fisika"]);
    expect(screen.queryByRole("button", { name: "Naikkan cabang 1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Turunkan cabang 1" })).toBeNull();
    expect(screen.queryByLabelText(/^Biaya dihitung/)).toBeNull();
    expect(screen.queryByLabelText(/^Total hadiah \(rupiah\)/)).toBeNull();
    expect(screen.queryByLabelText(/^Hadiah juara 1 \(rupiah\)/)).toBeNull();
    for (const number of [1, 2]) {
      const card = cabangCard(number);
      expect(card.getAllByRole("radio").map((choice) => choice.textContent)).toEqual([
        "Gratis",
        "Berbayar",
      ]);
      expect(card.getByLabelText(/^Minimum peserta/)).toBeTruthy();
      expect(card.getByLabelText(/^Pengumuman hasil/)).toBeTruthy();
      expect(card.getByLabelText(/^Jam pengumuman/)).toBeTruthy();
      expect(card.getByText("Hadiah")).toBeTruthy();
    }
    expect(screen.getByRole("heading", { name: "Cabang lomba" })).toBeTruthy();
    expect(screen.getByText("2/20")).toBeTruthy();
    expect(
      screen.getByText(
        "Satu cabang untuk setiap lomba yang diikuti peserta. Daftar cabang terkunci setelah lomba tayang.",
      ),
    ).toBeTruthy();
  });

  it("saves the list through the categories route as the signed-in user", async () => {
    const renamed = { ...FISIKA, title: "Fisika Terapan" };
    const calls = stubRoutes(TWO_CABANG, {
      putAnswer: () => jsonAnswer({ categories: [BIOLOGI, renamed], locked: false }),
    });
    await mountEditor("user_owner");

    fireEvent.change(cabangCard(2).getByLabelText(/^Nama cabang/), {
      target: { value: "Fisika Terapan" },
    });
    const dirtyAfterTyping = cabangPart().isDirty;
    const result = await saveCabangPart();

    const puts = putCalls(calls);
    const [put] = puts;
    const body = JSON.parse(String(put?.init?.body)) as {
      categories: Array<{ id: string; title: string }>;
    };
    const headers = new Headers(put?.init?.headers);
    expect({
      dirtyAfterTyping,
      result,
      putCount: puts.length,
      url: put?.url,
      expectedUser: headers.get("X-Expected-User-Id"),
      contentType: headers.get("content-type"),
      secondTitle: body.categories[1]?.title,
      secondId: body.categories[1]?.id,
      dirtyAfterSave: cabangPart().isDirty,
    }).toEqual({
      dirtyAfterTyping: true,
      result: { ok: true },
      putCount: 1,
      url: CATEGORIES_URL,
      expectedUser: "user_owner",
      contentType: "application/json",
      secondTitle: "Fisika Terapan",
      secondId: "cat_2",
      dirtyAfterSave: false,
    });
  });

  it("marks the field a refusal names and returns its message", async () => {
    const message = "Tanggal akhir gelombang harus sebelum tanggal penutupan pendaftaran cabang.";
    stubRoutes(TWO_CABANG, {
      putAnswer: () =>
        jsonAnswer(
          {
            error: {
              code: "competition_invalid_value",
              message,
              details: { fields: ["categories.0.feeWaves.0.endsOn"] },
            },
          },
          400,
        ),
    });
    await mountEditor();

    fireEvent.change(cabangCard(1).getByLabelText(/^Nama cabang/), {
      target: { value: "Biologi Dasar" },
    });
    const result = await saveCabangPart();

    const field = cabangCard(1).getByLabelText(/^Sampai tanggal 1/);
    expect(result).toEqual({ ok: false, errorMessage: message });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(cabangCard(1).getByText(message)).toBeTruthy();
    expect(document.querySelector("[data-toast-type]")).toBeNull();
  });

  it("shows the Indonesian message of a close that is not after today and no English text", async () => {
    const message = "Tanggal tutup pendaftaran harus setelah hari ini.";
    stubRoutes(TWO_CABANG, {
      putAnswer: () =>
        jsonAnswer(
          {
            error: {
              code: "competition_invalid_value",
              message,
              details: { fields: ["categories.0.registrationEnd"] },
            },
          },
          400,
        ),
    });
    await mountEditor();

    fireEvent.change(cabangCard(1).getByLabelText(/^Nama cabang/), {
      target: { value: "Biologi Dasar" },
    });
    const result = await saveCabangPart();

    expect(result).toEqual({ ok: false, errorMessage: message });
    expect(cabangCard(1).getByText(message)).toBeTruthy();
    expect(screen.queryByText(/must be in the future/)).toBeNull();
  });

  it("locks the list and the waves of a published competition", async () => {
    stubRoutes(TWO_CABANG, { locked: true });
    await mountEditor();

    const card = cabangCard(1);
    const isDisabled = (element: HTMLElement) =>
      (element as HTMLButtonElement | HTMLInputElement).disabled;
    expect(screen.queryByRole("button", { name: "Tambah cabang lomba" })).toBeNull();
    expect(screen.getByText("Daftar cabang terkunci setelah terbit")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Hapus cabang 1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus cabang 2" })).toBeNull();
    expect({
      mode: isDisabled(card.getByRole("combobox", { name: /^Individu atau tim/ })),
      free: isDisabled(card.getByRole("radio", { name: "Gratis" })),
      paid: isDisabled(card.getByRole("radio", { name: "Berbayar" })),
      firstAmount: isDisabled(card.getByLabelText(/^Biaya \(rupiah\) 1/)),
      firstEnd: isDisabled(card.getByLabelText(/^Sampai tanggal 1/)),
      secondAmount: isDisabled(card.getByLabelText(/^Biaya \(rupiah\) 2/)),
      untilClose: isDisabled(card.getByRole("checkbox", { name: "sampai pendaftaran ditutup" })),
      removeWave: isDisabled(card.getByRole("button", { name: "Hapus gelombang 1" })),
      addWave: isDisabled(card.getByRole("button", { name: "Tambah gelombang" })),
      minimum: (card.getByLabelText(/^Minimum peserta/) as HTMLInputElement).readOnly,
      title: isDisabled(card.getByLabelText(/^Nama cabang/)),
    }).toEqual({
      mode: true,
      free: true,
      paid: true,
      firstAmount: true,
      firstEnd: true,
      secondAmount: true,
      untilClose: true,
      removeWave: true,
      addWave: true,
      minimum: true,
      title: false,
    });
  });

  it("shows the prizes of a stored cabang and asks a new one to be saved first", async () => {
    const calls = stubRoutes(TWO_CABANG);
    await mountEditor();

    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang lomba" }));

    const prizeUrls = calls.map((call) => call.url).filter((url) => url.includes("/prizes"));
    const newCard = cabangCard(3);
    expect(prizeUrls).toContain(`/api/v1/competitions/${COMPETITION_ID}/prizes?categoryId=cat_1`);
    expect(prizeUrls).toContain(`/api/v1/competitions/${COMPETITION_ID}/prizes?categoryId=cat_2`);
    expect(newCard.getByText("Simpan cabang ini dulu untuk mengisi hadiahnya.")).toBeTruthy();
    expect(screen.getAllByRole("tab")[2]?.getAttribute("aria-selected")).toBe("true");
    expect(cabangPart().label).toBe("Cabang lomba");
    expect(reportedParts.has("cabang")).toBe(true);
  });
});

describe("the hosted cabang editor with one cabang", () => {
  it("reads as the competition's own details with no cabang word but the add button", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    const card = within(screen.getByRole("group", { name: "Detail lomba" }));
    expect(screen.queryByRole("heading", { name: "Cabang lomba" })).toBeNull();
    expect(screen.queryByText(/^Satu cabang untuk setiap lomba/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Cabang 1" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Cabang 1" })).toBeNull();
    expect(screen.queryByLabelText(/^Nama cabang/)).toBeNull();
    expect(screen.queryByLabelText(/^Deskripsi cabang/)).toBeNull();
    expect(screen.getByRole("heading", { name: "Detail lomba" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(card.getByLabelText(/^Deskripsi/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tambah cabang lomba" })).toBeTruthy();
    await waitFor(() => expect(cabangPart().label).toBe("Detail lomba"));
  });

  it("labels the prizes as Hadiah and asks to save the details first for an unsaved cabang", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    await waitFor(() => expect(reportedParts.get("prizes:cat_1")?.label).toBe("Hadiah"));

    cleanup();
    reportedParts.clear();
    stubRoutes([]);
    render(
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionCabangEditor competitionId={COMPETITION_ID} expectedUserId="user_owner" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Tambah cabang lomba" }));

    const card = within(screen.getByRole("group", { name: "Detail lomba" }));
    expect(card.getByText("Simpan detail lomba dulu untuk mengisi hadiahnya.")).toBeTruthy();
    expect(screen.queryByText("Simpan cabang ini dulu untuk mengisi hadiahnya.")).toBeNull();
  });

  it("sends the competition's title as the cabang title when it saves", async () => {
    const calls = stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    fireEvent.change(
      within(screen.getByRole("group", { name: "Detail lomba" })).getByLabelText(
        /^Minimum peserta/,
      ),
      { target: { value: "7" } },
    );
    const result = await saveCabangPart();

    const [put] = putCalls(calls);
    const body = JSON.parse(String(put?.init?.body)) as {
      categories: Array<{ id: string; title: string }>;
    };
    expect({
      result,
      sentTitle: body.categories[0]?.title,
      sentId: body.categories[0]?.id,
    }).toEqual({ result: { ok: true }, sentTitle: COMPETITION_TITLE, sentId: "cat_1" });
  });

  it("shows both cards with the first named as the competition when a second cabang is added", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang lomba" }));

    expect(screen.getByRole("heading", { name: "Cabang lomba" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Detail lomba" })).toBeNull();
    expect((cabangCard(1).getByLabelText(/^Nama cabang/) as HTMLInputElement).value).toBe(
      COMPETITION_TITLE,
    );
    expect((cabangCard(2).getByLabelText(/^Nama cabang/) as HTMLInputElement).value).toBe("");
    expect(cabangCard(1).getByLabelText(/^Deskripsi/)).toBeTruthy();
    expect(cabangPart().label).toBe("Cabang lomba");
  });
});
