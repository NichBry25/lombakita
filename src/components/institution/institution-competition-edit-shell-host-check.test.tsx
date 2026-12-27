// @vitest-environment jsdom
//
// A draft whose host check waits for staff is locked in the editor, and the host can withdraw the
// request from the publish control. The withdraw confirms in the shared pop-up, sends DELETE on the
// host-check route with the expected user id, and a refusal that arrives from the server is shown in
// a pop-up and not in a toast.

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  HOST_CHECK_PENDING_LOCK_MESSAGE,
  HOST_CHECK_PENDING_LOCK_NOTE,
} from "@/lib/competitions/host-check-copy";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import { HOST_CHECK_WITHDRAWN_TOAST_TEXT } from "./competition-publish-messages";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";

const { mockPush, mockReplace } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mockPush, replace: mockReplace }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit",
}));

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
});

const DAY = 24 * 60 * 60 * 1000;

const validTimeline = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now + 7 * DAY).toISOString(),
    registrationEndAt: new Date(now + 14 * DAY).toISOString(),
    eventStartAt: new Date(now + 30 * DAY).toISOString(),
    eventEndAt: new Date(now + 31 * DAY).toISOString(),
    resultAnnouncementAt: new Date(now + 40 * DAY).toISOString(),
  };
};

const COMPETITION = {
  id: "comp_1",
  slug: "lomba-contoh-2026",
  title: "Lomba Contoh 2026",
  description: "Deskripsi lomba untuk pengujian.",
  mode: "individual",
  location: "online",
  minTeamSize: null,
  maxTeamSize: null,
  status: "draft",
  minimumParticipantEntries: 0,
  allowCancellation: false,
  cancellationCutoffDays: null,
  ...validTimeline(),
};

const PENDING = { canPublish: true, blockers: [], hostCheck: { state: "pending" as const } };
const NEEDED = { canPublish: true, blockers: [], hostCheck: { state: "needed" as const } };

const WITHDRAW_URL = "/api/v1/institutions/institusi-contoh/competitions/comp_1/host-check";
const NOT_PENDING_MESSAGE = "Permintaan ini sudah tidak menunggu keputusan. Muat ulang halaman.";

const okJson = (body: unknown): Response =>
  ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

// readErrorCode reads a clone of the response, so the stand-in answers clone with itself.
const failedJson = (body: unknown): Response => {
  const response = { ok: false, status: 409, json: async () => body, clone: () => response };
  return response as unknown as Response;
};

const loadOk = (publishReadiness: unknown) =>
  okJson({ competition: COMPETITION, topics: ["hackathon"], publishReadiness });

const CATEGORIES_FREE = {
  categories: [
    {
      id: "cat_1",
      position: 0,
      title: "Cabang 1",
      registrationEnd: { date: "2027-03-10", time: null },
      submissionDeadline: { date: "2027-03-24", time: null },
      audience: ["umum"],
      mode: "individual",
      minTeamSize: null,
      maxTeamSize: null,
      feeState: "free",
      feeWaves: [],
      topics: ["hackathon"],
      description: null,
      minimumParticipantEntries: null,
      groupLinks: [],
      resultAnnouncement: { date: "2027-03-27", time: null },
    },
  ] satisfies HostedCategoryResponse[],
  locked: false,
};

const CATEGORIES_URL = "/api/v1/competitions/comp_1/categories";

// Answers in the order the shell asks, and records what it asked, so a test that drifts out of
// sequence fails loudly instead of silently reading the wrong response. The stored cabang the shell
// reads beside its own reads are answered outside the queue.
const stubFetchSequence = (
  responses: Array<() => Response>,
  categories: unknown = CATEGORIES_FREE,
) => {
  const queue = [...responses];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === CATEGORIES_URL && init?.method === undefined) return okJson(categories);
      const next = queue.shift();
      if (!next) throw new Error(`unexpected request: ${init?.method ?? "GET"} ${String(input)}`);
      return next();
    }),
  );
};

const mount = () =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionEditShell
          institutionSlug="institusi-contoh"
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={NEEDED}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const isDisabled = (element: HTMLElement) => element.matches(":disabled");
const withdrawButton = () => screen.getByRole("button", { name: "Tarik Permintaan" });

const openWithdrawConfirm = async () => {
  fireEvent.click(withdrawButton());
  return screen.findByRole("alertdialog");
};

