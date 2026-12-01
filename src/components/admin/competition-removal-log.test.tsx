// @vitest-environment jsdom

// The removal log of one competition, rendered inside the real UIPrimitivesProvider so the toasts are the
// real ones. fetch is the only stub: the route answers in the shape its service returns.

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionRemovalLog, type ParticipantRemovalLogItem } from "./competition-removal-log";

const LOG_URL = "/api/platform-ops/participant-removals";
const EMPTY_MESSAGE = "Belum ada penghapusan peserta di kompetisi ini.";
const LOAD_FALLBACK = "Gagal memuat log penghapusan peserta.";

const REMOVAL: ParticipantRemovalLogItem = {
  id: "rem_1",
  competitionId: "comp_a",
  competitionTitle: "Lomba Esai Nasional 2027",
  institutionSlug: "komunitas-pena",
  competitionSlug: "lomba-esai",
  scope: "participant",
  teamName: null,
  participantName: "Rina Wulandari",
  hostName: "Budi Santoso",
  newCaptainName: null,
  reason: "Karya bukan buatan sendiri",
  removedAt: "2027-01-04T03:00:00.000Z",
  undoneAt: null,
};

const UNDONE: ParticipantRemovalLogItem = {
  ...REMOVAL,
  id: "rem_2",
  participantName: "Andi Pratama",
  scope: "team_member",
  teamName: "Tim Biru",
  hostName: null,
  reason: "Identitas tidak cocok",
  undoneAt: "2027-01-04T09:00:00.000Z",
};

let answer: () => Response = () => new Response(JSON.stringify({ removals: [] }));

const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
  expect(String(input).startsWith(`${LOG_URL}?competitionId=`)).toBe(true);
  return answer();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  answer = () => new Response(JSON.stringify({ removals: [] }));
});

const logOf = (competitionId: string) => (
  <UIPrimitivesProvider>
    <CompetitionRemovalLog competitionId={competitionId} />
  </UIPrimitivesProvider>
);

const renderQueue = () => render(logOf("comp_a"));

