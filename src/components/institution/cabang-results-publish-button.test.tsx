// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "@/lib/language/words/organizer-competition-page-words";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CabangResultsPublishButton } from "./cabang-results-publish-button";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh/participants",
}));

const PUBLISH_URL = "/api/v1/institutions/institusi-contoh/competitions/comp_1/results/publish";
const BODY =
  "Semua hasil berstatus draf di cabang Fisika diterbitkan dan setiap peserta diberi tahu. Draf tanpa hasil dilewati.";

const responseOf = (status: number, body: unknown): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

type FetchCall = { url: string; init: RequestInit | undefined };

const stubFetchWith = (answer: () => Promise<Response>): FetchCall[] => {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return answer();
    }),
  );
  return calls;
};

const renderButton = (isOnlyCabang = false, publishWaitMessage: string | null = null) =>
  render(
    <UIPrimitivesProvider>
      <CabangResultsPublishButton
        expectedUserId="user_1"
        institutionSlug="institusi-contoh"
        competitionId="comp_1"
        categoryId="cat_4"
        categoryTitle="Fisika"
        isOnlyCabang={isOnlyCabang}
        publishWaitMessage={publishWaitMessage}
      />
    </UIPrimitivesProvider>,
  );

const WAIT_SENTENCE =
  "Semua hasil dapat diterbitkan sekaligus setelah acara berakhir pada 2 Januari 2027 pukul 17.00.";

const openDialog = async (): Promise<HTMLElement> => {
  fireEvent.click(screen.getByRole("button", { name: "Terbitkan semua hasil" }));
  return screen.findByRole("dialog", { name: "Terbitkan semua hasil cabang ini?" });
};

