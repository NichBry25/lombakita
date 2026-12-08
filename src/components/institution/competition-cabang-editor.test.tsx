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

const SEVERAL_CABANG_GROUP_LINK_HELP =
  "Hanya peserta cabang ini yang melihatnya. Untuk cabang berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan.";

const ONLY_CABANG_GROUP_LINK_HELP =
  "Hanya peserta lomba ini yang melihatnya. Untuk lomba berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan.";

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
  groupLink: null,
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
      if (url.includes("/prizes")) return jsonAnswer({ prizes: [], locked: false });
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
  await screen.findByRole("article", { name: firstCardName });
};

const cabangCard = (number: number) =>
  within(screen.getByRole("article", { name: `Cabang ${number}` }));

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

    expect(screen.getByRole("article", { name: "Cabang 2" })).toBeTruthy();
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
      expect(card.getByLabelText(/^Tanggal pengumuman hasil/)).toBeTruthy();
      expect(card.getByLabelText(/^Jam pengumuman/)).toBeTruthy();
      expect(card.getByRole("heading", { name: "Hadiah" })).toBeTruthy();
    }
    expect(
      screen.getByText(
        "Satu cabang untuk setiap lomba yang diikuti peserta, sebanyak-banyaknya 20. Daftar cabang terkunci setelah lomba tayang.",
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
    expect(screen.queryByRole("button", { name: "Tambah cabang" })).toBeNull();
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
      minimum: isDisabled(card.getByLabelText(/^Minimum peserta/)),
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

  describe("the minimum of a published cabang", () => {
    const ONLY_LOWERED = "Minimum peserta hanya bisa diturunkan.";
    const CLOSED_LINE = "Minimum peserta tidak bisa diubah setelah pendaftaran cabang ditutup.";
    const DRAFT_HELP =
      "Kosongkan bila tidak ada minimum. Satu peserta individu atau satu tim dihitung satu pendaftaran.";

    const minimumInput = (number: number) =>
      cabangCard(number).getByLabelText(/^Minimum peserta/) as HTMLInputElement;

    const typeMinimum = (number: number, value: string): void => {
      fireEvent.change(minimumInput(number), { target: { value } });
    };

    const loweringMessageShown = (number: number): boolean =>
      cabangCard(number).queryByText(ONLY_LOWERED) !== null;

    it("keeps the minimum of an open cabang editable and the other one disabled with the closing line", async () => {
      stubRoutes(TWO_CABANG, { locked: true, minimumLowerableCategoryIds: ["cat_1"] });
      await mountEditor();

      expect({
        biologiDisabled: minimumInput(1).disabled,
        fisikaDisabled: minimumInput(2).disabled,
        closingLineInFisika: cabangCard(2).queryByText(CLOSED_LINE) !== null,
        closingLineInBiologi: cabangCard(1).queryByText(CLOSED_LINE) !== null,
      }).toEqual({
        biologiDisabled: false,
        fisikaDisabled: true,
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
        disabled: minimumInput(1).disabled,
        help: cabangCard(1).queryByText(DRAFT_HELP) !== null,
        message: loweringMessageShown(1),
        blocksSave: cabangPart().blocksSave,
      }).toEqual({ disabled: false, help: true, message: false, blocksSave: false });
    });
  });

  it("shows the prizes of a stored cabang and asks a new one to be saved first", async () => {
    const calls = stubRoutes(TWO_CABANG);
    await mountEditor();

    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang" }));

    const prizeUrls = calls.map((call) => call.url).filter((url) => url.includes("/prizes"));
    const newCard = cabangCard(3);
    expect(prizeUrls).toContain(`/api/v1/competitions/${COMPETITION_ID}/prizes?categoryId=cat_1`);
    expect(prizeUrls).toContain(`/api/v1/competitions/${COMPETITION_ID}/prizes?categoryId=cat_2`);
    expect(newCard.getByText("Simpan cabang ini dulu untuk mengisi hadiahnya.")).toBeTruthy();
    expect(newCard.queryByRole("heading", { name: "Hadiah" })).toBeNull();
    expect(cabangPart().label).toBe("Cabang lomba");
    expect(reportedParts.has("cabang")).toBe(true);
  });

  it("shows the group link field with the several-cabang help under each cabang", async () => {
    stubRoutes(TWO_CABANG);
    await mountEditor();

    const inputs = screen.getAllByLabelText(/^Tautan grup peserta/) as HTMLInputElement[];
    expect(inputs.map((input) => input.type)).toEqual(["url", "url"]);
    expect(screen.getAllByText(SEVERAL_CABANG_GROUP_LINK_HELP)).toHaveLength(2);
  });

  it("shows the stored link in the field", async () => {
    stubRoutes([{ ...BIOLOGI, groupLink: "https://t.me/stored" }, FISIKA]);
    await mountEditor();

    const first = cabangCard(1).getByLabelText(/^Tautan grup peserta/) as HTMLInputElement;
    const second = cabangCard(2).getByLabelText(/^Tautan grup peserta/) as HTMLInputElement;
    expect({ first: first.value, second: second.value }).toEqual({
      first: "https://t.me/stored",
      second: "",
    });
  });

  it("sends the typed link through the categories PUT", async () => {
    const calls = stubRoutes(TWO_CABANG);
    await mountEditor();

    fireEvent.change(cabangCard(1).getByLabelText(/^Tautan grup peserta/), {
      target: { value: "https://t.me/abc" },
    });
    const result = await saveCabangPart();

    const [put] = putCalls(calls);
    const body = JSON.parse(String(put?.init?.body)) as {
      categories: Array<{ groupLink: string | null }>;
    };
    expect({
      result,
      first: body.categories[0]?.groupLink,
      second: body.categories[1]?.groupLink,
    }).toEqual({ result: { ok: true }, first: "https://t.me/abc", second: null });
  });

  it("keeps the field editable on a published competition", async () => {
    const calls = stubRoutes(TWO_CABANG, { locked: true });
    await mountEditor();

    const input = cabangCard(1).getByLabelText(/^Tautan grup peserta/) as HTMLInputElement;
    const wasDisabled = input.disabled;
    fireEvent.change(input, { target: { value: "https://t.me/abc" } });
    await saveCabangPart();

    const [put] = putCalls(calls);
    const body = JSON.parse(String(put?.init?.body)) as {
      categories: Array<{ groupLink: string | null }>;
    };
    expect({ wasDisabled, sent: body.categories[0]?.groupLink }).toEqual({
      wasDisabled: false,
      sent: "https://t.me/abc",
    });
  });

  it("marks the group link field with the message of a refusal", async () => {
    const message = "Tautan grup peserta harus diawali http:// atau https://.";
    stubRoutes(TWO_CABANG, {
      putAnswer: () =>
        jsonAnswer(
          {
            error: {
              code: "competition_invalid_value",
              message,
              details: { fields: ["categories.0.groupLink"] },
            },
          },
          400,
        ),
    });
    await mountEditor();

    fireEvent.change(cabangCard(1).getByLabelText(/^Tautan grup peserta/), {
      target: { value: "chat.example/g" },
    });
    const result = await saveCabangPart();

    const field = cabangCard(1).getByLabelText(/^Tautan grup peserta/);
    expect(result).toEqual({ ok: false, errorMessage: message });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(cabangCard(1).getByText(message)).toBeTruthy();
  });
});

