// @vitest-environment jsdom
//
// The topic section and the topic field read the language of the page.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionTopicsEditor, saveCompetitionTopics } from "./competition-topics-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const reportPart = vi.fn<ReportCompetitionEditorPart>();

beforeEach(() => {
  reportPart.mockClear();
});

const okJson = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 });

const refusedWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 409 });

const stubRoutes = (list: () => Response, save: () => Response = () => okJson({})) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "PUT" ? save() : list(),
    ),
  );
};

const mountStored = async () => {
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionTopicsEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await act(async () => {});
};

const mountControlled = (value: string[]) => {
  const onChange = vi.fn();
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <CompetitionTopicsEditor value={value} onChange={onChange} />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  return onChange;
};

const topicsPart = (): CompetitionEditorPart => {
  const reports = reportPart.mock.calls.filter(([key]) => key === "topics");
  const part = reports[reports.length - 1]?.[1];
  if (!part) throw new Error("the topics editor reported no part");
  return part;
};

describe("the topic field in English", () => {
  it("names its label, the range, the hint and the picked topics", () => {
    mountControlled(["law", "essay"]);

    expect(screen.getByRole("combobox", { name: /Topics/ })).toBeTruthy();
    expect(screen.getByRole("combobox").getAttribute("placeholder")).toBe("Search topics");
    expect(screen.getByText("Choose 1 to 5")).toBeTruthy();
    expect(screen.getByText("The first topic is shown as the main label.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove topic Law" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove topic Essay" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open the topic list" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open the topic list" }));
    expect(screen.getByRole("button", { name: "Close the topic list" })).toBeTruthy();
  });

  it("says that a search found nothing", () => {
    mountControlled([]);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzzz" } });

    expect(screen.getByText("No topics found.")).toBeTruthy();
  });
});

describe("the topic section in English", () => {
  it("shows its heading and help and counts the picked topics", async () => {
    stubRoutes(() => okJson({ topics: ["law", "essay", "debate", "film", "quiz"] }));

    await mountStored();

    expect(screen.getByRole("heading", { level: 2, name: "Topics" })).toBeTruthy();
    expect(
      screen.getByText("Choose 1 to 5 topics. The first topic is shown as the main label."),
    ).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Law (topic 1)" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("At most 5 topics.");
  });

  it("says that it could not load, in the toast and in place", async () => {
    stubRoutes(() => refusedWith("forbidden"));

    await mountStored();

    expect(screen.getByText("Could not load the topics.")).toBeTruthy();
    expect(
      screen.getByText("Could not load the topics. Reload the page, then try again."),
    ).toBeTruthy();
  });

  it("hands its language to the save", async () => {
    stubRoutes(
      () => okJson({ topics: ["law"] }),
      () => refusedWith("competition_topics_duplicate"),
    );
    await mountStored();

    let result: unknown;
    await act(async () => {
      result = await topicsPart().save();
    });

    expect(result).toEqual({ ok: false, errorMessage: "Each topic can be chosen only once." });
  });

  it("says that the save could not be sent", async () => {
    stubRoutes(
      () => okJson({ topics: ["law"] }),
      () => {
        throw new TypeError("offline");
      },
    );

    const result = await saveCompetitionTopics("org_1", "comp_1", ["law"], "en");

    expect(result).toEqual({
      ok: false,
      errorMessage: "Could not save the topics because of a connection problem.",
    });
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "competition_organizer_contact_missing",
      "Tambahkan minimal satu kontak panitia sebelum menyimpan.",
      "Add at least one committee contact before you save.",
    ],
    [
      "forbidden",
      "Anda tidak memiliki akses ke lomba institusi ini.",
      "You do not have access to the competitions of this institution.",
    ],
    [
      "competition_topics_invalid",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_topics_invalid_value",
      "Pilih topik dari daftar yang tersedia.",
      "Choose topics from the list.",
    ],
    [
      "competition_topics_duplicate",
      "Satu topik hanya dapat dipilih sekali.",
      "Each topic can be chosen only once.",
    ],
    ["competition_topics_too_many", "Maksimal 5 topik.", "At most 5 topics."],
    ["competition_topics_required", "Pilih minimal satu topik.", "Choose at least one topic."],
    [
      "competition_public_edit_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
      "Staff removed the trusted status of your account, so you cannot change the content of a published competition. You can still manage contacts, announcements, proofs of transfer and results.",
    ],
    ["no_such_code", "Gagal menyimpan topik. Coba lagi.", "Could not save the topics. Try again."],
  ])("answers %s", async (code, indonesian, english) => {
    stubRoutes(
      () => okJson({ topics: ["law"] }),
      () => refusedWith(code),
    );

    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      const result = await saveCompetitionTopics("org_1", "comp_1", ["law"], language);

      expect(result).toEqual({ ok: false, errorMessage: sentence });
    }
  });
});

describe("a sentence any route can send, on the topic section in English", () => {
  it("reads in English when the save is refused", async () => {
    stubRoutes(
      () => okJson({ topics: ["law"] }),
      () => refusedWith("unauthenticated"),
    );
    await mountStored();

    let result: unknown;
    await act(async () => {
      result = await topicsPart().save();
    });

    expect(result).toEqual({
      ok: false,
      errorMessage: "Your session has ended. Sign in again, then try again.",
    });
  });
});
