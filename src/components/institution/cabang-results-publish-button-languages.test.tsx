// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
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

  it.each(["result_category_not_found", "result_publish_before_event_end"])(
    "shows the server's own sentence for %s as it stands",
    async (code) => {
      await publishAll(async () =>
        jsonResponse(409, { error: { code, message: "Kalimat dari server." } }),
      );

      expect(await screen.findByText("Kalimat dari server.")).toBeTruthy();
    },
  );
});
