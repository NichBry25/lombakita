// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import { CabangParticipationPanel } from "./cabang-participation-panel";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh/participants",
}));

const SUMMARY = {
  minimumParticipantEntries: 5,
  participantEntryCount: 2,
  state: "decision_due" as const,
  canCancel: true,
  canConfirmProceed: true,
};

const DECISION_URL =
  "/api/v1/institutions/institusi-contoh/competitions/comp_1/participation-decision";

const responseOf = (status: number, body: unknown): Response => {
  const response = {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    clone: () => response,
  };
  return response as unknown as Response;
};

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

const renderPanel = (overrides: { isFrozen?: boolean; isOnlyCabang?: boolean } = {}) =>
  render(
    <UIPrimitivesProvider>
      <CabangParticipationPanel
        institutionSlug="institusi-contoh"
        competitionId="comp_1"
        categoryId="cat_1"
        categoryTitle="Biologi"
        summary={SUMMARY}
        isFrozen={overrides.isFrozen ?? false}
        isOnlyCabang={overrides.isOnlyCabang ?? false}
        expectedUserId="org_1"
      />
    </UIPrimitivesProvider>,
  );

const CANCEL_BODY =
  "Minimum peserta cabang Biologi belum tercapai. Semua pendaftaran aktif di cabang ini dibatalkan, tim yang ada dibubarkan, dan peserta diberi tahu. Jika ada peserta yang sudah mentransfer biaya pendaftaran, uangnya ada pada penyelenggara dan tidak dikembalikan otomatis. Cabang lain tidak terpengaruh. Jika tidak ada cabang lain yang tersisa, seluruh lomba dibatalkan. Tindakan ini tidak dapat dibatalkan.";
const PROCEED_BODY =
  "Cabang Biologi dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, cabang ini tidak dapat dibatalkan karena kekurangan peserta.";

const openCancelDialog = async (): Promise<HTMLElement> => {
  fireEvent.click(screen.getByRole("button", { name: "Batalkan" }));
  return screen.findByRole("alertdialog", { name: "Batalkan cabang ini?" });
};

beforeEach(() => {
  refresh.mockClear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CabangParticipationPanel", () => {
  it("cancels the cabang through the decision route", async () => {
    let release: (response: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const calls = stubFetchWith(() => held);

    renderPanel();

    expect(
      screen.getByText(
        (_content, element) =>
          element?.classList.contains("decision-block-count") === true &&
          element.textContent === "2 dari 5 pendaftaran",
      ),
    ).toBeTruthy();
    const dialog = await openCancelDialog();
    expect(within(dialog).getByText(CANCEL_BODY)).toBeTruthy();

    const confirm = within(dialog).getByRole("button", { name: "Batalkan" });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm.getAttribute("aria-busy")).toBe("true"));

    release(responseOf(200, { competitionCancelled: false }));

    expect(await screen.findByText("Cabang dibatalkan.")).toBeTruthy();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(DECISION_URL);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(new Headers(calls[0]?.init?.headers).get(SESSION_USER_HEADER)).toBe("org_1");
    expect(calls[0]?.init?.body).toBe('{"decision":"cancel","categoryId":"cat_1"}');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("says when the last cabang cancelled the competition", async () => {
    stubFetchWith(async () => responseOf(200, { competitionCancelled: true }));

    renderPanel();
    const dialog = await openCancelDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan" }));

    expect(
      await screen.findByText(
        "Cabang dibatalkan. Semua cabang sudah dibatalkan, jadi lomba ikut dibatalkan.",
      ),
    ).toBeTruthy();
  });

  it("confirms the cabang goes ahead", async () => {
    const calls = stubFetchWith(async () => responseOf(200, { competitionCancelled: false }));

    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Tetap jalankan" }));
    const dialog = await screen.findByRole("dialog", { name: "Tetap jalankan cabang ini?" });
    expect(within(dialog).getByText(PROCEED_BODY)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Tetap jalankan" }));

    expect(await screen.findByText("Cabang dikonfirmasi tetap berjalan.")).toBeTruthy();
    expect(calls[0]?.init?.body).toBe('{"decision":"proceed","categoryId":"cat_1"}');

    cleanup();
    refresh.mockClear();
    stubFetchWith(async () => responseOf(409, { error: { code: "competition_frozen" } }));

    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Tetap jalankan" }));
    const refusedDialog = await screen.findByRole("dialog", { name: "Tetap jalankan cabang ini?" });
    fireEvent.click(within(refusedDialog).getByRole("button", { name: "Tetap jalankan" }));

    expect(
      await within(refusedDialog).findByText(ORGANIZER_COMPETITION_FROZEN_MESSAGE),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("speaks of the competition and not of a cabang when it holds one cabang", async () => {
    stubFetchWith(async () => responseOf(200, { competitionCancelled: true }));

    renderPanel({ isOnlyCabang: true });
    fireEvent.click(screen.getByRole("button", { name: "Tetap jalankan" }));
    const proceedDialog = await screen.findByRole("dialog", { name: "Tetap jalankan lomba ini?" });
    expect(
      within(proceedDialog).getByText(
        "Lomba ini dikonfirmasi tetap berjalan meskipun minimum peserta belum tercapai. Setelah dikonfirmasi, lomba ini tidak dapat dibatalkan karena kekurangan peserta.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(proceedDialog).getByRole("button", { name: "Tetap jalankan" }));
    expect(await screen.findByText("Lomba dikonfirmasi tetap berjalan.")).toBeTruthy();

    cleanup();
    renderPanel({ isOnlyCabang: true });
    fireEvent.click(screen.getByRole("button", { name: "Batalkan" }));
    const cancelDialog = await screen.findByRole("alertdialog", { name: "Batalkan lomba ini?" });
    expect(
      within(cancelDialog).getByText(
        "Minimum peserta lomba ini belum tercapai. Semua pendaftaran aktif dibatalkan, tim yang ada dibubarkan, dan peserta diberi tahu. Jika ada peserta yang sudah mentransfer biaya pendaftaran, uangnya ada pada penyelenggara dan tidak dikembalikan otomatis. Tindakan ini tidak dapat dibatalkan.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(cancelDialog).getByRole("button", { name: "Batalkan" }));
    expect(await screen.findByText("Lomba dibatalkan.")).toBeTruthy();
    expect(screen.queryByText(/Semua cabang sudah dibatalkan/)).toBeNull();
  });

  it("disables both buttons and points at the frozen reason while the competition is frozen", () => {
    renderPanel({ isFrozen: true });

    for (const name of ["Tetap jalankan", "Batalkan"]) {
      const button = screen.getByRole("button", { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("aria-describedby")).toBe("cabang-participation-frozen-reason");
    }
  });

  it("shows the owner and staff sentence when the server refuses the decision as forbidden", async () => {
    stubFetchWith(async () => responseOf(403, { error: { code: "forbidden" } }));

    renderPanel();
    const dialog = await openCancelDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan" }));

    expect(
      await within(dialog).findByText(
        "Hanya pemilik dan staf institusi yang dapat memutuskan kelanjutan lomba.",
      ),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says another owner or staff member can decide, if there is one, when staff removed the account's trust", async () => {
    stubFetchWith(async () =>
      responseOf(403, {
        error: { code: "competition_participation_decision_blocked_trust_removed" },
      }),
    );

    renderPanel();
    const dialog = await openCancelDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan" }));

    expect(
      await within(dialog).findByText(
        "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat memutuskan kelanjutan lomba ini. Jika ada pemilik atau staf lain di institusi ini, mereka dapat memutuskannya.",
      ),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
