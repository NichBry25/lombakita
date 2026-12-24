// @vitest-environment jsdom
//
// The CLIENT half of the payment window of a hosted competition. Each cabang prices its own waves,
// so the section moves the window alone, and only while a cabang is paid. The fee route's PATCH is
// the enforcement and is proven against a real database.

import { beforeEach, describe, expect, it, vi } from "vitest";
// `fireEvent` rather than user-event: the latter is not a dependency of this project and a
// text change does not need its extra fidelity.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionFeeSection } from "./competition-fee-section";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const RULE = {
  basisPoints: 250,
  flatAmount: 0,
  currency: "IDR",
  minimumFeeAmount: null,
  maximumFeeAmount: null,
};

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

// The section reports its part in a passive effect, and the heading can appear before that effect
// has run. Flushing it makes the last reported part the one from the rendered section.
const flushReportedPart = () => act(async () => {});

const CABANG_PAID = {
  categories: [{ feeState: "stated", feeWaves: [{ amount: 150_000, endsOn: null }] }],
  locked: false,
};

const CABANG_FREE = { categories: [{ feeState: "free", feeWaves: [] }], locked: false };

const TWO_CABANG_PAID = {
  categories: [
    { feeState: "stated", feeWaves: [{ amount: 150_000, endsOn: null }] },
    { feeState: "free", feeWaves: [] },
  ],
  locked: false,
};

const TWO_CABANG_FREE = {
  categories: [
    { feeState: "free", feeWaves: [] },
    { feeState: "free", feeWaves: [] },
  ],
  locked: false,
};

const jsonResponse = (body: unknown): Response =>
  ({ ok: true, json: async () => body }) as Response;

// Answers the fee GET and the categories GET by URL, and every PATCH with `patchAnswer`.
const answerByUrl = (
  feeBody: unknown,
  categoriesBody: unknown = CABANG_PAID,
  patchAnswer: () => Response = () => jsonResponse({ ok: true }),
) =>
  vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PATCH") return patchAnswer();
    return String(input).endsWith("/categories")
      ? jsonResponse(categoriesBody)
      : jsonResponse(feeBody);
  });

const renderSection = () =>
  render(
    <UIPrimitivesProvider>
      <CompetitionEditorPartsContext.Provider value={reportPart}>
        <CompetitionFeeSection competitionId="comp_1" expectedUserId="org_1" />
      </CompetitionEditorPartsContext.Provider>
    </UIPrimitivesProvider>,
  );

const mountWith = async (feeBody: unknown, categoriesBody: unknown = CABANG_PAID) => {
  vi.stubGlobal("fetch", answerByUrl(feeBody, categoriesBody));
  renderSection();

  // The section loads its own state, so nothing is asserted until the skeleton is gone.
  const heading = await screen.findByRole("heading", { name: "Biaya pendaftaran" });
  await flushReportedPart();
  return heading;
};

const mountRefused = async (code: string, status: number) => {
  // A real Response: the section reads the code through readErrorCode, which reads a clone.
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { code } }), { status })),
  );
  renderSection();

  // The refused state renders the same heading as the loaded form.
  const heading = await screen.findByRole("heading", { name: "Biaya pendaftaran" });
  await flushReportedPart();
  return heading;
};

const NO_ACCESS_MESSAGE = "Anda tidak punya akses untuk mengatur biaya pendaftaran.";

const LOAD_FAILURE_MESSAGE = "Biaya pendaftaran gagal dimuat. Muat ulang halaman lalu coba lagi.";

const PAID = {
  pricing: { feeAmount: 150_000, feeCurrency: "IDR", paymentWindowDays: 3 },
  feeRule: RULE,
};

const LOCKED_PAID = { ...PAID, priceLocked: true };

const WINDOW_LABEL = /^Batas waktu pembayaran(?: \* \(wajib\)| \(opsional\))?$/;

const feeReports = () => reportPart.mock.calls.filter(([key]) => key === "fee");

const lastReportedFeePart = (): CompetitionEditorPart => {
  const reports = feeReports();
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the fee section reported no part");
  return part;
};

const saveReportedFee = async (): Promise<CompetitionPartSaveResult | undefined> => {
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await lastReportedFeePart().save();
  });
  return result;
};

const putCalls = () =>
  vi.mocked(fetch).mock.calls.filter(([, init]) => (init as RequestInit)?.method === "PUT");

const patchCalls = () =>
  vi.mocked(fetch).mock.calls.filter(([, init]) => (init as RequestInit)?.method === "PATCH");

const changeWindowTo = (value: string) =>
  fireEvent.change(screen.getByLabelText(WINDOW_LABEL), { target: { value } });

