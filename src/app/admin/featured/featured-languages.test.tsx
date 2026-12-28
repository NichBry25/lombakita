// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";

const { databaseRows } = vi.hoisted(() => ({ databaseRows: [] as unknown[] }));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: vi.fn() }));
vi.mock("@/server/db/client", () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        innerJoin: () => ({ where: () => ({ orderBy: async () => databaseRows }) }),
      }),
    }),
  }),
}));

import AdminFeaturedPage from "./page";
import { FeaturedRowForm } from "./featured-row-form";

const rowOf = (id: string, title: string, institution: string) => ({
  id,
  title,
  isFeatured: false,
  featuredOrder: null,
  institutionSlug: institution.toLowerCase().replace(/ /g, "-"),
  institutionName: institution,
});

type SentRequest = { url: string; body: unknown };
const sent: SentRequest[] = [];
let answer: (body: { isFeatured: boolean; featuredOrder: number | null }) => Response = (body) =>
  new Response(JSON.stringify(body));

vi.stubGlobal(
  "fetch",
  vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    sent.push({ url: String(input), body });
    return answer(body);
  }),
);

beforeEach(() => {
  databaseRows.length = 0;
  sent.length = 0;
  answer = (body) => new Response(JSON.stringify(body));
});

afterEach(() => {
  cleanup();
});

const showPageIn = async (language: AppLanguage) => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  const page = await AdminFeaturedPage();
  return render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

