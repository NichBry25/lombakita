// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { InstitutionWorkspaceShell } from "./institution-workspace-shell";

const { routerReplace } = vi.hoisted(() => ({ routerReplace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: routerReplace }),
  usePathname: () => "/institution/create",
}));

const fetchStub = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

const answerWith = (status: number, body: unknown) => {
  fetchStub.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
};

const answerRefusal = (code: string) => answerWith(403, { error: { code, message: "x" } });

const answerCreated = () => answerWith(201, { institution: { slug: "ruang-uji" } });

const FORM_NAMES = {
  id: {
    name: /^Nama institusi/,
    kind: "Jenis institusi (wajib)",
    personal: "Pribadi",
    create: "Buat institusi",
  },
  en: {
    name: /^Institution name/,
    kind: "Institution type (required)",
    personal: "Personal",
    create: "Create institution",
  },
} as const;

const renderForm = (language: AppLanguage = "en", returnPath: string | null = null) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionWorkspaceShell expectedUserId="u1" returnPath={returnPath} />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const submit = (language: AppLanguage = "en", name = "Ruang Uji") => {
  const names = FORM_NAMES[language];
  fireEvent.change(screen.getByLabelText(names.name), { target: { value: name } });
  fireEvent.click(screen.getByRole("combobox", { name: names.kind }));
  fireEvent.click(screen.getByRole("option", { name: names.personal }));
  fireEvent.click(screen.getByRole("button", { name: names.create }));
};

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

beforeEach(() => {
  vi.stubGlobal("fetch", fetchStub);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the form that creates an institution in English", () => {
  it("names its parts", () => {
    renderForm();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Create institution");
    expect(
      screen.getByText(
        "Fill in the identity of the institution. You can leave the slug empty and we will create it automatically.",
      ),
    ).toBeTruthy();
    expect(screen.getByPlaceholderText("Example: Universitas Nusantara")).toBeTruthy();
    expect(screen.getByLabelText(/^Slug/)).toBeTruthy();
    expect(
      screen.getByText(
        "Choose Personal if you organize in your own name. You can change the institution name and address later in the settings.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to Organizer Dashboard" })).toBeTruthy();
    const guideLink = screen.getByRole("link", { name: "About institutions" });
    expect(guideLink.getAttribute("href")).toBe("/en/panduan#ruang-kerja");
  });

  it("names the five kinds and asks for one", async () => {
    renderForm();

    const combobox = screen.getByRole("combobox", { name: "Institution type (required)" });
    expect(combobox.textContent).toBe("Choose institution type");
    fireEvent.click(combobox);
    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Personal",
      "Company",
      "Foundation",
      "University",
      "Campus organization",
    ]);

    fireEvent.keyDown(options[0]!, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Create institution" }));

    expect(await screen.findByText("Choose an institution type.")).toBeTruthy();
  });

  it("refuses a name that is too short", async () => {
    renderForm();

    submit("en", "a");

    expect(
      await screen.findByText("The institution name needs at least 2 characters."),
    ).toBeTruthy();
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it("says that it is creating the institution", async () => {
    fetchStub.mockReturnValue(new Promise(() => {}));
    renderForm();

    submit();

    expect(await screen.findByText("Creating the institution…")).toBeTruthy();
  });

  it("says that the institution was created and opens its English page", async () => {
    answerCreated();
    renderForm();

    submit();

    expect(await screen.findByText("Institution created.")).toBeTruthy();
    expect(routerReplace).toHaveBeenCalledWith("/en/institution/ruang-uji");
  });

  it("returns to a path that has no English address as it is", async () => {
    answerCreated();
    renderForm("en", "/klaim/competition-1");

    submit();

    await waitFor(() => expect(routerReplace).toHaveBeenCalledWith("/klaim/competition-1"));
  });
});

describe("every refusal in both languages", () => {
  const REFUSALS: [string, string, string][] = [
    [
      "recruiter_role_not_verified",
      "Verifikasi akun penyelenggara Anda terlebih dahulu untuk membuat institusi.",
      "Verify your organizer account first to create an institution.",
    ],
    [
      "recruiter_tier_insufficient",
      "Akun Anda belum menjadi penyelenggara terverifikasi. Selesaikan verifikasi penyelenggara untuk dapat membuat institusi.",
      "Your account is not a verified organizer yet. Complete organizer verification to create an institution.",
    ],
    [
      "recruiter_institution_limit_reached",
      "Satu akun hanya dapat memiliki 3 institusi.",
      "One account can have only 3 institutions.",
    ],
    [
      "institution_invalid_value",
      "Periksa nama institusi dan slug lalu coba lagi.",
      "Check the institution name and the slug, then try again.",
    ],
    [
      "institution_display_name_reserved",
      "Nama institusi ini tidak dapat digunakan. Pilih nama lain.",
      "This institution name cannot be used. Choose another name.",
    ],
    [
      "institution_slug_reserved",
      "Slug ini tidak dapat digunakan. Pilih slug lain.",
      "This slug cannot be used. Choose another slug.",
    ],
    [
      "institution_create_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat membuat institusi baru. Institusi yang sudah Anda kelola tetap ada. Hubungi staf Lombakita lewat halaman Kontak jika ada pertanyaan.",
      "Staff removed the trusted status of your account, so you cannot create a new institution. The institutions you already manage remain. Contact Lombakita staff through the Contact page if you have questions.",
    ],
    [
      "account_deactivated",
      "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
      "The data of this account has been deleted. This action is not available.",
    ],
    [
      "institution_slug_conflicts_with_username",
      "Alamat institusi ini sama dengan username sebuah akun. Ubah nama institusi atau isi slug lain.",
      "This institution address is the same as the username of an account. Change the institution name or enter another slug.",
    ],
    [
      "a_code_without_a_sentence",
      "Permintaan institusi gagal diproses.",
      "Could not process the institution request.",
    ],
  ];

  const CASES = REFUSALS.flatMap(([code, indonesian, english]) => [
    { code, language: "id" as const, sentence: indonesian },
    { code, language: "en" as const, sentence: english },
  ]);

  it.each(CASES)("$code in $language", async ({ code, language, sentence }) => {
    answerRefusal(code);
    renderForm(language);

    submit(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", "Gagal mengirim permintaan karena gangguan koneksi."],
    ["en", "Could not send the request because of a connection problem."],
  ] as const)("a lost connection in %s", async (language, sentence) => {
    fetchStub.mockRejectedValue(new Error("offline"));
    renderForm(language);

    submit(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a sentence any route can send, on the institution form in English", () => {
  it("reads in English", async () => {
    answerRefusal("unauthenticated");
    renderForm();

    submit();

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
