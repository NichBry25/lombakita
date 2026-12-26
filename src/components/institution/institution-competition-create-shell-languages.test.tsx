// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { InstitutionCompetitionCreateShell } from "./institution-competition-create-shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/institution/seed-academy/competitions/new",
}));

const NAMES = {
  id: { title: /Judul/, topic: "Hukum", next: "Lanjut" },
  en: { title: /Title/, topic: "Law", next: "Continue" },
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const mount = (language: AppLanguage = "en") =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionCreateShell
            institutionSlug="seed-academy"
            expectedUserId="user_recruiter"
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const typeTitleAndPickTopic = (language: AppLanguage) => {
  const names = NAMES[language];
  fireEvent.change(screen.getByLabelText(names.title), { target: { value: "Lomba Baru 2026" } });
  fireEvent.click(screen.getByRole("option", { name: names.topic, hidden: true }));
};

const create = (answer: () => Promise<Response>, language: AppLanguage = "en") => {
  vi.stubGlobal("fetch", vi.fn(answer));
  mount(language);
  typeTitleAndPickTopic(language);
  fireEvent.click(screen.getByRole("button", { name: NAMES[language].next }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the form that creates a competition in English", () => {
  it("heads its cards and labels its fields", () => {
    mount();

    expect(screen.getByRole("heading", { level: 1, name: "Create competition" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Main information" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Committee contacts" })).toBeTruthy();
    expect(screen.getByText("5 to 200 characters.")).toBeTruthy();
    expect(screen.getByText("Use lowercase letters, numbers and hyphens.")).toBeTruthy();
    expect(screen.getByLabelText(/Description/)).toBeTruthy();
    expect(screen.getByLabelText(/Slug/)).toBeTruthy();
    expect(screen.getByLabelText("Guidebook link")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload guidebook" }).textContent).toBe("Upload");
    expect(screen.getByRole("button", { name: "Add committee contacts" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to Competitions" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Main information" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Committee contacts" })).toBeTruthy();
  });

  it("asks for the title and a topic first", async () => {
    mount();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(
      await screen.findByText("Fill in the Title and choose at least one topic first."),
    ).toBeTruthy();
  });

  it("says that the competition is being created", async () => {
    create(() => new Promise<Response>(() => {}));

    expect(await screen.findByText("Creating the competition…")).toBeTruthy();
  });

  it("says a lost connection", async () => {
    create(async () => {
      throw new Error("offline");
    });

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

describe("the sections of the form that creates a competition in English", () => {
  it("names the documents card, the poster and the hint of the contacts", () => {
    mount();

    expect(screen.getByRole("heading", { name: "Competition documents" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Competition documents" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Competition posters" })).toBeTruthy();
    expect(
      screen.getByText(
        "Up to 10 images in one of these formats: JPEG, PNG or WebP, each up to 8 MB. The first image becomes the card cover and the link preview image.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "People that participants can contact, up to 10. The number is shown on the competition page and opens WhatsApp.",
      ),
    ).toBeTruthy();
  });

  it("explains the guidebook link and why a link is refused", async () => {
    create(async () =>
      jsonResponse(400, {
        error: { code: "competition_invalid_value", details: { fields: ["guidebookUrl"] } },
      }),
    );

    expect(
      screen.getByText("A link to the competition guidebook. Lombakita does not store the file."),
    ).toBeTruthy();
    expect(
      await screen.findByText(
        "The guidebook link must be a full address that starts with http:// or https://, without spaces.",
      ),
    ).toBeTruthy();
  });

  it("hands its language to the save of topics changed after a failed upload", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/competitions") {
        return jsonResponse(201, { competition: { id: "comp_new", slug: "lomba-baru" } });
      }
      if (url.endsWith("/image-upload-url")) return jsonResponse(500, {});
      return jsonResponse(409, {
        error: { code: init?.method === "PUT" ? "competition_topics_duplicate" : "unexpected" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    typeTitleAndPickTopic("en");
    const poster = new File(["x"], "poster.png", { type: "image/png" });
    fireEvent.change(document.getElementById("repost-image-input")!, {
      target: { files: [poster] },
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole("option", { name: "Essay", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(await screen.findByText("Each topic can be chosen only once.")).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const REFUSALS: [string, string, string][] = [
    [
      "recruiter_role_not_verified",
      "Verifikasi akun penyelenggara Anda terlebih dahulu untuk membuat lomba.",
      "Verify your organizer account first to create a competition.",
    ],
    [
      "recruiter_tier_insufficient",
      "Selesaikan verifikasi penyelenggara untuk dapat membuat lomba.",
      "Finish organizer verification to create a competition.",
    ],
    [
      "competition_invalid_value",
      "Periksa judul, slug, dan topik lalu coba lagi.",
      "Check the title, the slug and the topics, then try again.",
    ],
    ["competition_topics_invalid", "Pilih minimal satu topik.", "Choose at least one topic."],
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
    [
      "competition_slug_taken",
      "Slug ini sudah dipakai lomba lain di institusi ini. Pilih slug lain.",
      "Another competition in this institution already uses this slug. Choose another slug.",
    ],
    [
      "institution_suspended",
      "Institusi ini sedang ditangguhkan oleh tim Lombakita.",
      "This institution is suspended by Lombakita staff.",
    ],
    ["a_code_without_a_sentence", "Permintaan gagal diproses.", "Could not process the request."],
  ];

  const CASES = REFUSALS.flatMap(([code, indonesian, english]) => [
    { code, language: "id" as const, sentence: indonesian },
    { code, language: "en" as const, sentence: english },
  ]);

  it.each(CASES)("$code in $language", async ({ code, language, sentence }) => {
    create(async () => jsonResponse(409, { error: { code, message: "x" } }), language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});
