// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

const renderButton = (isOnlyCabang = false) =>
  render(
    <UIPrimitivesProvider>
      <CabangResultsPublishButton
        institutionSlug="institusi-contoh"
        competitionId="comp_1"
        categoryId="cat_4"
        categoryTitle="Fisika"
        isOnlyCabang={isOnlyCabang}
      />
    </UIPrimitivesProvider>,
  );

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
});