describe("the hosted cabang editor with one cabang", () => {
  it("reads as the competition's own details with no cabang word but the add button", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    const card = within(screen.getByRole("article", { name: "Detail lomba" }));
    expect(screen.queryByRole("heading", { name: "Cabang lomba" })).toBeNull();
    expect(screen.queryByText(/^Satu cabang untuk setiap lomba/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Cabang 1" })).toBeNull();
    expect(screen.queryByRole("article", { name: "Cabang 1" })).toBeNull();
    expect(screen.queryByLabelText(/^Nama cabang/)).toBeNull();
    expect(screen.queryByLabelText(/^Deskripsi cabang/)).toBeNull();
    expect(card.getByLabelText(/^Deskripsi singkat/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tambah cabang" })).toBeTruthy();
    await waitFor(() => expect(cabangPart().label).toBe("Detail lomba"));
  });

  it("labels the prizes as Hadiah and asks to save the details first for an unsaved cabang", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    await screen.findByRole("heading", { name: "Hadiah" });
    expect(reportedParts.get("prizes:cat_1")?.label).toBe("Hadiah");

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
    fireEvent.click(await screen.findByRole("button", { name: "Tambah cabang" }));

    const card = within(screen.getByRole("article", { name: "Detail lomba" }));
    expect(card.getByText("Simpan detail lomba dulu untuk mengisi hadiahnya.")).toBeTruthy();
    expect(screen.queryByText("Simpan cabang ini dulu untuk mengisi hadiahnya.")).toBeNull();
  });

  it("sends the competition's title as the cabang title when it saves", async () => {
    const calls = stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    fireEvent.change(
      within(screen.getByRole("article", { name: "Detail lomba" })).getByLabelText(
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

    fireEvent.click(screen.getByRole("button", { name: "Tambah cabang" }));

    expect(screen.getByRole("heading", { name: "Cabang lomba" })).toBeTruthy();
    expect(screen.queryByRole("article", { name: "Detail lomba" })).toBeNull();
    expect((cabangCard(1).getByLabelText(/^Nama cabang/) as HTMLInputElement).value).toBe(
      COMPETITION_TITLE,
    );
    expect((cabangCard(2).getByLabelText(/^Nama cabang/) as HTMLInputElement).value).toBe("");
    expect(cabangCard(1).getByLabelText(/^Deskripsi cabang/)).toBeTruthy();
    expect(cabangPart().label).toBe("Cabang lomba");
  });

  it("shows the one-cabang help", async () => {
    stubRoutes([BIOLOGI]);
    await mountEditor("user_owner", "Detail lomba");

    expect(screen.getAllByText(ONLY_CABANG_GROUP_LINK_HELP)).toHaveLength(1);
    expect(screen.queryByText(SEVERAL_CABANG_GROUP_LINK_HELP)).toBeNull();
  });
});