describe("the featured competitions page on an English page", () => {
  it("names the page, the count, the table and its search", async () => {
    databaseRows.push(rowOf("c1", "Olimpiade", "Universitas Satu"));
    databaseRows.push(rowOf("c2", "Lomba Esai", "Juara Dua"));
    await showPageIn("en");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Featured competitions2 published",
    );
    expect(
      screen.getByText("Choose which competitions appear first on the competitions page."),
    ).toBeTruthy();
    expect(screen.getByText("2 published")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Featured competitions" })).toBeTruthy();
    const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
    expect(headers).toEqual(["Title", "Institution", "Order", "Actions"]);
    const field = screen.getByRole("combobox", { name: "Search competitions or institutions" });
    expect(field.getAttribute("placeholder")).toBe("Competition title, institution name or both");
    expect(screen.getAllByRole("checkbox", { name: "Featured" })).toHaveLength(2);
    expect(
      screen.getAllByRole("spinbutton", { name: "Featured order" })[0]?.getAttribute("placeholder"),
    ).toBe("Order");
    expect(screen.getAllByRole("button", { name: "Save" })).toHaveLength(2);
  });

  it("names the kinds of a suggestion and counts what a search keeps", async () => {
    databaseRows.push(rowOf("c1", "Olimpiade Satu", "Universitas Satu"));
    databaseRows.push(rowOf("c2", "Lomba Esai", "Juara Dua"));
    await showPageIn("en");
    const field = screen.getByRole("combobox", { name: "Search competitions or institutions" });

    fireEvent.change(field, { target: { value: "Satu" } });
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    fireEvent.submit(field.closest("form") as HTMLFormElement);

    expect(options).toEqual([
      "InstitutionUniversitas Satuuniversitas-satu",
      "CompetitionOlimpiade SatuUniversitas Satu",
    ]);
    expect(screen.getByRole("status").textContent).toBe("1 of 2 competitions for “Satu”Show all");
  });

  it("counts one competition in the singular and says when none matches", async () => {
    databaseRows.push(rowOf("c1", "Olimpiade", "Universitas Satu"));
    await showPageIn("en");
    const field = screen.getByRole("combobox", { name: "Search competitions or institutions" });

    fireEvent.change(field, { target: { value: "tidak ada" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);

    expect(screen.getByRole("status").textContent).toBe(
      "0 of 1 competition for “tidak ada”Show all",
    );
    expect(screen.getByText("No competition matches this search.")).toBeTruthy();
  });

  it("says when nothing is published", async () => {
    await showPageIn("en");

    expect(screen.getByText("No published competitions yet")).toBeTruthy();
    expect(
      screen.getByText("A competition can be chosen once its status is Published."),
    ).toBeTruthy();
  });

  it("reads in Indonesian as before", async () => {
    databaseRows.push(rowOf("c1", "Olimpiade", "Universitas Satu"));
    await showPageIn("id");

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Lomba unggulan1 terbit");
    expect(screen.getByText("1 terbit")).toBeTruthy();
  });
});

const showFormIn = (language: AppLanguage, initialFeaturedOrder: number | null = null) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <FeaturedRowForm
          competitionId="c1"
          initialIsFeatured={false}
          initialFeaturedOrder={initialFeaturedOrder}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const orderFieldIn = (language: AppLanguage) =>
  screen.getByRole("spinbutton", {
    name: language === "en" ? "Featured order" : "Urutan unggulan",
  });

const saveIn = (language: AppLanguage) =>
  fireEvent.click(screen.getByRole("button", { name: language === "en" ? "Save" : "Simpan" }));

describe("a row of the featured competitions on an English page", () => {
  it("confirms a competition that was added", async () => {
    showFormIn("en");
    fireEvent.click(screen.getByRole("checkbox", { name: "Featured" }));

    saveIn("en");

    expect(await screen.findByText("Featured setting saved.")).toBeTruthy();
    expect(sent).toEqual([
      {
        url: "/api/platform-ops/competitions/c1/featured",
        body: { isFeatured: true, featuredOrder: null },
      },
    ]);
  });

  it("confirms a competition that was moved", async () => {
    showFormIn("en", 2);
    fireEvent.change(orderFieldIn("en"), { target: { value: "1" } });

    saveIn("en");

    expect(await screen.findByText("Featured setting saved.")).toBeTruthy();
    expect(sent[0]?.body).toEqual({ isFeatured: false, featuredOrder: 1 });
  });

  it("says that the connection broke", async () => {
    answer = () => {
      throw new TypeError("Failed to fetch");
    };
    showFormIn("en");

    saveIn("en");

    expect(await screen.findByText("Something went wrong with the network.")).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const conflictId =
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.";
  const conflictEn =
    "You cannot act on this institution because your account has requested its verification, been invited to it or been a member of it.";

  it.each([
    [
      "invalid_competition_id",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    ["invalid_body", "Urutan harus berupa bilangan bulat.", "The order must be a whole number."],
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "competition_not_published",
      "Hanya lomba berstatus terbit yang dapat dijadikan unggulan. Muat ulang halaman untuk melihat status terbaru.",
      "Only competitions with the status Published can be featured. Reload the page to see the latest status.",
    ],
    [
      "operator_actor_not_found",
      "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
      "Your account was not found. Sign in again to continue.",
    ],
    [
      "operator_actor_not_platform_ops",
      "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
      "Your account no longer has the role that this action needs.",
    ],
    [
      "operator_actor_suspended",
      "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
      "Your account is suspended by Lombakita staff.",
    ],
    ["operator_actor_conflicted", conflictId, conflictEn],
    [
      "a_code_with_no_sentence",
      "Pengaturan unggulan gagal disimpan. Coba lagi.",
      "Could not save the featured setting. Try again.",
    ],
  ])("says the refusal %s", async (code, indonesian, english) => {
    answer = () => new Response(JSON.stringify({ error: { code } }), { status: 409 });
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      showFormIn(language);
      saveIn(language);
      await waitFor(() => expect(screen.getByText(sentence)).toBeTruthy());
      cleanup();
    }
  });
});

describe("a deleted institution on the featured competitions page", () => {
  const showWithDeletedInstitution = async (language: "id" | "en") => {
    databaseRows.push(rowOf("c1", "Olimpiade", "Institusi dihapus"));
    databaseRows.push(rowOf("c2", "Lomba Esai", "Juara Dua"));
    await showPageIn(language);
  };

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("is named in its cell in %s", async (language, shownName) => {
    await showWithDeletedInstitution(language);

    const rows = screen.getAllByRole("row").slice(1);

    expect(rows[0]?.textContent).toContain(shownName);
  });

  it.each([
    ["id", "Institusi dihapus"],
    ["en", "Deleted institution"],
  ] as const)("is found by the shown name in %s", async (language, shownName) => {
    await showWithDeletedInstitution(language);
    const field = screen.getByRole("combobox");

    fireEvent.change(field, { target: { value: shownName } });
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    fireEvent.submit(field.closest("form") as HTMLFormElement);

    expect(options[0]).toContain(shownName);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain("Olimpiade");
    expect(rows[0]?.textContent).toContain(shownName);
  });
});
