// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { InstitutionCompetitionsShell } from "./institution-competitions-shell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/institution/seed-academy/competitions",
}));

const DAY = 24 * 60 * 60 * 1000;

const competition = (slug: string, overrides: Record<string, unknown> = {}) => ({
  id: `id_${slug}`,
  slug,
  title: `Judul ${slug}`,
  status: "published",
  eventEndAt: new Date(Date.now() + 30 * DAY).toISOString(),
  createdAt: new Date(Date.now() - DAY).toISOString(),
  ...overrides,
});

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const mount = (answer: () => Promise<Response>, language: AppLanguage = "en") => {
  vi.stubGlobal("fetch", vi.fn(answer));
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionsShell
            institutionSlug="seed-academy"
            institutionName="Seed Academy"
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const mountWith = (competitions: unknown[]) =>
  mount(async () => jsonResponse(200, { competitions }));

const search = (word: string) => {
  fireEvent.change(screen.getByRole("searchbox", { name: "Search competitions" }), {
    target: { value: word },
  });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the competition list of an institution in English", () => {
  it("heads the page and names the way back", async () => {
    mountWith([]);

    expect(screen.getByRole("heading", { level: 1, name: "Competitions" })).toBeTruthy();
    expect(
      screen.getByText("Manage all the competitions published through Seed Academy."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create competition" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Competition list" })).toBeTruthy();
    expect(
      screen.getByRole("searchbox", { name: "Search competitions" }).getAttribute("placeholder"),
    ).toBe("Search title or slug…");
    expect(await screen.findByText("No competitions yet")).toBeTruthy();
  });

  it("offers each filter", async () => {
    mountWith([]);
    await screen.findByText("No competitions yet");

    fireEvent.click(screen.getByRole("button", { name: "Status" }));

    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "All",
      "Draft",
      "Published",
      "Finished",
    ]);
  });

  it("says that the list is empty and offers the first draft", async () => {
    mountWith([]);

    expect(await screen.findByText("No competitions yet")).toBeTruthy();
    expect(screen.getByText("Draft competitions you create will appear here.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create your first draft" })).toBeTruthy();
  });

  it("says that nothing matches and clears the search", async () => {
    mountWith([competition("poster")]);
    await screen.findByText("Judul poster");

    search("nothing");

    expect(screen.getByText("No matching competitions yet")).toBeTruthy();
    expect(screen.getByText("Try another word or status.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByText("Judul poster")).toBeTruthy();
  });

  it("says to try another status when only the filter finds nothing", async () => {
    mountWith([competition("poster")]);
    await screen.findByText("Judul poster");

    fireEvent.click(screen.getByRole("button", { name: "Status" }));
    fireEvent.click(screen.getByRole("option", { name: "Draft" }));

    expect(screen.getByText("Try another status.")).toBeTruthy();
  });

  it("offers to continue a draft and to see the participants of a published row", async () => {
    mountWith([competition("draft-row", { status: "draft" }), competition("live-row")]);

    expect(await screen.findByRole("link", { name: "Continue" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Participants" })).toBeTruthy();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByText("Published")).toBeTruthy();
  });

  it("labels a frozen row and a finished row", async () => {
    mountWith([
      competition("frozen", { frozenAt: "2027-01-05T03:00:00.000Z" }),
      competition("over", { eventEndAt: new Date(Date.now() - DAY).toISOString() }),
    ]);

    expect(await screen.findByText("Under review")).toBeTruthy();
    expect(screen.getByText("Finished")).toBeTruthy();
  });

  it("names the loading rows", () => {
    mount(() => new Promise<Response>(() => {}));

    expect(screen.getByLabelText("Loading competitions")).toBeTruthy();
  });

  it("says a lost connection", async () => {
    mount(async () => {
      throw new Error("offline");
    });

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const REFUSALS: [string, string, string][] = [
    [
      "forbidden",
      "Anda tidak memiliki akses ke lomba institusi ini.",
      "You do not have access to the competitions of this institution.",
    ],
    ["a_code_without_a_sentence", "Permintaan gagal diproses.", "Could not process the request."],
  ];

  const CASES = REFUSALS.flatMap(([code, indonesian, english]) => [
    { code, language: "id" as const, sentence: indonesian },
    { code, language: "en" as const, sentence: english },
  ]);

  it.each(CASES)("$code in $language", async ({ code, language, sentence }) => {
    mount(async () => jsonResponse(403, { error: { code, message: "x" } }), language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a change of the language of the competition list", () => {
  const READ_DELAY_MS = 40;

  const wait = (milliseconds: number) =>
    new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

  const pageIn = (language: AppLanguage) => (
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionsShell
            institutionSlug="seed-academy"
            institutionName="Seed Academy"
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    </LanguageProvider>
  );

  it("does not read the list again and keeps its rows", async () => {
    const fetchMock = vi.fn(async () => {
      await wait(READ_DELAY_MS);
      return jsonResponse(200, { competitions: [competition("poster")] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const view = render(pageIn("id"));
    await screen.findByText("Judul poster");
    const readsBefore = fetchMock.mock.calls.length;

    view.rerender(pageIn("en"));
    await act(() => wait(READ_DELAY_MS * 4));

    expect(fetchMock.mock.calls.length).toBe(readsBefore);
    expect(screen.getByText("Judul poster")).toBeTruthy();
  });

  it("says in English why the waiting first read was refused", async () => {
    let answerTheRead = () => {};
    const theReadWaits = new Promise<void>((resolve) => {
      answerTheRead = resolve;
    });
    const refusedRead = vi.fn(async () => {
      await theReadWaits;
      return jsonResponse(403, { error: { code: "forbidden", message: "x" } });
    });
    vi.stubGlobal("fetch", refusedRead);
    const view = render(pageIn("id"));
    await waitFor(() => expect(refusedRead).toHaveBeenCalled());

    view.rerender(pageIn("en"));
    answerTheRead();

    expect(
      await screen.findByText("You do not have access to the competitions of this institution."),
    ).toBeTruthy();
  });
});