describe("the removal log of one competition", () => {
  it("lists a removal with its reason and its host, and not the competition title", async () => {
    answer = () => new Response(JSON.stringify({ removals: [REMOVAL] }));
    renderQueue();

    expect(await screen.findByRole("heading", { name: "Rina Wulandari" })).toBeTruthy();
    expect(screen.queryByText("Lomba Esai Nasional 2027")).toBeNull();
    expect(screen.getByText("Karya bukan buatan sendiri")).toBeTruthy();
    expect(screen.getByText("Budi Santoso")).toBeTruthy();
    expect(screen.queryByText("Dibatalkan")).toBeNull();
  });

  it("shows the undo of a removal, its team and a deleted host", async () => {
    answer = () => new Response(JSON.stringify({ removals: [REMOVAL, UNDONE] }));
    renderQueue();

    expect(await screen.findByRole("heading", { name: "Andi Pratama" })).toBeTruthy();
    expect(screen.getByText("Tim Biru")).toBeTruthy();
    expect(screen.getByText("Akun dihapus")).toBeTruthy();
    expect(screen.getAllByText("Dibatalkan").length).toBeGreaterThan(0);
  });

  it("says so when no participant was removed", async () => {
    renderQueue();

    expect(await screen.findByText(EMPTY_MESSAGE)).toBeTruthy();
  });

  it("offers a reload when the log cannot be loaded", async () => {
    answer = () => new Response("{}", { status: 500 });
    renderQueue();

    expect(await screen.findByText("Log belum dapat dimuat")).toBeTruthy();
    await waitFor(() => expect(screen.getByText(LOAD_FALLBACK)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Muat ulang" })).toBeTruthy();
  });

  it("loads the next page on Muat lebih banyak", async () => {
    const answers = [
      new Response(JSON.stringify({ removals: [REMOVAL], hasMore: true, page: 1 })),
      new Response(JSON.stringify({ removals: [UNDONE], hasMore: false, page: 2 })),
    ];
    answer = () => answers.shift() as Response;
    renderQueue();

    fireEvent.click(await screen.findByRole("button", { name: "Muat lebih banyak" }));

    expect(await screen.findByRole("heading", { name: "Andi Pratama" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Rina Wulandari" })).toBeTruthy();
    expect(String(mockFetch.mock.calls[1]![0]).endsWith("&page=2")).toBe(true);
    expect(screen.queryByRole("button", { name: "Muat lebih banyak" })).toBeNull();
  });

  it("keeps the list when the next page fails", async () => {
    const answers = [
      new Response(JSON.stringify({ removals: [REMOVAL], hasMore: true, page: 1 })),
      new Response("{}", { status: 500 }),
    ];
    answer = () => answers.shift() as Response;
    renderQueue();

    fireEvent.click(await screen.findByRole("button", { name: "Muat lebih banyak" }));

    expect(await screen.findByText(LOAD_FALLBACK)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Rina Wulandari" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Muat lebih banyak" })).toBeTruthy();
  });

  it("shows the new captain", async () => {
    const handOver: ParticipantRemovalLogItem = {
      ...UNDONE,
      newCaptainName: "Citra Dewi",
    };
    answer = () => new Response(JSON.stringify({ removals: [handOver, REMOVAL], hasMore: false }));
    renderQueue();

    expect(await screen.findByText("Kapten baru")).toBeTruthy();
    expect(screen.getByText("Citra Dewi")).toBeTruthy();
    expect(screen.getAllByText("Kapten baru")).toHaveLength(1);
  });

  it("asks for page 1 of its competition", async () => {
    renderQueue();

    await screen.findByText(EMPTY_MESSAGE);
    expect(String(mockFetch.mock.calls[0]![0])).toBe(`${LOG_URL}?competitionId=comp_a&page=1`);
  });

  it("loads page 1 of the new competition when the competition changes", async () => {
    answer = () => new Response(JSON.stringify({ removals: [REMOVAL], hasMore: false, page: 1 }));
    const { rerender } = renderQueue();
    await screen.findByRole("heading", { name: "Rina Wulandari" });

    answer = () => new Response(JSON.stringify({ removals: [UNDONE], hasMore: false, page: 1 }));
    rerender(logOf("comp_b"));

    expect(await screen.findByRole("heading", { name: "Andi Pratama" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Rina Wulandari" })).toBeNull();
    const lastUrl = String(mockFetch.mock.calls.at(-1)![0]);
    expect(lastUrl).toBe(`${LOG_URL}?competitionId=comp_b&page=1`);
  });

  it("encodes the competition id in the request", async () => {
    mockFetch.mockClear();
    render(logOf("a b"));

    await screen.findByText(EMPTY_MESSAGE);
    expect(String(mockFetch.mock.calls[0]![0])).toContain("competitionId=a%20b");
  });
});

const NEWEST: ParticipantRemovalLogItem = {
  ...REMOVAL,
  id: "rem_3",
  participantName: "Citra Dewi",
};

const heldResponse = () => {
  let release: (response: Response) => void = () => {};
  const held = new Promise<Response>((resolve) => {
    release = resolve;
  });
  return { held, release };
};

describe("the removal log when the list changes between requests", () => {
  it("shows a row once when the next page repeats the last row of the page before", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const answers = [
      new Response(JSON.stringify({ removals: [REMOVAL, UNDONE], hasMore: true, page: 1 })),
      new Response(JSON.stringify({ removals: [UNDONE, NEWEST], hasMore: false, page: 2 })),
    ];
    answer = () => answers.shift() as Response;
    renderQueue();

    fireEvent.click(await screen.findByRole("button", { name: "Muat lebih banyak" }));

    expect(await screen.findByRole("heading", { name: "Citra Dewi" })).toBeTruthy();
    const shownNames = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    const duplicateKeyWarnings = consoleError.mock.calls.filter((call) =>
      String(call[0]).includes("same key"),
    );
    consoleError.mockRestore();
    expect({ shownNames, duplicateKeyWarnings }).toEqual({
      shownNames: ["Rina Wulandari", "Andi Pratama", "Citra Dewi"],
      duplicateKeyWarnings: [],
    });
  });

  it("ignores a next page that arrives after the competition changed", async () => {
    answer = () => new Response(JSON.stringify({ removals: [REMOVAL], hasMore: true, page: 1 }));
    const { rerender } = renderQueue();
    const button = await screen.findByRole("button", { name: "Muat lebih banyak" });
    const staleNextPage = heldResponse();
    mockFetch.mockImplementationOnce(() => staleNextPage.held);
    fireEvent.click(button);

    answer = () => new Response(JSON.stringify({ removals: [NEWEST], hasMore: false, page: 1 }));
    rerender(logOf("comp_b"));
    await screen.findByRole("heading", { name: "Citra Dewi" });
    await act(async () => {
      staleNextPage.release(
        new Response(JSON.stringify({ removals: [UNDONE], hasMore: false, page: 2 })),
      );
    });

    const shownNames = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(shownNames).toEqual(["Citra Dewi"]);
  });

  it("ignores a reload that finishes after the competition changed", async () => {
    answer = () => new Response("{}", { status: 500 });
    const { rerender } = renderQueue();
    const reloadButton = await screen.findByRole("button", { name: "Muat ulang" });
    const staleReload = heldResponse();
    mockFetch.mockImplementationOnce(() => staleReload.held);
    fireEvent.click(reloadButton);

    answer = () => new Response(JSON.stringify({ removals: [NEWEST], hasMore: false, page: 1 }));
    rerender(logOf("comp_b"));
    await screen.findByRole("heading", { name: "Citra Dewi" });
    await act(async () => {
      staleReload.release(
        new Response(JSON.stringify({ removals: [REMOVAL], hasMore: false, page: 1 })),
      );
    });

    const shownNames = screen
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(shownNames).toEqual(["Citra Dewi"]);
  });
});
