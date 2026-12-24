// @vitest-environment jsdom
//
// The CLIENT half of the prize lock. The server refuses a prize save on a published competition,
// and is proven against a real database. What is asserted here is that the host is never offered a
// way to attempt one, and that a refusal that still arrives is explained on screen.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatRupiah } from "@/lib/finance/payment-display";
import { CompetitionPrizesEditor } from "./competition-prizes-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const LOCK_SENTENCE = "Hadiah tidak dapat diubah setelah lomba terbit.";
const REGISTRATIONS_SENTENCE =
  "Hadiah tidak dapat diubah karena lomba ini masih memiliki pendaftar aktif. Hubungi tim Lombakita.";

const STORED_PRIZE = {
  id: "prize_1",
  rankLabel: "Juara 1",
  title: "Medali Emas",
  cashAmount: "100000.00",
  isCertificate: true,
  description: "Diserahkan saat penutupan.",
  sortOrder: 0,
};

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

// Answers each GET in turn (the last answer repeats) and every PUT with `putAnswer`.
const stubPrizesRoute = (
  getAnswers: Array<() => Response>,
  putAnswer: () => Response = () => okJson({}),
) => {
  const queue = [...getAnswers];
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT") return putAnswer();
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (!answer) throw new Error("unexpected GET");
    return answer();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const getCount = (fetchMock: ReturnType<typeof stubPrizesRoute>): number =>
  fetchMock.mock.calls.filter(([, init]) => init?.method !== "PUT").length;

// The editor hands its lock reason to the Hadiah row, which shows it in the ⓘ beside its label.
const reportedLockReason = vi.fn<(reason: string | null) => void>();
const lastLockReason = () => reportedLockReason.mock.calls.at(-1)?.[0];

const mountEditor = async (isOnlyCabang = false) => {
  reportedLockReason.mockClear();
  render(
    <UIPrimitivesProvider>
      <CompetitionEditorPartsContext.Provider value={reportPart}>
        <CompetitionPrizesEditor
          competitionId="comp_1"
          expectedUserId="org_1"
          categoryId="cat_1"
          categoryTitle="Biologi"
          isOnlyCabang={isOnlyCabang}
          onLockReasonChange={reportedLockReason}
        />
      </CompetitionEditorPartsContext.Provider>
    </UIPrimitivesProvider>,
  );
  await waitFor(() => expect(screen.queryByText("Memuat hadiah…")).toBeNull());
  await act(async () => {});
};

const lastReportedPart = (): CompetitionEditorPart => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "prizes:cat_1");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the prizes editor reported no part");
  return part;
};

const saveReportedPart = async (): Promise<CompetitionPartSaveResult | undefined> => {
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await lastReportedPart().save();
  });
  return result;
};

describe("CompetitionPrizesEditor part label", () => {
  it("names the part after the cabang when there are several and Hadiah when there is one", async () => {
    stubPrizesRoute([() => okJson({ prizes: [], locked: false })]);
    await mountEditor();
    const labelOfSeveral = lastReportedPart().label;

    cleanup();
    reportPart.mockClear();
    stubPrizesRoute([() => okJson({ prizes: [], locked: false })]);
    await mountEditor(true);
    const labelOfOnly = lastReportedPart().label;

    expect({ labelOfSeveral, labelOfOnly }).toEqual({
      labelOfSeveral: "Hadiah cabang Biologi",
      labelOfOnly: "Hadiah",
    });
  });
});

