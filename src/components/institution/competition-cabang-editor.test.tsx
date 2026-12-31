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

const SEVERAL_CABANG_GROUP_LINK_HELP =
  "Hanya peserta cabang ini yang melihatnya. Untuk cabang berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.";

const ONLY_CABANG_GROUP_LINK_HELP =
  "Hanya peserta lomba ini yang melihatnya. Untuk lomba berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.";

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
  groupLinks: [],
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
  options: {
    locked?: boolean;
    putAnswer?: () => Response;
    minimumLowerableCategoryIds?: string[];
    prizesAnswer?: () => Response;
  } = {},
) => {
  const calls: Call[] = [];
  const locked = options.locked ?? false;
  const minimumLowerableCategoryIds = options.minimumLowerableCategoryIds;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes("/prizes")) {
        return options.prizesAnswer?.() ?? jsonAnswer({ prizes: [], locked: false });
      }
      if (init?.method === "PUT" && options.putAnswer) return options.putAnswer();
      return jsonAnswer({ categories, locked, minimumLowerableCategoryIds });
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

  it("puts the prize lock reason the prizes editor reports in the info beside Hadiah", async () => {
    const correctionsOnly =
      "Setelah lomba terbit, hadiah hanya bisa ditambah, nominalnya dinaikkan, atau judulnya diperbaiki.";
    stubRoutes(TWO_CABANG, {
      locked: true,
      prizesAnswer: () => jsonAnswer({ prizes: [], locked: true, correctionsOnly: true }),
    });
    await mountEditor();

    await waitFor(() =>
      expect(
        cabangCard(1)
          .getAllByRole("tooltip")
          .some((tooltip) => tooltip.textContent?.includes(correctionsOnly)),
      ).toBe(true),
    );
  });

  it("leaves the focus where it is on the fifth price of a hosted cabang", async () => {
    stubRoutes(TWO_CABANG);
    await mountEditor();
    const card = cabangCard(1);
    const addWave = () => card.getByRole("button", { name: "Tambah gelombang" });
    const amounts = () => card.getAllByLabelText(/^Biaya \(rupiah\) /);
    while (amounts().length < 4) fireEvent.click(addWave());

    addWave().focus();
    fireEvent.click(addWave());

    expect(amounts()).toHaveLength(5);
    expect(amounts()).not.toContain(document.activeElement);
  });

  it("locks the list and the waves of a published competition", async () => {
    stubRoutes(TWO_CABANG, { locked: true });
    await mountEditor();

    const card = cabangCard(1);
    const isDisabled = (element: HTMLElement) =>
      (element as HTMLButtonElement | HTMLInputElement).disabled;
    expect(screen.queryByRole("button", { name: "Tambah cabang lomba" })).toBeNull();
    const tooltipTexts = screen.getAllByRole("tooltip").map((tooltip) => tooltip.textContent);
    expect(
      tooltipTexts.some((text) => text?.includes("Daftar cabang terkunci setelah terbit")),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Hapus cabang 1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus cabang 2" })).toBeNull();
    expect({
      mode: isDisabled(card.getByRole("combobox", { name: /^Individu atau tim/ })),
      free: isDisabled(card.getByRole("radio", { name: "Gratis" })),
      paid: isDisabled(card.getByRole("radio", { name: "Berbayar" })),
      firstAmount: isDisabled(card.getByLabelText(/^Biaya \(rupiah\) 1/)),
      firstEnd: isDisabled(card.getByLabelText(/^Sampai tanggal 1/)),
      secondAmount: isDisabled(card.getByLabelText(/^Biaya \(rupiah\) 2/)),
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
      removeWave: true,
      addWave: true,
      minimum: true,
      title: false,
    });
  });

  describe("the minimum of a published cabang", () => {
    const ONLY_LOWERED = "Minimum peserta hanya bisa diturunkan.";
    const CLOSED_LINE = "Minimum peserta tidak bisa diubah setelah pendaftaran cabang ditutup.";
    const MINIMUM_HINT =
      "Kosongkan bila tidak ada minimum. Satu individu atau satu tim dihitung satu pendaftaran.";

    const minimumInput = (number: number) =>
      cabangCard(number).getByLabelText(/^Minimum peserta/) as HTMLInputElement;

    const typeMinimum = (number: number, value: string): void => {
      fireEvent.change(minimumInput(number), { target: { value } });
    };

    // The closing reason sits in the ⓘ beside the label, which the field points at.
    const closingReasonOf = (number: number): boolean => {
      const ids = minimumInput(number).getAttribute("aria-describedby")?.split(" ") ?? [];
      return ids.some((id) => document.getElementById(id)?.textContent?.includes(CLOSED_LINE));
    };

    const loweringMessageShown = (number: number): boolean =>
      cabangCard(number).queryByText(ONLY_LOWERED) !== null;

    it("keeps the minimum of an open cabang editable and the other one read-only with the closing line", async () => {
      stubRoutes(TWO_CABANG, { locked: true, minimumLowerableCategoryIds: ["cat_1"] });
      await mountEditor();

      expect({
        biologiReadOnly: minimumInput(1).readOnly,
        fisikaReadOnly: minimumInput(2).readOnly,
        closingLineInFisika: closingReasonOf(2),
        closingLineInBiologi: closingReasonOf(1),
      }).toEqual({
        biologiReadOnly: false,
        fisikaReadOnly: true,
        closingLineInFisika: true,
        closingLineInBiologi: false,
      });
    });

    it("shows the lowering message and blocks the save for a raised, emptied or first minimum", async () => {
      stubRoutes(TWO_CABANG, { locked: true, minimumLowerableCategoryIds: ["cat_1"] });
      await mountEditor();

      typeMinimum(1, "6");
      const raised = { message: loweringMessageShown(1), blocksSave: cabangPart().blocksSave };
      typeMinimum(1, "5");
      const unchanged = { message: loweringMessageShown(1), blocksSave: cabangPart().blocksSave };
      typeMinimum(1, "4");
      const lowered = {
        message: loweringMessageShown(1),
        blocksSave: cabangPart().blocksSave,
        isDirty: cabangPart().isDirty,
      };
      typeMinimum(1, "");
      const emptied = { message: loweringMessageShown(1), blocksSave: cabangPart().blocksSave };

      cleanup();
      reportedParts.clear();
      stubRoutes([{ ...BIOLOGI, minimumParticipantEntries: null }, FISIKA], {
        locked: true,
        minimumLowerableCategoryIds: ["cat_1"],
      });
      await mountEditor();
      typeMinimum(1, "2");
      const first = { message: loweringMessageShown(1), blocksSave: cabangPart().blocksSave };

      expect({ raised, unchanged, lowered, emptied, first }).toEqual({
        raised: { message: true, blocksSave: true },
        unchanged: { message: false, blocksSave: false },
        lowered: { message: false, blocksSave: false, isDirty: true },
        emptied: { message: true, blocksSave: true },
        first: { message: true, blocksSave: true },
      });
    });

    it("sends a lowered minimum", async () => {
      const calls = stubRoutes(TWO_CABANG, {
        locked: true,
        minimumLowerableCategoryIds: ["cat_1"],
        putAnswer: () =>
          jsonAnswer({
            categories: [{ ...BIOLOGI, minimumParticipantEntries: 4 }, FISIKA],
            locked: true,
            minimumLowerableCategoryIds: ["cat_1"],
          }),
      });
      await mountEditor();

      typeMinimum(1, "4");
      const result = await saveCabangPart();

      const [put] = putCalls(calls);
      const body = JSON.parse(String(put?.init?.body)) as {
        categories: Array<{ minimumParticipantEntries: number | null }>;
      };
      expect({
        result,
        minimums: body.categories.map((category) => category.minimumParticipantEntries),
      }).toEqual({ result: { ok: true }, minimums: [4, 5] });
    });

    it("takes the stored minimum from the save answer", async () => {
      stubRoutes(TWO_CABANG, {
        locked: true,
        minimumLowerableCategoryIds: ["cat_1"],
        putAnswer: () =>
          jsonAnswer({
            categories: [{ ...BIOLOGI, minimumParticipantEntries: 4 }, FISIKA],
            locked: true,
            minimumLowerableCategoryIds: ["cat_1"],
          }),
      });
      await mountEditor();
      typeMinimum(1, "4");
      await saveCabangPart();

      typeMinimum(1, "5");
      const raised = loweringMessageShown(1);
      typeMinimum(1, "3");
      const lowered = loweringMessageShown(1);

      expect({ raised, lowered }).toEqual({ raised: true, lowered: false });
    });

    it("does not mark a draft", async () => {
      stubRoutes(TWO_CABANG, { locked: false });
      await mountEditor();

      typeMinimum(1, "9");

      expect({
        readOnly: minimumInput(1).readOnly,
        hint: cabangCard(1).queryByText(MINIMUM_HINT) !== null,
        message: loweringMessageShown(1),
        blocksSave: cabangPart().blocksSave,
      }).toEqual({ readOnly: false, hint: true, message: false, blocksSave: false });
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

  it("shows the group link list with the several-cabang help under each cabang", async () => {
    stubRoutes(TWO_CABANG);
    await mountEditor();

    const addButtons = screen.getAllByRole("button", { name: "Tambah tautan grup", hidden: true });
    expect(addButtons).toHaveLength(2);
    expect(screen.getAllByText(SEVERAL_CABANG_GROUP_LINK_HELP)).toHaveLength(2);
    expect(screen.queryByLabelText(/^Tautan grup 1/)).toBeNull();
  });

  it("shows the stored links in their rows", async () => {
    stubRoutes([
      { ...BIOLOGI, groupLinks: [{ url: "https://t.me/stored", description: "Grup lama" }] },
      FISIKA,
    ]);
    await mountEditor();

    const first = cabangCard(1);
    const address = first.getByLabelText(/^Tautan grup 1/) as HTMLInputElement;
    const description = first.getByLabelText(/^Keterangan 1/) as HTMLInputElement;
    const counter = first.getByText("9/80");
    const secondHasRow = cabangCard(2).queryByLabelText(/^Tautan grup 1/) !== null;
    expect({
      address: address.value,
      description: description.value,
      counter: counter.textContent,
      secondHasRow,
    }).toEqual({
      address: "https://t.me/stored",
      description: "Grup lama",
      counter: "9/80",
      secondHasRow: false,
    });
  });

  it("adds, fills and removes rows and sends the list through the categories PUT", async () => {
    const calls = stubRoutes(TWO_CABANG);
    await mountEditor();

    const first = cabangCard(1);
    fireEvent.click(first.getByRole("button", { name: "Tambah tautan grup" }));
    fireEvent.click(first.getByRole("button", { name: "Tambah tautan grup" }));
    fireEvent.change(first.getByLabelText(/^Tautan grup 1/), {
      target: { value: "https://t.me/abc" },
    });
    fireEvent.change(first.getByLabelText(/^Keterangan 1/), { target: { value: "Grup A" } });
    fireEvent.change(first.getByLabelText(/^Tautan grup 2/), {
      target: { value: "https://t.me/def" },
    });
    fireEvent.click(first.getByRole("button", { name: "Hapus tautan grup 1" }));
    const result = await saveCabangPart();

    const [put] = putCalls(calls);
    const body = JSON.parse(String(put?.init?.body)) as {
      categories: Array<{ groupLinks: Array<{ url: string | null; description: string | null }> }>;
    };
    expect({
      result,
      first: body.categories[0]?.groupLinks,
      second: body.categories[1]?.groupLinks,
    }).toEqual({
      result: { ok: true },
      first: [{ url: "https://t.me/def", description: null }],
      second: [],
    });
  });

  it("hides the add button at five links", async () => {
    const fiveLinks = ["a", "b", "c", "d", "e"].map((name) => ({
      url: `https://t.me/${name}`,
      description: null,
    }));
    stubRoutes([{ ...BIOLOGI, groupLinks: fiveLinks }, FISIKA]);
    await mountEditor();

    const first = cabangCard(1);
    const hasAddButtonAtFive = first.queryByRole("button", { name: "Tambah tautan grup" }) !== null;
    fireEvent.click(first.getByRole("button", { name: "Hapus tautan grup 5" }));
    const hasAddButtonAtFour = first.queryByRole("button", { name: "Tambah tautan grup" }) !== null;
    expect({ hasAddButtonAtFive, hasAddButtonAtFour }).toEqual({
      hasAddButtonAtFive: false,
      hasAddButtonAtFour: true,
    });
  });

  it("keeps the list editable on a published competition", async () => {
    const calls = stubRoutes(TWO_CABANG, { locked: true });
    await mountEditor();

    const first = cabangCard(1);
    const addButton = first.getByRole("button", {
      name: "Tambah tautan grup",
    }) as HTMLButtonElement;
    const wasDisabled = addButton.disabled;
    fireEvent.click(addButton);
    fireEvent.change(first.getByLabelText(/^Tautan grup 1/), {
      target: { value: "https://t.me/abc" },
    });
    await saveCabangPart();

    const [put] = putCalls(calls);
    const body = JSON.parse(String(put?.init?.body)) as {
      categories: Array<{ groupLinks: Array<{ url: string | null; description: string | null }> }>;
    };
    expect({ wasDisabled, sent: body.categories[0]?.groupLinks }).toEqual({
      wasDisabled: false,
      sent: [{ url: "https://t.me/abc", description: null }],
    });
  });

  it("marks a link field with the message of a refusal", async () => {
    const message = "Tautan grup harus diawali http:// atau https://.";
    stubRoutes(TWO_CABANG, {
      putAnswer: () =>
        jsonAnswer(
          {
            error: {
              code: "competition_invalid_value",
              message,
              details: { fields: ["categories.0.groupLinks.0.url"] },
            },
          },
          400,
        ),
    });
    await mountEditor();

    const first = cabangCard(1);
    fireEvent.click(first.getByRole("button", { name: "Tambah tautan grup" }));
    fireEvent.change(first.getByLabelText(/^Tautan grup 1/), {
      target: { value: "chat.example/g" },
    });
    const result = await saveCabangPart();

    const field = cabangCard(1).getByLabelText(/^Tautan grup 1/);
    expect(result).toEqual({ ok: false, errorMessage: message });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(cabangCard(1).getByText(message)).toBeTruthy();
  });

  it("counts a description up to 80 characters", async () => {
    stubRoutes(TWO_CABANG);
    await mountEditor();

    const first = cabangCard(1);
    fireEvent.click(first.getByRole("button", { name: "Tambah tautan grup" }));
    const description = first.getByLabelText(/^Keterangan 1/) as HTMLInputElement;
    fireEvent.change(description, { target: { value: "Grup WhatsApp" } });

    expect({
      maxLength: description.maxLength,
      counter: first.getByText("13/80").textContent,
    }).toEqual({ maxLength: 80, counter: "13/80" });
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

  it("shows no Tidak disebut chip and sends no not-stated key", async () => {
    const calls = stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    expect(screen.queryByLabelText("Tidak disebut")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Tidak disebut" })).toBeNull();
    fireEvent.change(
      within(screen.getByRole("group", { name: "Detail lomba" })).getByLabelText(
        /^Minimum peserta/,
      ),
      { target: { value: "7" } },
    );
    await saveCabangPart();

    const [put] = putCalls(calls);
    const body = JSON.parse(String(put?.init?.body)) as {
      categories: Array<Record<string, unknown>>;
    };
    expect(body.categories[0]).toBeDefined();
    expect(body.categories[0]).not.toHaveProperty("audienceNotStated");
    expect(body.categories[0]).not.toHaveProperty("topicsNotStated");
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

  it("shows the one-cabang help", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    expect(screen.getAllByText(ONLY_CABANG_GROUP_LINK_HELP)).toHaveLength(1);
    expect(screen.queryByText(SEVERAL_CABANG_GROUP_LINK_HELP)).toBeNull();
  });
});

describe("unsaved prizes while cabang are added and removed", () => {
  const PRIZE_TITLE = /^Nama hadiah/;

  const prizeRequestsOf = (calls: Call[], categoryId: string) =>
    calls.filter((call) => call.url.endsWith(`/prizes?categoryId=${categoryId}`));

  const typePrizeIn = async (card: ReturnType<typeof within>, title: string) => {
    fireEvent.click(await card.findByRole("button", { name: "Tambah hadiah" }));
    fireEvent.change(card.getByRole("textbox", { name: PRIZE_TITLE }), {
      target: { value: title },
    });
  };

  const prizeTitleIn = (card: ReturnType<typeof within>): string =>
    (card.getByRole("textbox", { name: PRIZE_TITLE }) as HTMLInputElement).value;

  const onlyCard = () => within(screen.getByRole("group", { name: "Detail lomba" }));

  it("draws one cabang with no tab row, no tab role and no cabang title", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.queryByRole("heading", { level: 3 })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Hapus cabang/ })).toBeNull();
  });

  it("keeps an unsaved prize when a second cabang is added", async () => {
    const calls = stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");
    await typePrizeIn(onlyCard(), "Medali Emas");

    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang lomba" }));

    expect(prizeTitleIn(cabangCard(1))).toBe("Medali Emas");
    expect(reportedParts.get("prizes:cat_1")?.isDirty).toBe(true);
    expect(prizeRequestsOf(calls, "cat_1")).toHaveLength(1);
  });

  it("keeps an unsaved prize when the second cabang is removed again", async () => {
    const calls = stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");
    await typePrizeIn(onlyCard(), "Medali Emas");
    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang lomba" }));

    fireEvent.click(cabangCard(2).getByRole("button", { name: "Hapus cabang 2" }));

    expect(prizeTitleIn(onlyCard())).toBe("Medali Emas");
    expect(reportedParts.get("prizes:cat_1")?.isDirty).toBe(true);
    expect(prizeRequestsOf(calls, "cat_1")).toHaveLength(1);
  });

  it("keeps the unsaved prize of the second cabang when the first is removed", async () => {
    const calls = stubRoutes(TWO_CABANG);
    await mountEditor();
    await typePrizeIn(cabangCard(2), "Medali Perak");

    fireEvent.click(cabangCard(1).getByRole("button", { name: "Hapus cabang 1" }));

    expect(prizeTitleIn(onlyCard())).toBe("Medali Perak");
    expect(reportedParts.get("prizes:cat_2")?.isDirty).toBe(true);
    expect(reportedParts.has("prizes:cat_1")).toBe(false);
    expect(prizeRequestsOf(calls, "cat_2")).toHaveLength(1);
  });
});