describe("the edit shell while the host check of the draft is pending", () => {
  it("shows the lock line, shuts the save controls and the fields, and offers the withdraw", async () => {
    stubFetchSequence([() => loadOk(PENDING)]);

    mount();

    const publishButton = await screen.findByRole("button", { name: "Sedang diperiksa" });
    expect(isDisabled(publishButton)).toBe(true);
    expect(screen.getByText(HOST_CHECK_PENDING_LOCK_NOTE)).toBeTruthy();
    expect(isDisabled(screen.getByRole("button", { name: "Simpan" }))).toBe(true);
    expect(isDisabled(screen.getByLabelText(/Judul/))).toBe(true);
    expect(isDisabled(withdrawButton())).toBe(false);
  });

  it("offers the withdraw as a word button in the error colour", async () => {
    stubFetchSequence([() => loadOk(PENDING)]);

    mount();
    await screen.findByRole("button", { name: "Sedang diperiksa" });

    const withdraw = withdrawButton();
    expect(withdraw.getAttribute("data-variant")).toBe("outline");
    expect(withdraw.getAttribute("data-tone")).toBe("danger");
    expect(withdraw.textContent).toBe("Tarik Permintaan");
  });

  it("shows no lock line and no withdraw while no check is pending", async () => {
    stubFetchSequence([() => loadOk(NEEDED)]);

    mount();

    await screen.findByRole("button", { name: "Kirim untuk diperiksa" });
    expect(screen.queryByText(HOST_CHECK_PENDING_LOCK_NOTE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Tarik Permintaan" })).toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "Simpan" }))).toBe(false);
  });

  it("confirms in the pop-up, sends DELETE with the expected user, toasts, and unlocks the draft", async () => {
    stubFetchSequence([
      () => loadOk(PENDING),
      () => okJson({ withdrawn: true }),
      () => loadOk(NEEDED),
    ]);
    mount();
    await screen.findByRole("button", { name: "Sedang diperiksa" });

    const dialog = await openWithdrawConfirm();
    expect(within(dialog).getByRole("button", { name: "Batal" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Tarik Permintaan" }));

    expect(await screen.findByText(HOST_CHECK_WITHDRAWN_TOAST_TEXT)).toBeTruthy();
    const deleteCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "DELETE");
    expect(String(deleteCall?.[0])).toBe(WITHDRAW_URL);
    expect(new Headers(deleteCall?.[1]?.headers).get("X-Expected-User-Id")).toBe("org_1");
    await screen.findByRole("button", { name: "Kirim untuk diperiksa" });
    expect(screen.queryByText(HOST_CHECK_PENDING_LOCK_NOTE)).toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "Simpan" }))).toBe(false);
  });

  it("sends nothing when the host presses Batal", async () => {
    stubFetchSequence([() => loadOk(PENDING)]);
    mount();
    await screen.findByRole("button", { name: "Sedang diperiksa" });

    const dialog = await openWithdrawConfirm();
    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // The competition read and the read of the stored cabang after it.
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(HOST_CHECK_WITHDRAWN_TOAST_TEXT)).toBeNull();
  });

  it("shows a refused withdraw inside the pop-up and never as the success toast", async () => {
    stubFetchSequence([
      () => loadOk(PENDING),
      () => failedJson({ error: { code: "host_check_not_pending" } }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Sedang diperiksa" });

    const dialog = await openWithdrawConfirm();
    fireEvent.click(within(dialog).getByRole("button", { name: "Tarik Permintaan" }));

    expect(
      await within(screen.getByRole("alertdialog")).findByText(NOT_PENDING_MESSAGE),
    ).toBeTruthy();
    expect(screen.queryByText(HOST_CHECK_WITHDRAWN_TOAST_TEXT)).toBeNull();
  });
});

describe("the edit shell when the server refuses a save because the draft is locked", () => {
  it("shows the refusal in the pop-up, not a toast, and reloads so the lock and the withdraw appear", async () => {
    stubFetchSequence([
      () => loadOk(NEEDED),
      () => failedJson({ error: { code: "competition_host_check_pending" } }),
      () => loadOk(PENDING),
    ]);
    mount();
    const save = await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
    fireEvent.click(save);

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(HOST_CHECK_PENDING_LOCK_MESSAGE)).toBeTruthy();
    expect(screen.getAllByText(HOST_CHECK_PENDING_LOCK_MESSAGE)).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Mengerti" }));
    await screen.findByText(HOST_CHECK_PENDING_LOCK_NOTE);
    expect(withdrawButton()).toBeTruthy();
  });
});