describe("CompetitionPrizesEditor on a locked competition", () => {
  it("shows each prize read only with the lock sentence and no way to change it", async () => {
    stubPrizesRoute([() => okJson({ prizes: [STORED_PRIZE], locked: true })]);

    await mountEditor();

    await waitFor(() => expect(lastLockReason()).toBe(LOCK_SENTENCE));
    expect(screen.getByText("Juara 1")).toBeTruthy();
    expect(screen.getByText("Medali Emas")).toBeTruthy();
    // Intl separates "Rp" from the figure with a no-break space, which the text matcher folds away.
    expect(screen.getByText(formatRupiah(100_000, "IDR").replace(/\s/g, " "))).toBeTruthy();
    expect(screen.getByText("Sertifikat")).toBeTruthy();
    expect(screen.getByText("Diserahkan saat penutupan.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Hapus hadiah/ })).toBeNull();
    expect(screen.queryByLabelText(/^Nama hadiah/)).toBeNull();
  });

  it("shows nothing for a field a prize leaves empty", async () => {
    stubPrizesRoute([
      () =>
        okJson({
          prizes: [
            {
              ...STORED_PRIZE,
              rankLabel: null,
              cashAmount: null,
              isCertificate: false,
              description: null,
            },
          ],
          locked: true,
        }),
    ]);

    await mountEditor();

    expect(await screen.findByText("Medali Emas")).toBeTruthy();
    expect(screen.queryByText("Sertifikat")).toBeNull();
    expect(screen.queryByText(/^Rp/)).toBeNull();
  });

  it("says there are no prizes when a locked list is empty", async () => {
    stubPrizesRoute([() => okJson({ prizes: [], locked: true })]);

    await mountEditor();

    expect(await screen.findByText("Belum ada hadiah.")).toBeTruthy();
    expect(lastLockReason()).toBe(LOCK_SENTENCE);
    expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
  });

  it("treats an answer without a lock field as locked", async () => {
    stubPrizesRoute([() => okJson({ prizes: [STORED_PRIZE] })]);

    await mountEditor();

    await waitFor(() => expect(lastLockReason()).toBe(LOCK_SENTENCE));
    expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
  });
});

describe("CompetitionPrizesEditor on a draft", () => {
  it("offers the inputs and the add control", async () => {
    stubPrizesRoute([() => okJson({ prizes: [STORED_PRIZE], locked: false })]);

    await mountEditor();

    expect(await screen.findByRole("button", { name: "Tambah hadiah" })).toBeTruthy();
    expect(screen.getByLabelText(/^Nama hadiah/)).toBeTruthy();
    expect(lastLockReason()).toBeNull();
  });

  it("puts the add button in the Hadiah label row", async () => {
    stubPrizesRoute([() => okJson({ prizes: [STORED_PRIZE], locked: false })]);

    await mountEditor();

    const addButton = await screen.findByRole("button", { name: "Tambah hadiah" });
    const addRow = addButton.closest(".list-editor-add");
    expect(addRow).not.toBeNull();
    expect(addRow?.parentElement?.firstElementChild).toBe(addRow);
    expect(addRow?.querySelectorAll("button")).toHaveLength(1);
  });

  it("reloads the prizes and turns read only after a refusal for a published competition", async () => {
    const fetchMock = stubPrizesRoute(
      [
        () => okJson({ prizes: [STORED_PRIZE], locked: false }),
        () => okJson({ prizes: [STORED_PRIZE], locked: true }),
      ],
      () => refusedWith("competition_prizes_locked_after_publish"),
    );
    await mountEditor();
    await screen.findByRole("button", { name: "Tambah hadiah" });

    const result = await saveReportedPart();

    expect(result).toEqual({ ok: false, errorMessage: LOCK_SENTENCE });
    expect(getCount(fetchMock)).toBe(2);
    await waitFor(() => expect(lastLockReason()).toBe(LOCK_SENTENCE));
    expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
    expect(screen.queryByLabelText(/^Nama hadiah/)).toBeNull();
  });

  it("keeps the typed rows after a locked refusal that still allows corrections", async () => {
    const fetchMock = stubPrizesRoute(
      [
        () => okJson({ prizes: [STORED_PRIZE], locked: false }),
        () => correctionAnswer([STORED_PRIZE]),
      ],
      () => refusedWith("competition_prizes_locked_after_publish"),
    );
    await mountEditor();
    fireEvent.change(screen.getByRole("textbox", { name: /^Nama hadiah/ }), {
      target: { value: "Medali Perak" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tambah hadiah" }));
    fireEvent.change(screen.getAllByRole("textbox", { name: /^Nama hadiah/ })[1]!, {
      target: { value: "Juara tiga" },
    });
    typeAmount(1, "50000");

    const result = await saveReportedPart();

    expect(result).toEqual({ ok: false, errorMessage: LOCK_SENTENCE });
    expect(getCount(fetchMock)).toBe(2);
    await waitFor(() => expect(lastLockReason()).toBe(CORRECTIONS_SENTENCE));
    const titles = screen.getAllByRole("textbox", { name: /^Nama hadiah/ }) as HTMLInputElement[];
    expect(titles.map((input) => input.value)).toEqual(["Medali Perak", "Juara tiga"]);
    expect(lastReportedPart().isDirty).toBe(true);
  });

  const LIST_CHANGED_SENTENCE =
    "Daftar hadiah sudah berubah. Salin isian Anda, lalu muat ulang halaman.";

  const PRIZE_ADDED_ELSEWHERE = { ...STORED_PRIZE, id: "prize_9", title: "Trofi", sortOrder: 1 };

  const titleValues = (): string[] =>
    (screen.getAllByRole("textbox", { name: /^Nama hadiah/ }) as HTMLInputElement[]).map(
      (input) => input.value,
    );

  it("says the list changed on every save once a locked refusal finds another prize", async () => {
    stubPrizesRoute(
      [
        () => correctionAnswer([STORED_PRIZE]),
        () => correctionAnswer([STORED_PRIZE, PRIZE_ADDED_ELSEWHERE]),
      ],
      () => refusedWith("competition_prizes_locked_after_publish"),
    );
    await mountEditor();
    fireEvent.change(screen.getByRole("textbox", { name: /^Nama hadiah/ }), {
      target: { value: "Medali Perak" },
    });

    const firstResult = await saveReportedPart();
    const secondResult = await saveReportedPart();

    expect(firstResult).toEqual({ ok: false, errorMessage: LIST_CHANGED_SENTENCE });
    expect(secondResult).toEqual({ ok: false, errorMessage: LIST_CHANGED_SENTENCE });
    expect(titleValues()).toEqual(["Medali Perak"]);
    expect(lastReportedPart().isDirty).toBe(true);
  });

  it("says the list changed when a removed prize is still stored", async () => {
    stubPrizesRoute(
      [
        () => okJson({ prizes: [STORED_PRIZE], locked: false }),
        () => correctionAnswer([STORED_PRIZE]),
      ],
      () => refusedWith("competition_prizes_locked_after_publish"),
    );
    await mountEditor();
    fireEvent.click(screen.getByRole("button", { name: "Hapus hadiah 1" }));

    const result = await saveReportedPart();

    expect(result).toEqual({ ok: false, errorMessage: LIST_CHANGED_SENTENCE });
    expect(screen.queryByRole("textbox", { name: /^Nama hadiah/ })).toBeNull();
  });

  it("keeps the lock sentence when the changed list is read only", async () => {
    stubPrizesRoute(
      [
        () => okJson({ prizes: [STORED_PRIZE], locked: false }),
        () => okJson({ prizes: [STORED_PRIZE, PRIZE_ADDED_ELSEWHERE], locked: true }),
      ],
      () => refusedWith("competition_prizes_locked_after_publish"),
    );
    await mountEditor();
    fireEvent.change(screen.getByRole("textbox", { name: /^Nama hadiah/ }), {
      target: { value: "Medali Perak" },
    });

    const result = await saveReportedPart();

    expect(result).toEqual({ ok: false, errorMessage: LOCK_SENTENCE });
    expect(screen.getByText("Trofi")).toBeTruthy();
  });

  it("holds nothing unsaved once a locked refusal leaves only the stored list", async () => {
    stubPrizesRoute(
      [
        () => okJson({ prizes: [STORED_PRIZE], locked: false }),
        () => okJson({ prizes: [STORED_PRIZE], locked: true }),
      ],
      () => refusedWith("competition_prizes_locked_after_publish"),
    );
    await mountEditor();
    fireEvent.change(screen.getByRole("textbox", { name: /^Nama hadiah/ }), {
      target: { value: "Medali Perak" },
    });

    await saveReportedPart();

    await waitFor(() => expect(lastLockReason()).toBe(LOCK_SENTENCE));
    expect(screen.getByText("Medali Emas")).toBeTruthy();
    expect(screen.queryByText("Medali Perak")).toBeNull();
    expect(lastReportedPart().isDirty).toBe(false);
  });

  it("shows the registrations sentence and keeps the rows after a refusal for active registrants", async () => {
    const fetchMock = stubPrizesRoute(
      [() => okJson({ prizes: [STORED_PRIZE], locked: false })],
      () => refusedWith("competition_prizes_held_by_registrations"),
    );
    await mountEditor();
    await screen.findByRole("button", { name: "Tambah hadiah" });

    const result = await saveReportedPart();

    expect(result).toEqual({ ok: false, errorMessage: REGISTRATIONS_SENTENCE });
    expect(getCount(fetchMock)).toBe(1);
    expect(screen.getByRole("button", { name: "Tambah hadiah" })).toBeTruthy();
    expect((screen.getByLabelText(/^Nama hadiah/) as HTMLInputElement).value).toBe("Medali Emas");
  });
});

const CORRECTIONS_SENTENCE =
  "Setelah lomba terbit, hadiah hanya bisa ditambah, nominalnya dinaikkan, atau judulnya diperbaiki.";

const CERTIFICATE_ONLY_PRIZE = {
  id: "prize_2",
  rankLabel: null,
  title: "Sertifikat peserta",
  cashAmount: null,
  isCertificate: true,
  description: null,
  sortOrder: 1,
};

const correctionAnswer = (prizes: unknown[]): Response =>
  okJson({ prizes, locked: true, correctionsOnly: true });

const floorSentenceOf = (amount: number): string =>
  `Nominal hadiah tidak bisa lebih kecil dari ${formatRupiah(amount, "IDR")}.`.replace(/\s/g, " ");

const amountInputs = (): HTMLInputElement[] =>
  screen.getAllByLabelText(/^Nominal tunai \(Rp\)/) as HTMLInputElement[];

const typeAmount = (index: number, value: string): void => {
  fireEvent.change(amountInputs()[index]!, { target: { value } });
};

const putCallsOf = (fetchMock: ReturnType<typeof stubPrizesRoute>) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");

// Raises the first amount, adds a prize with a title and an amount, and saves with the answer a
// server would give.
const saveRaisedAmountAndAddedPrize = async (fetchMock: ReturnType<typeof stubPrizesRoute>) => {
  typeAmount(0, "150000");
  fireEvent.click(screen.getByRole("button", { name: "Tambah hadiah" }));
  fireEvent.change(screen.getAllByLabelText(/^Nama hadiah/)[1]!, {
    target: { value: "Juara tiga" },
  });
  typeAmount(1, "50000");
  const result = await saveReportedPart();
  return { result, putCalls: putCallsOf(fetchMock) };
};

const SAVE_ANSWER_AFTER_CORRECTION = {
  prizes: [
    { ...STORED_PRIZE, cashAmount: "150000.00" },
    {
      id: "prize_3",
      rankLabel: null,
      title: "Juara tiga",
      cashAmount: "50000.00",
      isCertificate: false,
      description: null,
      sortOrder: 1,
    },
  ],
};

describe("CompetitionPrizesEditor after publish", () => {
  it("shows the stored fields read only and the title and the amount editable", async () => {
    stubPrizesRoute([() => correctionAnswer([STORED_PRIZE])]);

    await mountEditor();

    const rank = await screen.findByLabelText(/^Tingkat/);
    const certificate = screen.getByLabelText(/^Termasuk sertifikat/) as HTMLInputElement;
    const description = screen.getByLabelText(/^Deskripsi/) as HTMLTextAreaElement;
    const title = screen.getByLabelText(/^Nama hadiah/) as HTMLInputElement;
    const amount = screen.getByLabelText(/^Nominal tunai \(Rp\)/) as HTMLInputElement;
    expect({
      rank: [(rank as HTMLInputElement).value, (rank as HTMLInputElement).disabled],
      certificate: [certificate.checked, certificate.disabled],
      description: [description.value, description.disabled],
      title: [title.value, title.disabled],
      amount: [amount.value, amount.disabled],
    }).toEqual({
      rank: ["Juara 1", true],
      certificate: [true, true],
      description: ["Diserahkan saat penutupan.", true],
      title: ["Medali Emas", false],
      amount: ["100000.00", false],
    });
    expect(screen.getByRole("button", { name: "Tambah hadiah" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Hapus hadiah/ })).toBeNull();
    expect(lastLockReason()).toBe(CORRECTIONS_SENTENCE);
  });

  it("shows the floor under an amount typed below the stored amount and blocks the save", async () => {
    stubPrizesRoute([() => correctionAnswer([STORED_PRIZE])]);
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);

    typeAmount(0, "50000");
    const belowFloor = {
      message: screen.queryByText(floorSentenceOf(100_000)) !== null,
      invalid: amountInputs()[0]!.getAttribute("aria-invalid"),
      blocksSave: lastReportedPart().blocksSave,
    };
    typeAmount(0, "100000");
    const atFloor = {
      message: screen.queryByText(floorSentenceOf(100_000)) !== null,
      blocksSave: lastReportedPart().blocksSave,
    };
    typeAmount(0, "150000");
    const aboveFloor = {
      message: screen.queryByText(floorSentenceOf(100_000)) !== null,
      isDirty: lastReportedPart().isDirty,
    };

    expect({ belowFloor, atFloor, aboveFloor }).toEqual({
      belowFloor: { message: true, invalid: "true", blocksSave: true },
      atFloor: { message: false, blocksSave: false },
      aboveFloor: { message: false, isDirty: true },
    });
  });

  it("treats an emptied amount of a prize that had one as below its floor", async () => {
    stubPrizesRoute([() => correctionAnswer([STORED_PRIZE])]);
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);

    typeAmount(0, "");

    expect(screen.queryByText(floorSentenceOf(100_000))).not.toBeNull();
    expect(lastReportedPart().blocksSave).toBe(true);
  });

  it("gives a prize with no stored amount no floor", async () => {
    stubPrizesRoute([() => correctionAnswer([CERTIFICATE_ONLY_PRIZE])]);
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);

    typeAmount(0, "");
    const emptied = {
      message: screen.queryByText(/^Nominal hadiah tidak bisa lebih kecil/) !== null,
      blocksSave: lastReportedPart().blocksSave,
    };
    typeAmount(0, "20000");
    const typed = {
      message: screen.queryByText(/^Nominal hadiah tidak bisa lebih kecil/) !== null,
      blocksSave: lastReportedPart().blocksSave,
      isDirty: lastReportedPart().isDirty,
    };

    expect({ emptied, typed }).toEqual({
      emptied: { message: false, blocksSave: false },
      typed: { message: false, blocksSave: false, isDirty: true },
    });
  });

  it("sends the id and the stored values of each existing prize and the new prize without an id", async () => {
    const fetchMock = stubPrizesRoute([() => correctionAnswer([STORED_PRIZE])], () =>
      okJson(SAVE_ANSWER_AFTER_CORRECTION),
    );
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);

    const { result, putCalls } = await saveRaisedAmountAndAddedPrize(fetchMock);

    const [, putInit] = putCalls[0] ?? [];
    expect({
      result,
      putCount: putCalls.length,
      expectedUser: new Headers(putInit?.headers).get("X-Expected-User-Id"),
      putBody: JSON.parse(String(putInit?.body)),
    }).toEqual({
      result: { ok: true },
      putCount: 1,
      expectedUser: "org_1",
      putBody: {
        categoryId: "cat_1",
        prizes: [
          {
            id: "prize_1",
            rankLabel: "Juara 1",
            title: "Medali Emas",
            cashAmount: 150000,
            isCertificate: true,
            description: "Diserahkan saat penutupan.",
          },
          {
            rankLabel: null,
            title: "Juara tiga",
            cashAmount: 50000,
            isCertificate: false,
            description: null,
          },
        ],
      },
    });
  });

  it("takes the floors and the new ids from the save answer", async () => {
    const fetchMock = stubPrizesRoute([() => correctionAnswer([STORED_PRIZE])], () =>
      okJson(SAVE_ANSWER_AFTER_CORRECTION),
    );
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);
    await saveRaisedAmountAndAddedPrize(fetchMock);

    const getCountAfterSave = getCount(fetchMock);
    const isDirtyAfterSave = lastReportedPart().isDirty;
    typeAmount(0, "120000");
    const firstFloorShown = screen.queryByText(floorSentenceOf(150_000)) !== null;
    typeAmount(1, "40000");
    const secondFloorShown = screen.queryByText(floorSentenceOf(50_000)) !== null;

    expect({ getCountAfterSave, isDirtyAfterSave, firstFloorShown, secondFloorShown }).toEqual({
      getCountAfterSave: 1,
      isDirtyAfterSave: false,
      firstFloorShown: true,
      secondFloorShown: true,
    });
  });

  it("offers no remove control and an editable new row", async () => {
    stubPrizesRoute([() => correctionAnswer([STORED_PRIZE])]);
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);

    fireEvent.click(screen.getByRole("button", { name: "Tambah hadiah" }));

    const newRow = {
      rank: (screen.getAllByLabelText(/^Tingkat/)[1] as HTMLInputElement).disabled,
      title: (screen.getAllByLabelText(/^Nama hadiah/)[1] as HTMLInputElement).disabled,
      amount: amountInputs()[1]!.disabled,
      description: (screen.getAllByLabelText(/^Deskripsi/)[1] as HTMLTextAreaElement).disabled,
    };
    expect(newRow).toEqual({ rank: false, title: false, amount: false, description: false });
    expect(screen.queryByRole("button", { name: /^Hapus hadiah/ })).toBeNull();
  });

  it("shows the correction sentence for the backstop refusal and stays in correction mode", async () => {
    const fetchMock = stubPrizesRoute([() => correctionAnswer([STORED_PRIZE])], () =>
      refusedWith("competition_prizes_locked_after_publish"),
    );
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);

    const result = await saveReportedPart();

    expect(result).toEqual({ ok: false, errorMessage: CORRECTIONS_SENTENCE });
    expect(getCount(fetchMock)).toBe(2);
    expect(await screen.findByLabelText(/^Nama hadiah/)).toBeTruthy();
  });
});

