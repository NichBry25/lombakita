// @vitest-environment jsdom

// The staff Penghapusan tab, rendered inside the real UIPrimitivesProvider so the toasts are the
// real ones. fetch is the only stub: the route answers in the shape its service returns.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  ParticipantRemovalQueue,
  type ParticipantRemovalLogItem,
} from "./participant-removal-queue";

const LOG_URL = "/api/platform-ops/participant-removals";
const EMPTY_MESSAGE = "Belum ada penghapusan peserta.";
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
  expect(String(input).startsWith(`${LOG_URL}?page=`)).toBe(true);
  return answer();
});

vi.stubGlobal("fetch", mockFetch);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  answer = () => new Response(JSON.stringify({ removals: [] }));
});

const renderQueue = () =>
  render(
    <UIPrimitivesProvider>
      <ParticipantRemovalQueue />
    </UIPrimitivesProvider>,
  );

describe("the staff Penghapusan tab", () => {
  it("lists a removal with its reason, its host and its competition", async () => {
    answer = () => new Response(JSON.stringify({ removals: [REMOVAL] }));
    renderQueue();

    expect(await screen.findByRole("heading", { name: "Rina Wulandari" })).toBeTruthy();
    expect(screen.getByText("Lomba Esai Nasional 2027")).toBeTruthy();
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
    expect(String(mockFetch.mock.calls[1]![0]).endsWith("?page=2")).toBe(true);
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
});
