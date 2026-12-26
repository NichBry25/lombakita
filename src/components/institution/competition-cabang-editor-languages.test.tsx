// @vitest-environment jsdom
//
// The branch editor hands the language of the page to what it reads its sentences from: the load
// failure, the refusal of a save and the check of a typed minimum.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionCabangEditor } from "./competition-cabang-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/institution/inst/competitions/comp/edit",
  useSearchParams: () => new URLSearchParams(),
}));

const STORED_CABANG = {
  id: "cat_1",
  position: 0,
  title: "Biologi",
  registrationEnd: { date: "2027-03-10", time: null },
  submissionDeadline: null,
  audience: ["umum"],
  mode: "individual",
  minTeamSize: null,
  maxTeamSize: null,
  feeState: "free",
  feeWaves: [],
  topics: ["hackathon"],
  description: null,
  minimumParticipantEntries: 5,
  groupLinks: [],
  resultAnnouncement: { date: "2027-03-27", time: null },
};

const OPEN_DRAFT = { categories: [STORED_CABANG], locked: false };
const PUBLISHED = {
  categories: [STORED_CABANG],
  locked: true,
  minimumLowerableCategoryIds: ["cat_1"],
};

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

const stubRoutes = (
  categories: () => Response,
  save: () => Response = () => okJson(OPEN_DRAFT),
) => {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes("/prizes")) return okJson({ prizes: [], locked: false });
    return init?.method === "PUT" ? save() : categories();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const mountEditor = async (language: AppLanguage = "en") => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionCabangEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});
};

const cabangPart = (): CompetitionEditorPart => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "cabang");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the branch editor reported no part");
  return part;
};

const save = async (): Promise<CompetitionPartSaveResult> => {
  let result: CompetitionPartSaveResult | undefined;
  await act(async () => {
    result = await cabangPart().save();
  });
  if (!result) throw new Error("the save gave no result");
  return result;
};

describe("the branch editor in English", () => {
  it("says it could not load the branches, in the toast and in place", async () => {
    stubRoutes(() => refusedWith("forbidden"));

    await mountEditor();

    const sentence = "Could not load the competition branches. Reload the page, then try again.";
    expect(screen.getAllByText(sentence)).toHaveLength(2);
  });

  it("names its part and the only branch in English", async () => {
    stubRoutes(() => okJson(OPEN_DRAFT));

    await mountEditor();

    expect(cabangPart().label).toBe("Competition details");
    expect(screen.getByRole("heading", { name: "Competition details" })).toBeTruthy();
  });

  it("asks for a save of a new only branch before its prizes", async () => {
    stubRoutes(() => okJson(OPEN_DRAFT));
    await mountEditor();

    fireEvent.click(screen.getByRole("button", { name: "Add competition branch" }));

    expect(cabangPart().label).toBe("Competition branches");
    expect(screen.getByText("Save this branch first to fill in its prizes.")).toBeTruthy();
  });

  it("hands its language to the refusal of a save", async () => {
    stubRoutes(
      () => okJson(OPEN_DRAFT),
      () => refusedWith("competition_organizer_contact_missing"),
    );
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Add at least one committee contact before you save.",
    });
  });

  it("gives its own English sentence to a refusal that has none", async () => {
    stubRoutes(
      () => okJson(OPEN_DRAFT),
      () => refusedWith("no_such_code"),
    );
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Could not save the competition details. Try again.",
    });
  });

  it("says in English that the request could not be sent", async () => {
    stubRoutes(
      () => okJson(OPEN_DRAFT),
      () => {
        throw new TypeError("offline");
      },
    );
    await mountEditor();

    expect(await save()).toEqual({
      ok: false,
      errorMessage: "Could not send the request because of a connection problem.",
    });
  });

  it("hands its language to the check of a typed minimum", async () => {
    stubRoutes(() => okJson(PUBLISHED));
    await mountEditor();

    fireEvent.change(screen.getByLabelText("Minimum participants"), { target: { value: "9" } });

    expect(
      screen.getByText("The minimum number of participants can only be lowered."),
    ).toBeTruthy();
  });
});

const WAIT_AND_PRIZE_WORDING = [
  {
    language: "id",
    loading: "Memuat cabang lomba",
    add: "Tambah cabang lomba",
    saveFirstOfOnly: "Simpan detail lomba dulu untuk mengisi hadiahnya.",
    saveFirstOfSeveral: "Simpan cabang ini dulu untuk mengisi hadiahnya.",
  },
  {
    language: "en",
    loading: "Loading competition branches",
    add: "Add competition branch",
    saveFirstOfOnly: "Save the competition details first to fill in the prizes.",
    saveFirstOfSeveral: "Save this branch first to fill in its prizes.",
  },
] as const;

describe("the wait and the prizes of the branch editor in both languages", () => {
  it.each(WAIT_AND_PRIZE_WORDING)("names the wait in $language", async ({ language, loading }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    await mountEditor(language);

    expect(screen.getByLabelText(loading)).toBeTruthy();
  });

  it.each(WAIT_AND_PRIZE_WORDING)(
    "asks in $language for a save of the first branch before its prizes",
    async ({ language, add, saveFirstOfOnly }) => {
      stubRoutes(() => okJson({ categories: [], locked: false }));
      await mountEditor(language);

      fireEvent.click(screen.getByRole("button", { name: add }));

      expect(screen.getByText(saveFirstOfOnly)).toBeTruthy();
    },
  );

  it.each(WAIT_AND_PRIZE_WORDING)(
    "asks in $language for a save of a second branch before its prizes",
    async ({ language, add, saveFirstOfSeveral }) => {
      stubRoutes(() => okJson(OPEN_DRAFT));
      await mountEditor(language);

      fireEvent.click(screen.getByRole("button", { name: add }));

      expect(screen.getByText(saveFirstOfSeveral)).toBeTruthy();
    },
  );
});
