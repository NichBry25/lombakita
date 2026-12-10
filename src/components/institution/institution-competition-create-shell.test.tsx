// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";

const { mockPush, mockReplace, requestLog, requestBodies } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
  requestLog: [] as string[],
  requestBodies: [] as unknown[],
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  usePathname: () => "/institution/institusi-contoh/competitions/new",
}));

import { InstitutionCompetitionCreateShell } from "./institution-competition-create-shell";

const CREATED = { id: "comp_new", slug: "lomba-baru-2026" };
const STEP_URL = "/institution/institusi-contoh/competitions/lomba-baru-2026/edit?langkah=";

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const stubCreate = (response: Response = jsonResponse(201, { competition: CREATED })) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestLog.push(`${init?.method ?? "GET"} ${String(input)}`);
      requestBodies.push(init?.body ? JSON.parse(String(init.body)) : null);
      return response;
    }),
  );
};

const mountAndTypeTitle = () => {
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionCreateShell
          institutionSlug="institusi-contoh"
          expectedUserId="user_recruiter"
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );
  fireEvent.change(screen.getByLabelText(/Judul/), { target: { value: "Lomba Baru 2026" } });
};

// The topic list stays in the DOM while it is closed, so its options are found with hidden.
const topicOption = (label: string) => screen.getByRole("option", { name: label, hidden: true });

const pick = (label: string) => {
  fireEvent.click(topicOption(label));
};

describe("InstitutionCompetitionCreateShell", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    requestLog.length = 0;
    requestBodies.length = 0;
  });

  it("creates the draft with its topics in the order picked, then opens step 2", async () => {
    stubCreate();

    mountAndTypeTitle();
    pick("Hukum");
    pick("Esai");
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}2`));
    expect(requestLog).toEqual(["POST /api/v1/competitions"]);
    expect(requestBodies[0]).toMatchObject({ title: "Lomba Baru 2026", topics: ["law", "essay"] });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows Pilih minimal satu topik. and sends no request when no topic is picked", async () => {
    stubCreate();

    mountAndTypeTitle();
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(await screen.findByText("Pilih minimal satu topik.")).toBeTruthy();
    expect(requestLog).toEqual([]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("counts 5/5 and refuses a sixth topic after 5 picks", () => {
    stubCreate();

    mountAndTypeTitle();
    pick("Hukum");
    pick("Esai");
    pick("Debat");
    pick("Film");
    pick("Fotografi");

    expect(screen.getByText("5/5")).toBeTruthy();
    expect(topicOption("Bisnis").getAttribute("aria-disabled")).toBe("true");
    expect(topicOption("Hukum").getAttribute("aria-disabled")).toBeNull();
  });

  it("keeps Isi dari poster atau buku panduan out of the action bar and Lanjut in it", () => {
    stubCreate();

    mountAndTypeTitle();

    const reader = screen.getByRole("button", { name: "Isi dari poster atau buku panduan" });
    const next = screen.getByRole("button", { name: "Lanjut" });
    const actionBar = next.closest(".form-action-bar");
    expect(actionBar).not.toBeNull();
    expect(actionBar?.contains(reader)).toBe(false);
  });

  it("creates the draft with the same request and opens step 1 with the reader open", async () => {
    stubCreate();

    mountAndTypeTitle();
    pick("Hukum");
    fireEvent.click(screen.getByRole("button", { name: "Isi dari poster atau buku panduan" }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${STEP_URL}1&baca=1`));
    expect(requestLog).toEqual(["POST /api/v1/competitions"]);
    expect(requestBodies[0]).toMatchObject({ title: "Lomba Baru 2026", topics: ["law"] });
  });

  it("sends no request from the reader button when no topic is picked", async () => {
    stubCreate();

    mountAndTypeTitle();
    fireEvent.click(screen.getByRole("button", { name: "Isi dari poster atau buku panduan" }));

    expect(await screen.findByText("Pilih minimal satu topik.")).toBeTruthy();
    expect(requestLog).toEqual([]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("shows the server's too many refusal in words", async () => {
    stubCreate(jsonResponse(400, { error: { code: "competition_topics_too_many" } }));

    mountAndTypeTitle();
    pick("Hukum");
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    expect(await screen.findByText("Maksimal 5 topik.")).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
