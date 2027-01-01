// @vitest-environment jsdom
//
// The other dates of a repost in the real form, and each new refusal at its field. A save is read by
// the server's own parser, so a refusal is the answer the route would give.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageChangeQuestionProvider } from "@/components/language/language-change-question";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { toRepostErrorResponse, type RepostError } from "@/server/reposts/repost-error";
import { parseRepostFormBody } from "@/server/reposts/repost-form-body";
import { RepostForm } from "./repost-form";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  type RepostCabangValues,
  type RepostFormValues,
  type RepostStageValues,
} from "./repost-form-values";

vi.mock("next/navigation", () => ({
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const fetchMock = vi.fn();

const sentBodies: { stages: Record<string, unknown>[] }[] = [];

const answerAsTheServerReads = async (_url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  sentBodies.push(body);
  try {
    parseRepostFormBody(body);
  } catch (error) {
    return toRepostErrorResponse(error as RepostError);
  }
  return new Response(JSON.stringify({ repost: { id: "repost-1" } }), { status: 200 });
};

beforeEach(() => {
  sentBodies.length = 0;
  fetchMock.mockImplementation(answerAsTheServerReads);
  vi.stubGlobal("fetch", fetchMock);
  // jsdom has no layout, so it has no scrollIntoView, which the focus on a refused field calls.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const renderForm = (values: Partial<RepostFormValues> = {}, language: AppLanguage = "id") =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <LanguageChangeQuestionProvider>
          <PageTransitionProvider>
            <RepostForm
              heading="Repost"
              competitionId="repost-1"
              status="draft"
              initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: "Lomba Uji", ...values }}
              apiBasePath="/api/platform-ops/reposts"
              listHref="/admin/reposts"
              editHrefBase="/admin/reposts"
              poster={null}
            />
          </PageTransitionProvider>
        </LanguageChangeQuestionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const stageRow = (patch: Partial<RepostStageValues>, at = 0): RepostStageValues => ({
  key: `row-${at}`,
  title: "",
  startDate: "",
  endDate: "",
  ...patch,
});

const stageRows = (count: number) =>
  Array.from({ length: count }, (_, at) =>
    stageRow({ title: `Jadwal ${at + 1}`, startDate: "2027-12-10" }, at),
  );

const fieldById = (id: string) => document.getElementById(id) as HTMLInputElement;
const button = (name: string) => screen.getByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));

const sentStages = async () => {
  press("Simpan");
  await waitFor(() => expect(sentBodies).toHaveLength(1));
  return sentBodies[0]!.stages;
};

describe("the other dates of a repost", () => {
  it("adds a row with a name, a first day and a last day, and counts it", () => {
    renderForm();
    expect(screen.getByRole("heading", { level: 2, name: "Jadwal lain" })).toBeTruthy();
    expect(
      screen.getByText("Untuk tanggal lain di postingan, misalnya technical meeting atau final."),
    ).toBeTruthy();
    expect(screen.getByText("0/15")).toBeTruthy();

    press("Jadwal");

    expect(screen.getByText("1/15")).toBeTruthy();
    expect(fieldById("repost-stages-0-title").getAttribute("maxlength")).toBe("160");
    expect(fieldById("repost-stages-0-startDate").type).toBe("date");
    expect(fieldById("repost-stages-0-endDate").type).toBe("date");
  });

  it("says its line and its button in English", () => {
    renderForm({}, "en");

    expect(screen.getByRole("heading", { level: 2, name: "Other dates" })).toBeTruthy();
    expect(
      screen.getByText("For other dates in the post, such as a technical meeting or the final."),
    ).toBeTruthy();
    expect(button("Date")).toBeTruthy();
  });

  it("has no button to add once it holds 15 rows", () => {
    renderForm({ stages: stageRows(14) });

    press("Jadwal");

    expect(screen.getByText("15/15")).toBeTruthy();
    expect(queryButton("Jadwal")).toBeNull();
  });

  it("moves the focus to the name of the row that fills the list", () => {
    renderForm({ stages: stageRows(13) });

    press("Jadwal");
    expect(document.activeElement).not.toBe(fieldById("repost-stages-13-title"));

    press("Jadwal");
    expect(document.activeElement).toBe(fieldById("repost-stages-14-title"));
  });

  it("removes a row and moves the focus", () => {
    renderForm({ stages: stageRows(3) });

    press("Hapus jadwal 1");

    expect(fieldById("repost-stages-0-title").value).toBe("Jadwal 2");
    expect(queryButton("Hapus jadwal 3")).toBeNull();
    expect(document.activeElement).toBe(button("Hapus jadwal 1"));

    press("Hapus jadwal 2");
    expect(document.activeElement).toBe(button("Hapus jadwal 1"));

    press("Hapus jadwal 1");
    expect(document.activeElement).toBe(button("Jadwal"));
  });

  it("does not send a row that holds nothing", async () => {
    renderForm({
      stages: [stageRow({}), stageRow({ title: "Final", startDate: "2027-12-10" }, 1)],
    });

    expect(await sentStages()).toEqual([
      { title: "Final", startDate: "2027-12-10", endDate: null },
    ]);
  });

  it("shows the refusal of a sent row at the row the form holds it in", async () => {
    renderForm({ stages: [stageRow({}), stageRow({ endDate: "2027-12-12" }, 1)] });

    expect(await sentStages()).toHaveLength(1);

    await waitFor(() =>
      expect(fieldById("repost-stages-1-title").getAttribute("aria-invalid")).toBe("true"),
    );
    expect(fieldById("repost-stages-0-title").getAttribute("aria-invalid")).toBeNull();
  });

  it("drops the error of a row when the list changes", async () => {
    renderForm({ stages: [stageRow({ title: "Final" })] });
    press("Simpan");
    await waitFor(() => expect(fieldById("repost-stages-0-startDate-error")).toBeTruthy());

    press("Jadwal");

    expect(fieldById("repost-stages-0-startDate-error")).toBeNull();
  });
});

const cabangWith = (patch: Partial<RepostCabangValues>): RepostCabangValues => ({
  ...emptyRepostCabang("Lomba Uji"),
  ...patch,
});

const earlyPrice = { name: "Early", amount: "50000", endsOn: "2027-01-05", untilClose: false };

const REFUSALS: {
  reason: string;
  values: Partial<RepostFormValues>;
  field: string;
  id: string;
  en: string;
}[] = [
  {
    reason: "stage_title_missing",
    values: { stages: [stageRow({ startDate: "2027-12-10" })] },
    field: "repost-stages-0-title",
    id: "Isi nama jadwal.",
    en: "Enter a name for this date.",
  },
  {
    reason: "stage_holds_contact",
    values: { stages: [stageRow({ title: "Hubungi 0812 3456 7890", startDate: "2027-12-10" })] },
    field: "repost-stages-0-title",
    id: "Nama jadwal tidak boleh memuat tautan atau nomor telepon.",
    en: "The name of a date cannot hold a link or a phone number.",
  },
  {
    reason: "stage_start_missing",
    values: { stages: [stageRow({ title: "Final" })] },
    field: "repost-stages-0-startDate",
    id: "Isi tanggal mulai jadwal ini.",
    en: "Enter the first day of this date.",
  },
  {
    reason: "stage_ends_before_start",
    values: {
      stages: [stageRow({ title: "Final", startDate: "2027-12-10", endDate: "2027-12-09" })],
    },
    field: "repost-stages-0-endDate",
    id: "Tanggal selesai tidak boleh sebelum tanggal mulai.",
    en: "The last day cannot be before the first day.",
  },
  {
    reason: "too_many_stages",
    values: { stages: stageRows(16) },
    field: "repost-stages",
    id: "Jadwal lain paling banyak 15 baris.",
    en: "Other dates can hold at most 15 rows.",
  },
  {
    reason: "place_holds_contact",
    values: {
      categories: [cabangWith({ location: "offline", locationCity: "contoh.example.com" })],
    },
    field: "repost-categories-0-locationCity",
    id: "Tempat tidak boleh memuat tautan atau nomor telepon.",
    en: "The venue cannot hold a link or a phone number.",
  },
  {
    reason: "online_has_no_place",
    values: { categories: [cabangWith({ location: "online", locationCity: "Bandung" })] },
    field: "repost-categories-0-locationCity",
    id: "Lomba daring tidak punya tempat. Kosongkan Tempat atau ubah formatnya.",
    en: "An online competition has no venue. Empty the venue or change the format.",
  },
  {
    reason: "fee_wave_repeated",
    values: {
      categories: [
        cabangWith({
          feeState: "stated",
          feeBasis: "per_person",
          feeWaves: [earlyPrice, earlyPrice],
        }),
      ],
    },
    field: "repost-categories-0-feeWaves-1-name",
    id: "Dua harga dengan nama dan batas tanggal yang sama tidak bisa disimpan.",
    en: "Two prices cannot share one name and one last day.",
  },
];

const LANGUAGES = [
  { language: "id", save: "Simpan" },
  { language: "en", save: "Save" },
] as const;

describe.each(LANGUAGES)("a refused save in $language", ({ language, save }) => {
  it.each(REFUSALS)("shows $reason at its field", async (refusal) => {
    renderForm(refusal.values, language);

    press(save);

    await waitFor(() =>
      expect(document.getElementById(`${refusal.field}-error`)?.textContent).toBe(
        refusal[language],
      ),
    );
  });
});
