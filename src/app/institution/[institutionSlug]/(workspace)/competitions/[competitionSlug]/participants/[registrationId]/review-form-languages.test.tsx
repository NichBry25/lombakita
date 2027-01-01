// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { ReviewForm } from "./review-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const showForm = (language: AppLanguage, members: number | null = null) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <ReviewForm
          expectedUserId="user_1"
          apiPath="/api/review"
          initialStatus="pending_review"
          initialNotes={null}
          registrationType={members === null ? "individual" : "team"}
          teamName={members === null ? null : "Alpha"}
          activeMemberCount={members}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const save = (language: AppLanguage) => {
  showForm(language);
  fireEvent.click(screen.getByRole("button", { name: language === "en" ? "Save" : "Simpan" }));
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

describe("the internal notes in English", () => {
  it("names the card, its fields and each status", () => {
    showForm("en", 1);

    expect(screen.getByRole("heading", { name: "Notes" })).toBeTruthy();
    expect(screen.getByText("(1 active member)")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Internal notes/ })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("combobox", { name: "Note status: Waiting for review (required)" }),
    );
    const names = within(screen.getByRole("listbox"))
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(names).toEqual(["Waiting for review", "Under review", "Shortlisted", "Rejected"]);
  });

  it("says the notes are saved", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}")),
    );

    save("en");

    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("reports a lost connection", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("offline");
      }),
    );

    save("en");

    expect(await screen.findByText("Could not save because of a connection problem.")).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  it.each([
    [
      "review_registration_not_found",
      "Pendaftaran tidak ditemukan.",
      "The registration was not found.",
    ],
    [
      "review_invalid_payload",
      "Catatan tidak dapat disimpan. Catatan internal paling banyak 5.000 karakter.",
      "The notes cannot be saved. Internal notes can have up to 5,000 characters.",
    ],
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    ["some_new_code", "Gagal menyimpan. Coba lagi.", "Could not save. Try again."],
  ])("says %s", async (code, indonesian, english) => {
    refuseWith(code);
    save("id");
    expect(await screen.findByText(indonesian)).toBeTruthy();
    cleanup();

    save("en");
    expect(await screen.findByText(english)).toBeTruthy();
  });
});