describe("CompetitionPrizesEditor save of a draft", () => {
  it("sends no id", async () => {
    const fetchMock = stubPrizesRoute([() => okJson({ prizes: [STORED_PRIZE], locked: false })]);
    await mountEditor();
    await screen.findByLabelText(/^Nama hadiah/);

    await saveReportedPart();

    const [, putInit] = putCallsOf(fetchMock)[0] ?? [];
    expect(JSON.parse(String(putInit?.body))).toEqual({
      categoryId: "cat_1",
      prizes: [
        {
          rankLabel: "Juara 1",
          title: "Medali Emas",
          cashAmount: 100000,
          isCertificate: true,
          description: "Diserahkan saat penutupan.",
        },
      ],
    });
  });
});

describe("CompetitionPrizesEditor inside a cabang", () => {
  it("writes and reads the prize list of its cabang", async () => {
    const fetchMock = stubPrizesRoute([() => okJson({ prizes: [], locked: false })]);
    await mountEditor();
    const firstRequest = fetchMock.mock.calls[0];

    fireEvent.click(await screen.findByRole("button", { name: "Tambah hadiah" }));
    fireEvent.change(screen.getByLabelText(/^Nama hadiah/), { target: { value: "Medali" } });
    fireEvent.change(screen.getByLabelText(/^Nominal tunai \(Rp\)/), {
      target: { value: "100000" },
    });
    const reportedAfterTyping = lastReportedPart();
    const result = await saveReportedPart();

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");
    const [putUrl, putInit] = putCalls[0] ?? [];
    expect({
      firstUrl: firstRequest?.[0],
      label: reportedAfterTyping.label,
      dirtyAfterTyping: reportedAfterTyping.isDirty,
      result,
      putCount: putCalls.length,
      putUrl,
      expectedUser: new Headers(putInit?.headers).get("X-Expected-User-Id"),
      putBody: JSON.parse(String(putInit?.body)),
    }).toEqual({
      firstUrl: "/api/v1/competitions/comp_1/prizes?categoryId=cat_1",
      label: "Hadiah cabang Biologi",
      dirtyAfterTyping: true,
      result: { ok: true },
      putCount: 1,
      putUrl: "/api/v1/competitions/comp_1/prizes",
      expectedUser: "org_1",
      putBody: {
        categoryId: "cat_1",
        prizes: [
          {
            rankLabel: null,
            title: "Medali",
            cashAmount: 100000,
            isCertificate: false,
            description: null,
          },
        ],
      },
    });
  });

  it("keeps the fields of two cabang apart", async () => {
    stubPrizesRoute([() => okJson({ prizes: [], locked: false })]);
    render(
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionPrizesEditor
            competitionId="comp_1"
            expectedUserId="org_1"
            categoryId="cat_1"
            categoryTitle="Biologi"
          />
          <CompetitionPrizesEditor
            competitionId="comp_1"
            expectedUserId="org_1"
            categoryId="cat_2"
            categoryTitle="Fisika"
          />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>,
    );

    const addButtons = await screen.findAllByRole("button", { name: "Tambah hadiah" });
    expect(addButtons).toHaveLength(2);
    for (const button of addButtons) fireEvent.click(button);

    const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
    expect(screen.getAllByLabelText(/^Nama hadiah/)).toHaveLength(2);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