describe("CompetitionFeeSection", () => {
  it("shows the payment window when a cabang is paid", async () => {
    await mountWith(PAID, CABANG_PAID);

    expect((screen.getByLabelText(WINDOW_LABEL) as HTMLInputElement).value).toBe("3");
    expect(
      screen.getByText(
        "Harga diatur per gelombang di bagian Detail dan peserta. Di sini Anda mengatur batas waktu pembayaran.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("checkbox", { name: "Saya menyetujui rincian biaya layanan di atas." }),
    ).toBeNull();
  });

  it("keeps the per cabang wording of the payment window from two cabang", async () => {
    await mountWith(PAID, TWO_CABANG_PAID);

    expect(
      screen.getByText(
        "Harga diatur per gelombang di setiap cabang. Di sini Anda mengatur batas waktu pembayaran.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Detail dan peserta/)).toBeNull();
  });

  it("says the competition is free when its only cabang is free", async () => {
    await mountWith(PAID, CABANG_FREE);

    expect(
      screen.getByText("Lomba ini gratis. Biaya pendaftaran diatur di bagian Detail dan peserta."),
    ).toBeTruthy();
    expect(screen.queryByText(/Semua cabang gratis/)).toBeNull();
    expect(screen.queryByLabelText(WINDOW_LABEL)).toBeNull();
    expect(lastReportedFeePart().isDirty).toBe(false);
  });

  it("says every cabang is free when none of several is paid", async () => {
    await mountWith(PAID, TWO_CABANG_FREE);

    expect(
      screen.getByText(
        "Semua cabang gratis. Biaya pendaftaran diatur per cabang di bagian Detail dan peserta.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(WINDOW_LABEL)).toBeNull();
  });

  it("has no save button of its own and reports its unsaved changes", async () => {
    await mountWith(PAID);

    expect(screen.queryByRole("button", { name: /Simpan biaya pendaftaran/ })).toBeNull();
    expect(lastReportedFeePart().isDirty).toBe(false);

    changeWindowTo("5");
    expect(lastReportedFeePart().isDirty).toBe(true);

    expect(await saveReportedFee()).toEqual({ ok: true });
    expect(lastReportedFeePart().isDirty).toBe(false);
    expect(putCalls()).toEqual([]);
  });

  it("keeps what is typed while the window saves and does not read the fee again", async () => {
    let release!: (response: Response) => void;
    const heldPatch = new Promise<Response>((resolve) => {
      release = resolve;
    });
    await mountWith(PAID);
    const windowField = () =>
      screen.getByRole("textbox", { name: /^Batas waktu pembayaran/ }) as HTMLInputElement;
    changeWindowTo("1");
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PATCH" ? heldPatch : jsonResponse(PAID),
    );
    vi.stubGlobal("fetch", fetchSpy);

    let pending!: Promise<CompetitionPartSaveResult>;
    act(() => {
      pending = lastReportedFeePart().save();
    });
    changeWindowTo("14");
    await act(async () => {
      release(jsonResponse({ ok: true }));
      await pending;
    });

    expect(windowField().value).toBe("14");
    expect(lastReportedFeePart().isDirty).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    // The sent value is the saved one.
    changeWindowTo("1");
    expect(lastReportedFeePart().isDirty).toBe(false);
  });

  it("returns the connection reason when the save request throws", async () => {
    await mountWith(PAID, CABANG_PAID);
    changeWindowTo("5");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));

    expect(await saveReportedFee()).toEqual({
      ok: false,
      errorMessage: "Biaya pendaftaran gagal disimpan karena gangguan koneksi.",
    });
  });

  it("sends only the window for a staff member and then reports no change", async () => {
    await mountWith(PAID);

    changeWindowTo("5");
    expect(lastReportedFeePart().isDirty).toBe(true);

    vi.stubGlobal(
      "fetch",
      answerByUrl({ pricing: { ...PAID.pricing, paymentWindowDays: 5 }, feeRule: RULE }),
    );

    expect(await saveReportedFee()).toEqual({ ok: true });
    expect(patchCalls()).toHaveLength(1);
    const init = patchCalls()[0]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ paymentWindowDays: 5 });
    expect(new Headers(init.headers).get("X-Expected-User-Id")).toBe("org_1");
    expect(putCalls()).toEqual([]);
    expect(lastReportedFeePart().isDirty).toBe(false);
  });

  it("names a fee that is no longer on when a staff save is refused", async () => {
    await mountWith(PAID);

    changeWindowTo("5");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: "competition_fee_not_enabled" } }), {
          status: 409,
        }),
      ),
    );

    expect(await saveReportedFee()).toEqual({
      ok: false,
      errorMessage: "Biaya pendaftaran belum aktif.",
    });
    expect(lastReportedFeePart().isDirty).toBe(true);
  });

  it("reports the fee part to the editor for the owner", async () => {
    await mountWith(PAID);

    expect(lastReportedFeePart().isDirty).toBe(false);
  });

  it("tells an account whose load is refused that it has no access to the fee", async () => {
    await mountRefused("forbidden", 403);

    expect(screen.getByRole("status").textContent).toBe(NO_ACCESS_MESSAGE);
  });

  it("shows the load failure as an error for any other refused load", async () => {
    await mountRefused("competition_not_found", 404);

    expect(screen.getByRole("alert").textContent).toBe(LOAD_FAILURE_MESSAGE);
  });

  it("moves only the window for the owner of a published competition and then reports no change", async () => {
    await mountWith(LOCKED_PAID);

    changeWindowTo("5");
    expect(lastReportedFeePart().isDirty).toBe(true);

    vi.stubGlobal(
      "fetch",
      answerByUrl({
        pricing: { ...PAID.pricing, paymentWindowDays: 5 },
        feeRule: RULE,
        priceLocked: true,
      }),
    );

    expect(await saveReportedFee()).toEqual({ ok: true });
    expect(patchCalls()).toHaveLength(1);
    const init = patchCalls()[0]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ paymentWindowDays: 5 });
    expect(new Headers(init.headers).get("X-Expected-User-Id")).toBe("org_1");
    expect(putCalls()).toEqual([]);
    expect(lastReportedFeePart().isDirty).toBe(false);
  });
});
