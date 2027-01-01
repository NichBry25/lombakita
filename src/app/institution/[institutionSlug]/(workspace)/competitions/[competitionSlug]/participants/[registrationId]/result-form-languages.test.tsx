// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { ResultForm } from "./result-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

type Control = "save" | "publish" | "unpublish";

const BUTTONS: Record<AppLanguage, Record<Control, string>> = {
  id: { save: "Simpan", publish: "Terbitkan", unpublish: "Batalkan" },
  en: { save: "Save", publish: "Publish", unpublish: "Unpublish" },
};

const showForm = (
  language: AppLanguage,
  initialStatus: "draft" | "published",
  team: { name: string; members: number } | null = null,
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <ResultForm
          expectedUserId="user_1"
          apiBasePath="/api/result"
          initialStatus={initialStatus}
          initialLabel="Juara 1"
          initialNotes={null}
          initialIsWinner={false}
          registrationType={team ? "team" : "individual"}
          teamName={team?.name ?? null}
          activeMemberCount={team?.members ?? null}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const press = (language: AppLanguage, control: Control) => {
  showForm(language, control === "unpublish" ? "published" : "draft");
  fireEvent.click(screen.getByRole("button", { name: BUTTONS[language][control] }));
};

const refuseWith = (code: string) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code, message: "server text" } }), { status: 409 }),
    ),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the result form in English", () => {
  it("names the draft fields", () => {
    showForm("en", "draft", { name: "Alpha", members: 1 });

    expect(screen.getByRole("heading", { name: "Competition result" })).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("Team:", { exact: false })).toBeTruthy();
    expect(screen.getByText("(1 member)")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Result label/ }).getAttribute("placeholder")).toBe(
      "e.g. First place, Finalist, Winner",
    );
    expect(screen.getByText("Required before publishing.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Result notes/ })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Show as a winner on the public page" }));
    expect(
      screen.getByText("The result label and the winner's name will be visible to the public."),
    ).toBeTruthy();
  });

  it("names the published result", () => {
    showForm("en", "published");

    expect(screen.getByText("Published")).toBeTruthy();
    expect(screen.getByText("Result label")).toBeTruthy();
    expect(screen.getByText("Result notes")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpublish" })).toBeTruthy();
  });

  it.each([
    ["save", "Saved as a draft."],
    ["publish", "Result published."],
    ["unpublish", "Result unpublished. It is a draft again."],
  ] as const)("says what happened after %s", async (control, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );

    press("en", control);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["save", "Could not save because of a connection problem."],
    ["publish", "Could not publish because of a connection problem."],
    ["unpublish", "Could not unpublish because of a connection problem."],
  ] as const)("reports a lost connection on %s", async (control, sentence) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );

    press("en", control);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "result_registration_not_found",
      "save",
      "Pendaftaran tidak ditemukan.",
      "The registration was not found.",
    ],
    [
      "result_registration_cancelled",
      "publish",
      "Pendaftaran ini dibatalkan, jadi hasilnya tidak dapat diterbitkan.",
      "This registration was canceled, so its result cannot be published.",
    ],
    [
      "result_competition_cancelled",
      "save",
      "Lomba ini dibatalkan, jadi hasilnya tidak dapat disimpan atau diterbitkan.",
      "This competition was canceled, so its result cannot be saved or published.",
    ],
    [
      "result_already_published",
      "save",
      "Hasil sudah diterbitkan. Batalkan publikasi sebelum mengubahnya.",
      "The result is already published. Unpublish it to change it.",
    ],
    [
      "result_label_required",
      "publish",
      "Simpan label hasil sebagai draf sebelum menerbitkan.",
      "Save the result label as a draft before you publish.",
    ],
    [
      "result_own_place",
      "unpublish",
      "Anda tidak dapat mengubah atau menerbitkan hasil untuk pendaftaran Anda sendiri. Minta pemilik atau staf lain untuk melakukannya.",
      "You cannot change or publish the result of your own registration. Ask another owner or staff member to do it.",
    ],
    [
      "result_actor_is_entrant",
      "publish",
      "Anda terdaftar di lomba ini, jadi tidak dapat mengubah atau menerbitkan hasil peserta lain. Minta pemilik atau staf lain untuk melakukannya.",
      "You are registered for this competition, so you cannot change or publish the results of other participants. Ask another owner or staff member to do it.",
    ],
    [
      "competition_frozen",
      "unpublish",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
  ] as const)("says %s after %s", async (code, control, indonesian, english) => {
    refuseWith(code);
    press("id", control);
    expect(await screen.findByText(indonesian)).toBeTruthy();
    cleanup();

    press("en", control);
    expect(await screen.findByText(english)).toBeTruthy();
  });

  it.each([
    ["save", "Gagal menyimpan. Coba lagi.", "Could not save. Try again."],
    ["publish", "Gagal mempublikasikan. Coba lagi.", "Could not publish. Try again."],
    ["unpublish", "Gagal membatalkan publikasi. Coba lagi.", "Could not unpublish. Try again."],
  ] as const)(
    "falls back on %s for a code without a sentence",
    async (control, indonesian, english) => {
      refuseWith("some_new_code");
      press("id", control);
      expect(await screen.findByText(indonesian)).toBeTruthy();
      cleanup();

      press("en", control);
      expect(await screen.findByText(english)).toBeTruthy();
    },
  );
});
