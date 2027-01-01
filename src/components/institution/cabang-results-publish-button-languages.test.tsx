// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CabangResultsPublishButton } from "./cabang-results-publish-button";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/institution/seed-academy/competitions/lomba/participants",
}));

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const show = (isOnlyCabang = false) =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <CabangResultsPublishButton
          expectedUserId="user_1"
          institutionSlug="seed-academy"
          competitionId="comp_1"
          categoryId="cat_4"
          categoryTitle="Fisika"
          isOnlyCabang={isOnlyCabang}
          publishWaitMessage={null}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const ask = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Publish all results" }));
  return screen.findByRole("dialog");
};

const publishAll = async (answer: () => Promise<Response>) => {
  vi.stubGlobal("fetch", vi.fn(answer));
  show();
  const dialog = await ask();
  fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("publishing all results in English", () => {
  it.each([
    [
      false,
      "Publish all results of this branch?",
      "All draft results in the branch Fisika are published and every participant is notified. Drafts without a result are skipped.",
    ],
    [
      true,
      "Publish all results?",
      "All draft results are published and every participant is notified. Drafts without a result are skipped.",
    ],
  ])("asks before it publishes (only branch %s)", async (isOnlyCabang, title, body) => {
    show(isOnlyCabang);

    const dialog = await ask();

    expect(within(dialog).getByText(title)).toBeTruthy();
    expect(within(dialog).getByText(body)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it.each([
    [0, 0, "There are no draft results to publish yet."],
    [1, 0, "1 result published."],
    [3, 1, "3 results published. 1 draft without a result was skipped."],
    [1, 2, "1 result published. 2 drafts without a result were skipped."],
  ])("counts %i published and %i skipped", async (publishedCount, skipped, sentence) => {
    await publishAll(async () =>
      jsonResponse(200, { publishedCount, skippedWithoutLabelCount: skipped }),
    );

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["an unknown code", async () => jsonResponse(500, { error: { code: "x", message: "y" } })],
    [
      "a lost connection",
      async (): Promise<Response> => {
        throw new Error("offline");
      },
    ],
  ])("says that %s published nothing", async (_name, answer) => {
    await publishAll(answer);

    expect(await screen.findByText("Could not publish the results. Try again.")).toBeTruthy();
  });

  it.each([
    ["result_category_not_found", "The branch was not found in this competition."],
    [
      "result_publish_before_event_end",
      "All results can be published at once after the event ends.",
    ],
  ])("says the English sentence of %s", async (code, sentence) => {
    await publishAll(async () =>
      jsonResponse(409, { error: { code, message: "Kalimat dari server." } }),
    );

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

const publishAllIn = async (language: AppLanguage, error: object) => {
  const names = {
    id: { open: "Terbitkan semua hasil", confirm: "Terbitkan" },
    en: { open: "Publish all results", confirm: "Publish" },
  }[language];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(409, { error })),
  );
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CabangResultsPublishButton
          expectedUserId="user_1"
          institutionSlug="seed-academy"
          competitionId="comp_1"
          categoryId="cat_4"
          categoryTitle="Fisika"
          isOnlyCabang={false}
          publishWaitMessage={null}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: names.open }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: names.confirm }));
};

describe("every refusal in both languages", () => {
  const WITH_END = { eventEndAt: "2027-01-02T10:00:00.000Z" };
  const WITHOUT_END = { eventEndAt: null };

  // As [code, the details, Indonesian, English].
  const REFUSALS = [
    [
      "result_category_not_found",
      undefined,
      "Cabang tidak ditemukan di lomba ini.",
      "The branch was not found in this competition.",
    ],
    [
      "result_publish_before_event_end",
      WITH_END,
      "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir pada 2 Januari 2027 pukul 17.00.",
      "All results can be published at once after the event ends on 2 January 2027 at 17:00.",
    ],
    [
      "result_publish_before_event_end",
      WITHOUT_END,
      "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir.",
      "All results can be published at once after the event ends.",
    ],
    [
      "result_publish_before_event_end",
      undefined,
      "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir.",
      "All results can be published at once after the event ends.",
    ],
    [
      "a_code_without_a_sentence",
      undefined,
      "Hasil gagal diterbitkan. Coba lagi.",
      "Could not publish the results. Try again.",
    ],
  ] as const;

  const CASES = REFUSALS.flatMap(([code, details, indonesian, english]) => [
    ["id", code, details, indonesian] as const,
    ["en", code, details, english] as const,
  ]);

  it.each(CASES)("says in %s why %s, with %j", async (language, code, details, sentence) => {
    await publishAllIn(language, { code, message: "Kalimat dari server.", details });

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});
