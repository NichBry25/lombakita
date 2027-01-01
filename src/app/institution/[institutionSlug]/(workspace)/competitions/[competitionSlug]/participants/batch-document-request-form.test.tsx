// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { SHARED_REFUSAL_WORDS } from "@/lib/language/words/shared-refusal-words";
import { SESSION_MISMATCH_CODE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { ORGANIZER_DOCUMENT_WORDS } from "@/lib/language/words/organizer-document-words";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { BatchDocumentRequestForm, type BatchTarget } from "./batch-document-request-form";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const PAUSED_NOTICE =
  "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat diminta sampai acara dimulai. Peserta tetap dapat mengunggah dokumen yang sudah diminta sebelumnya.";

const renderForm = (askingPausedUntilStart: boolean) =>
  render(
    <UIPrimitivesProvider>
      <BatchDocumentRequestForm
        expectedUserId="user_1"
        institutionSlug="komunitas-pena"
        competitionId="comp-1"
        targets={[
          {
            registrationId: "reg-1",
            registrationIds: ["reg-1"],
            label: "Rina",
            isTeam: false,
            unmet: false,
          },
        ]}
        maxBatchSize={100}
        askingPausedUntilStart={askingPausedUntilStart}
      />
    </UIPrimitivesProvider>,
  );

describe("the batch document section between the registration close and the event start", () => {
  it("in the window the batch section shows the line and no form", () => {
    renderForm(true);

    expect(screen.getByRole("heading", { name: "Minta dokumen" })).toBeTruthy();
    expect(screen.getByText(PAUSED_NOTICE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Buka" })).toBeNull();
  });

  it("outside the window the section opens a form and shows no line", () => {
    renderForm(false);

    expect(screen.getByRole("button", { name: "Buka" })).toBeTruthy();
    expect(screen.queryByText(PAUSED_NOTICE)).toBeNull();
  });
});

const target = (index: number, overrides: Partial<BatchTarget> = {}): BatchTarget => ({
  registrationId: `reg-${index}`,
  registrationIds: [`reg-${index}`],
  label: `Peserta ${String(index).padStart(2, "0")}`,
  isTeam: false,
  unmet: false,
  ...overrides,
});

const renderList = (targets: BatchTarget[], maxBatchSize = 200) => {
  render(
    <UIPrimitivesProvider>
      <BatchDocumentRequestForm
        expectedUserId="user_1"
        institutionSlug="komunitas-pena"
        competitionId="comp-1"
        targets={targets}
        maxBatchSize={maxBatchSize}
        askingPausedUntilStart={false}
      />
    </UIPrimitivesProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Buka" }));
};

const listedNames = () =>
  Array.from(document.querySelectorAll(".document-request-people-list label")).map(
    (node) => node.textContent,
  );

describe("the participant list of the Minta dokumen panel", () => {
  it("shows 20 to a page and keeps the selection across pages", () => {
    renderList(Array.from({ length: 25 }, (_, index) => target(index + 1)));

    expect(listedNames()).toHaveLength(20);
    fireEvent.click(screen.getByRole("button", { name: "Pilih halaman ini (20)" }));
    fireEvent.click(screen.getByRole("button", { name: "Selanjutnya" }));

    expect(listedNames()).toEqual([
      "Peserta 21",
      "Peserta 22",
      "Peserta 23",
      "Peserta 24",
      "Peserta 25",
    ]);
    expect(screen.getByText("Peserta (20 dipilih)")).toBeTruthy();
    expect(screen.getByText("20 peserta dipilih, termasuk peserta di halaman lain.")).toBeTruthy();
  });

  it("searches by name on Cari and filters to Belum memenuhi", () => {
    renderList([
      target(1, { label: "Rina" }),
      target(2, { label: "Tim Garuda", isTeam: true, unmet: true }),
      target(3, { label: "Rudi", unmet: true }),
    ]);

    fireEvent.change(screen.getByRole("searchbox", { name: /Cari peserta/ }), {
      target: { value: "r" },
    });
    expect(listedNames()).toEqual(["Rina", "Tim Garuda", "Rudi"]);
    fireEvent.click(screen.getByRole("button", { name: "Cari" }));
    expect(listedNames()).toEqual(["Rina", "Tim Garuda", "Rudi"]);

    fireEvent.change(screen.getByRole("searchbox", { name: /Cari peserta/ }), {
      target: { value: "rudi" },
    });
    fireEvent.keyDown(screen.getByRole("searchbox", { name: /Cari peserta/ }), { key: "Enter" });
    expect(listedNames()).toEqual(["Rudi"]);

    fireEvent.change(screen.getByRole("searchbox", { name: /Cari peserta/ }), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cari" }));
    fireEvent.click(screen.getByRole("button", { name: "Dokumen" }));
    fireEvent.click(screen.getByRole("option", { name: "Belum memenuhi" }));
    expect(listedNames()).toEqual(["Tim Garuda", "Rudi"]);
  });

  it("sends every row behind a picked team", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ created: [1, 2], skipped: [] }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderList([
      target(1, {
        label: "Tim Garuda",
        isTeam: true,
        registrationIds: ["reg-1", "reg-1b"],
      }),
      target(2, { label: "Rina" }),
    ]);

    fireEvent.click(screen.getByLabelText("Tim Garuda"));
    fireEvent.change(screen.getByLabelText(/Dokumen yang diminta/), {
      target: { value: "Kartu pelajar" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Minta" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).registrationIds).toEqual(["reg-1", "reg-1b"]);
    vi.unstubAllGlobals();
  });
});

describe("the batch document panel on a page that was left open", () => {
  it("shows the notice when the request is refused because the host holds an entry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: HOST_IS_ENTRANT_CODE } }), { status: 403 }),
      ),
    );
    renderList([target(1, { label: "Rina" })]);

    fireEvent.click(screen.getByLabelText("Rina"));
    fireEvent.change(screen.getByLabelText(/Dokumen yang diminta/), {
      target: { value: "Kartu pelajar" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Minta" }));

    expect(await screen.findByText(HOST_IS_ENTRANT_MESSAGE)).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

const refusedForAnotherAccount = async () =>
  new Response(JSON.stringify({ error: { code: SESSION_MISMATCH_CODE } }), { status: 409 });

const accountSentWith = (fetchMock: { mock: { calls: unknown[][] } }): (string | null)[] =>
  fetchMock.mock.calls.map((call) =>
    new Headers((call[1] as RequestInit).headers).get(SESSION_USER_HEADER),
  );

describe.each(["id", "en"] as const)("a batch request for another account, in %s", (language) => {
  const words = ORGANIZER_DOCUMENT_WORDS[language];
  const sentence = SHARED_REFUSAL_WORDS[language].refusals.session_user_mismatch;

  it("sends the account of the page and says that the session changed", async () => {
    const fetchMock = vi.fn(refusedForAnotherAccount);
    vi.stubGlobal("fetch", fetchMock);
    render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <BatchDocumentRequestForm
            expectedUserId="user_1"
            institutionSlug="komunitas-pena"
            competitionId="comp-1"
            targets={[target(1, { label: "Rina" })]}
            maxBatchSize={100}
            askingPausedUntilStart={false}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: words.batch.open }));
    fireEvent.click(screen.getByLabelText("Rina"));
    const title = screen.getByLabelText<HTMLInputElement>(new RegExp(words.titleLabel));
    fireEvent.change(title, { target: { value: "Kartu pelajar" } });

    fireEvent.click(screen.getByRole("button", { name: words.askButton }));

    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(accountSentWith(fetchMock)).toEqual(["user_1"]);
    expect(title.value).toBe("Kartu pelajar");
    vi.unstubAllGlobals();
  });
});