beforeEach(() => {
  refresh.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CabangResultsPublishButton", () => {
  it("publishes every draft of the cabang and counts them", async () => {
    let release: (response: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const calls = stubFetchWith(() => held);

    renderButton();
    const dialog = await openDialog();
    expect(within(dialog).getByText(BODY)).toBeTruthy();

    const confirm = within(dialog).getByRole("button", { name: "Terbitkan" });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBe("true"));

    release(responseOf(200, { publishedCount: 3, skippedWithoutLabelCount: 1 }));

    expect(
      await screen.findByText("3 hasil diterbitkan. 1 draf tanpa hasil dilewati."),
    ).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(PUBLISH_URL);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.body).toBe('{"categoryId":"cat_4"}');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks to publish all results without naming a cabang when the competition holds one", async () => {
    stubFetchWith(async () => responseOf(200, { publishedCount: 1, skippedWithoutLabelCount: 0 }));

    renderButton(true);
    fireEvent.click(screen.getByRole("button", { name: "Terbitkan semua hasil" }));
    const dialog = await screen.findByRole("dialog", { name: "Terbitkan semua hasil?" });

    expect(
      within(dialog).getByText(
        "Semua hasil berstatus draf diterbitkan dan setiap peserta diberi tahu. Draf tanpa hasil dilewati.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/cabang/i)).toBeNull();
  });

  it("says when there was nothing to publish", async () => {
    stubFetchWith(async () => responseOf(200, { publishedCount: 0, skippedWithoutLabelCount: 0 }));

    renderButton();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Terbitkan" }));

    expect(await screen.findByText("Belum ada hasil draf untuk diterbitkan.")).toBeTruthy();
  });

  it("shows the route's sentence for a cabang that is not there", async () => {
    stubFetchWith(async () =>
      responseOf(404, {
        error: {
          code: "result_category_not_found",
          message: "Cabang tidak ditemukan di lomba ini.",
        },
      }),
    );

    renderButton();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Terbitkan" }));

    expect(await within(dialog).findByText("Cabang tidak ditemukan di lomba ini.")).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();

    cleanup();
    stubFetchWith(async () =>
      responseOf(409, { error: { code: "competition_frozen", message: "x" } }),
    );

    renderButton();
    const otherDialog = await openDialog();
    fireEvent.click(within(otherDialog).getByRole("button", { name: "Terbitkan" }));

    expect(
      await within(otherDialog).findByText("Hasil gagal diterbitkan. Coba lagi."),
    ).toBeTruthy();
  });

  it("shows the route's sentence to a host who holds an entry", async () => {
    const sentence = "Anda peserta lomba ini.";
    stubFetchWith(async () =>
      responseOf(403, { error: { code: "result_actor_is_entrant", message: sentence } }),
    );

    renderButton();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Terbitkan" }));

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("words the refusal to a host who holds an entry in English on an English page", async () => {
    stubFetchWith(async () =>
      responseOf(403, {
        error: { code: "result_actor_is_entrant", message: "Anda peserta lomba ini." },
      }),
    );

    render(
      <LanguageProvider language="en">
        <UIPrimitivesProvider>
          <CabangResultsPublishButton
            expectedUserId="user_1"
            institutionSlug="institusi-contoh"
            competitionId="comp_1"
            categoryId="cat_4"
            categoryTitle="Fisika"
            isOnlyCabang
            publishWaitMessage={null}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Publish all results" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish all results?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));

    expect(
      await within(dialog).findByText(
        "You are registered for this competition, so you cannot change or publish the results of other participants. Ask another owner or staff member to do it.",
      ),
    ).toBeTruthy();
    expect(within(dialog).queryByText("Anda peserta lomba ini.")).toBeNull();
  });

  it("is dimmed before the event end with the line beside it", () => {
    renderButton(false, WAIT_SENTENCE);

    const button = screen.getByRole("button", { name: "Terbitkan semua hasil" });
    const line = screen.getByText(WAIT_SENTENCE);

    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe(line.id);
    expect(line.id).not.toBe("");
    expect(line.classList.contains("participant-summary-withheld")).toBe(true);
  });

  it("opens nothing when pressed before the event end", () => {
    const calls = stubFetchWith(async () => responseOf(200, {}));
    renderButton(false, WAIT_SENTENCE);

    fireEvent.click(screen.getByRole("button", { name: "Terbitkan semua hasil" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("shows no line once the event has ended", () => {
    renderButton(false, null);

    const button = screen.getByRole("button", { name: "Terbitkan semua hasil" });

    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(button.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByText(/setelah acara berakhir/)).toBeNull();
  });

  it("shows the server's line when it refuses before the event end", async () => {
    stubFetchWith(async () =>
      responseOf(409, {
        error: {
          code: "result_publish_before_event_end",
          message: WAIT_SENTENCE,
          details: { eventEndAt: "2027-01-02T10:00:00.000Z" },
        },
      }),
    );

    renderButton();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Terbitkan" }));

    expect(await within(dialog).findByText(WAIT_SENTENCE)).toBeTruthy();
    expect(within(dialog).queryByText("Hasil gagal diterbitkan. Coba lagi.")).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
});

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each(["id", "en"] as const)("a publish for another account, in %s", (language) => {
  const words = ORGANIZER_COMPETITION_PAGE_WORDS[language].results;
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  it("sends the account of the page and says that the session changed", async () => {
    const fetchMock = vi.fn(refusedForAnotherAccount);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <CabangResultsPublishButton
            expectedUserId="user_1"
            institutionSlug="institusi-contoh"
            competitionId="comp_1"
            categoryId="cat_4"
            categoryTitle="Fisika"
            isOnlyCabang={false}
            publishWaitMessage={null}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: words.publishAllButton }));
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: words.publishButton }));

    expect(await within(dialog).findByText(sentence)).toBeTruthy();
    expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
    expect(refresh).not.toHaveBeenCalled();
    expect(within(dialog).getByText(words.publishBranchBody("Fisika"))).toBeTruthy();
    const confirm = within(dialog).getByRole<HTMLButtonElement>("button", {
      name: words.publishButton,
    });
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).not.toBe("true"));
    expect(confirm.disabled).toBe(false);
  });
});
