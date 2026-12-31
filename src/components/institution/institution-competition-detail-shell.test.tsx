// @vitest-environment jsdom
//
// WHAT THIS FILE EXISTS TO PIN (C2.2, A3): a readiness answer the detail shell could not REFRESH must
// not keep its reasons on screen, because a reason is a claim about what the server will do.
//
// WHY THE SEQUENCE IS DRIVEN BY "Batalkan lomba". The refetch this test has to fail runs after a
// successful lifecycle action, and a blocked draft has no clickable path to one except the
// participation decision, whose buttons follow the competition's minimum-participant state and not
// readiness.
//
// The sequence is known-blocked → unknown → known-blocked, and the MIDDLE state is what makes the
// test able to fail: the readiness held at that moment is BLOCKED, so an implementation that ignored
// `readinessIsKnown` would leave the reason on screen.

import { describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import {
  DATE_CHECK_BANNER_BODY,
  DATE_CHECK_BANNER_TITLE,
  ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  ORGANIZER_FREEZE_BANNER_BODY,
  ORGANIZER_FREEZE_BANNER_TITLE,
} from "@/lib/competitions/competition-freeze-copy";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { SESSION_MISMATCH_MESSAGE, SESSION_USER_HEADER } from "@/lib/session/session-fetch";
import type { FeeConsentBannerView } from "./fee-rule-consent-banner";
import {
  InstitutionCompetitionDetailShell,
  type OrganizerFreezeNoticeView,
} from "./institution-competition-detail-shell";

// PageTransitionProvider reads the pathname; the shell reads the router for its post-delete refresh.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions/comp_1",
}));

const DAY = 24 * 60 * 60 * 1000;
const now = () => Date.now();

const COMPETITION = {
  id: "comp_1",
  institutionId: "inst_1",
  slug: "lomba-contoh-2026",
  title: "Lomba Contoh 2026",
  description: "Deskripsi lomba untuk pengujian.",
  status: "draft",
  mode: "individual",
  registrationStartAt: new Date(now() - 30 * DAY).toISOString(),
  registrationEndAt: new Date(now() - 20 * DAY).toISOString(),
  eventStartAt: new Date(now() + 10 * DAY).toISOString(),
  eventEndAt: new Date(now() + 11 * DAY).toISOString(),
  resultAnnouncementAt: new Date(now() + 20 * DAY).toISOString(),
  // The participation section is what carries the only control that can drive a refetch from a
  // blocked draft, so the fixture has a minimum-participant rule.
  minimumParticipantEntries: 1,
  participationConfirmedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  publishedAt: null,
  frozenAt: null,
  dateCheckRequiredAt: null,
};

const PARTICIPATION = {
  minimumParticipantEntries: 1,
  participationConfirmedAt: null,
  participantEntryCount: 0,
  state: "decision_due" as const,
  canCancel: true,
  canConfirmProceed: false,
};

const BLOCKED = {
  canPublish: false,
  blockers: ["competition_institution_not_verified" as const],
};

// The exact sentence `competition-publish-messages.ts` renders for that code.
const UNVERIFIED_REASON =
  "Lomba berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.";
// The server's message is never shown: a refused load with no known code shows the load fallback.
const SERVER_LOAD_FAILED_MESSAGE = "Gagal memuat lomba.";
const LOAD_FAILED_MESSAGE = "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.";

const okJson = (body: unknown): Response =>
  ({ ok: true, json: async () => body }) as unknown as Response;

const PUBLISHED_COMPETITION = { ...COMPETITION, status: "published", slug: "lomba-1" };

const loadOk = (
  publishReadiness: unknown,
  competition: unknown = COMPETITION,
  topics: string[] = [],
) =>
  okJson({
    competition,
    topics,
    cabang: [],
    withdrawalClosesAt: (competition as { registrationEndAt: string | null }).registrationEndAt,
    hasActiveRegistrations: true,
    participation: PARTICIPATION,
    publishReadiness,
  });
const decisionOk = okJson({ participation: PARTICIPATION });
const loadFailed = {
  ok: false,
  json: async () => ({ error: { message: SERVER_LOAD_FAILED_MESSAGE } }),
} as unknown as Response;

// Answers in the order the shell asks, and records what it asked, so a test that drifts out of
// sequence fails loudly instead of silently reading the wrong response.
const stubFetchSequence = (responses: Array<() => Response>) => {
  const queue = [...responses];
  const calls: string[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      const next = queue.shift();
      if (!next) throw new Error(`unexpected request: ${calls[calls.length - 1]}`);
      return next();
    }),
  );

  return calls;
};

const mount = (
  institutionSlug = "institusi-contoh",
  freezeNotice: OrganizerFreezeNoticeView | null = null,
  feeConsentBanner: FeeConsentBannerView | null = null,
) =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionDetailShell
          institutionSlug={institutionSlug}
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={BLOCKED}
          freezeNotice={freezeNotice}
          feeConsentBanner={feeConsentBanner}
          publicLinimasaNodes={null}
          primaryTopic={null}
          nowIso="2026-12-08T00:00:00.000Z"
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const LAST_STEP_HREF =
  "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit?langkah=5";
const lastStepLink = () => screen.getByRole("link", { name: "Tinjau dan terbitkan" });
const expectOnlyALinkToTheLastStep = (requests: readonly string[]) => {
  expect(lastStepLink().getAttribute("href")).toBe(LAST_STEP_HREF);
  expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Kirim untuk diperiksa" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Sedang diperiksa" })).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(requests.filter((request) => request.includes("/publish"))).toEqual([]);
};
const cancelButton = () => screen.getByRole("button", { name: "Batalkan" });

// The participation decision is behind a confirmation modal, and the page control and the modal's
// confirm action carry the SAME label ("Batalkan") — so the dialog is scoped rather than the label
// assumed unique. The count assertion is what makes the scoping honest: it fails if the first click
// did not open a dialog, instead of silently clicking the wrong control.
const decideToCancel = async () => {
  const label = "Batalkan";
  const controls = screen.getAllByRole("button", { name: label });
  expect(controls, "expected exactly one closed-dialog control").toHaveLength(1);
  fireEvent.click(controls[0]!);

  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: label }));
};

describe("InstitutionCompetitionDetailShell publish readiness", () => {
  it("drops a server refusal it could not refresh, and takes it back when a later read succeeds", async () => {
    const calls = stubFetchSequence([
      () => loadOk(BLOCKED),
      () => decisionOk,
      () => loadFailed,
      () => decisionOk,
      () => loadOk(BLOCKED),
    ]);

    mount();

    // 1. KNOWN-BLOCKED. The server refused, and the page prints the server's reason.
    expect(await screen.findByText(UNVERIFIED_REASON)).toBeTruthy();

    // 2. UNKNOWN. A lifecycle action succeeds and the refetch behind it fails. The readiness that
    // provoked this must go with it: no reason is shown. The error toast is what tells the user the
    // read failed.
    await decideToCancel();

    expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull());
    expect(screen.queryByText(SERVER_LOAD_FAILED_MESSAGE)).toBeNull();

    // 3. KNOWN-BLOCKED AGAIN. A second action whose refetch succeeds restores the refusal, which is
    // what proves the unknown state is not sticky.
    await decideToCancel();

    expect(await screen.findByText(UNVERIFIED_REASON)).toBeTruthy();

    expect(calls).toEqual([
      "GET /api/v1/competitions/comp_1",
      "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/participation-decision",
      "GET /api/v1/competitions/comp_1",
      "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/participation-decision",
      "GET /api/v1/competitions/comp_1",
    ]);
  });

  it("keeps the reason visible while the server still refuses", async () => {
    stubFetchSequence([() => loadOk(BLOCKED)]);

    mount();

    expect(await screen.findByText(UNVERIFIED_REASON)).toBeTruthy();
    expect(lastStepLink().getAttribute("aria-describedby")).toBe("publish-blocked-reason");
  });

  it("links a blocked draft to its last step and publishes nothing itself", async () => {
    const calls = stubFetchSequence([() => loadOk(BLOCKED)]);

    mount();

    await screen.findByText(UNVERIFIED_REASON);
    expectOnlyALinkToTheLastStep(calls);
  });

  it("stands a reason that ends in a link inside an element with the class publish-reason", async () => {
    stubFetchSequence([() => loadOk(BLOCKED)]);

    mount();

    const link = await screen.findByRole("link", { name: "Ajukan verifikasi" });
    const reason = link.closest(".publish-reason");
    expect(reason).not.toBeNull();
    expect(reason?.textContent).toContain(UNVERIFIED_REASON);
  });
});

describe("InstitutionCompetitionDetailShell guidelines panel", () => {
  it("shows the Pedoman lomba panel in the status actions of a draft", async () => {
    stubFetchSequence([() => loadOk(BLOCKED)]);

    mount();

    const heading = await screen.findByRole("heading", { level: 3, name: "Pedoman lomba" });
    const statusActions = screen.getByRole("heading", { level: 2, name: "Aksi status" });
    const statusSection = statusActions.closest("section");
    expect(statusSection?.contains(heading)).toBe(true);
    const panel = heading.closest("section") as HTMLElement;
    expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
    expect(
      within(panel).getByRole("link", { name: "Baca panduan lengkap" }).getAttribute("href"),
    ).toBe("/panduan#pedoman");
  });

  it("shows no Pedoman lomba panel on a published competition", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);

    mount("acme");

    expect(await screen.findByText("Tautan publik")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Pedoman lomba" })).toBeNull();
  });
});

describe("InstitutionCompetitionDetailShell edit control", () => {
  it("edits the competition from a pen icon button that carries no word", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);

    mount("acme");
    const pen = await screen.findByRole("link", { name: "Ubah informasi lomba" });

    expect(pen.getAttribute("href")).toBe("/institution/acme/competitions/lomba-1/edit");
    expect(pen.classList.contains("ui-icon-button")).toBe(true);
    expect(pen.classList.contains("panel-icon-button")).toBe(true);
    expect(pen.textContent).toBe("");
  });
});

describe("InstitutionCompetitionDetailShell share panel", () => {
  const publicUrl = () => `${window.location.origin}/competitions/acme/lomba-1`;

  const stubClipboard = () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    // jsdom has no clipboard.
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    return writeText;
  };

  it("shows the public address and the copy and view actions for a published competition", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);

    mount("acme");

    expect(await screen.findByText("Tautan publik")).toBeTruthy();
    expect(screen.getByText(publicUrl())).toBeTruthy();
    expect(screen.getByText(publicUrl()).getAttribute("title")).toBe(publicUrl());
    expect(screen.getByRole("link", { name: "Lihat halaman" }).getAttribute("href")).toBe(
      "/competitions/acme/lomba-1",
    );
  });

  it("copies the public address", async () => {
    const writeText = stubClipboard();
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);

    mount("acme");

    fireEvent.click(await screen.findByRole("button", { name: "Salin tautan" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(publicUrl()));
    expect(await screen.findByText("Tautan disalin ke papan klip.")).toBeTruthy();
  });

  it("tells the host when the address could not be copied", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);

    mount("acme");

    fireEvent.click(await screen.findByRole("button", { name: "Salin tautan" }));

    expect(await screen.findByText("Gagal menyalin tautan. Coba lagi.")).toBeTruthy();
  });

  it("shows no share panel for a draft", async () => {
    stubFetchSequence([() => loadOk(BLOCKED)]);

    mount("acme");

    await screen.findByRole("button", { name: "Hapus" });
    expect(screen.queryByText("Tautan publik")).toBeNull();
  });

  it("shows no share panel for a cancelled competition", async () => {
    stubFetchSequence([
      () =>
        loadOk(BLOCKED, {
          ...PUBLISHED_COMPETITION,
          cancelledAt: "2026-11-01T00:00:00.000Z",
          cancellationReason: "insufficient_participants",
        }),
    ]);

    mount("acme");

    await screen.findByText("Dibatalkan");
    expect(screen.queryByText("Tautan publik")).toBeNull();
  });
});

describe("InstitutionCompetitionDetailShell host check", () => {
  const WAIT_SENTENCE = "Perkiraan 1x24 jam pada hari kerja.";
  const NEEDED_SENTENCE = `Lomba pertama Anda diperiksa staf sebelum tayang. ${WAIT_SENTENCE}`;
  const PENDING_SENTENCE = `Staf Lombakita sedang memeriksa lomba ini. ${WAIT_SENTENCE}`;
  const OTHER_DRAFT_SENTENCE =
    'Lomba "Lomba Poster Digital" masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.';
  const TURNED_DOWN_SENTENCE =
    "Belum dapat tayang. Pedoman: Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta. Catatan staf: Nomor kontak tidak aktif. Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.";
  const GET_COMPETITION = "GET /api/v1/competitions/comp_1";
  const readinessWith = (hostCheck: unknown) => ({ canPublish: true, blockers: [], hostCheck });

  it("links a draft to its last step and publishes nothing itself", async () => {
    const calls = stubFetchSequence([() => loadOk(readinessWith({ state: "needed" }))]);

    mount();

    expect(await screen.findByText(NEEDED_SENTENCE)).toBeTruthy();
    expect(lastStepLink().getAttribute("aria-describedby")).toBe("publish-host-check-note");
    expectOnlyALinkToTheLastStep(calls);
  });

  it("links a draft in a check to its last step and publishes nothing itself", async () => {
    const calls = stubFetchSequence([() => loadOk(readinessWith({ state: "pending" }))]);

    mount();

    expect(await screen.findByText(PENDING_SENTENCE)).toBeTruthy();
    expectOnlyALinkToTheLastStep(calls);
  });

  it("withdraws a waiting draft, then reads the draft as needing a check again", async () => {
    const calls = stubFetchSequence([
      () => loadOk(readinessWith({ state: "pending" })),
      () => okJson({ withdrawn: true }),
      () => loadOk(readinessWith({ state: "needed" })),
    ]);
    mount();
    await screen.findByText(PENDING_SENTENCE);

    fireEvent.click(screen.getByRole("button", { name: "Tarik Permintaan" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tarik Permintaan" }));

    expect(await screen.findByText("Permintaan ditarik. Draf bisa diubah lagi.")).toBeTruthy();
    expect(await screen.findByText(NEEDED_SENTENCE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tarik Permintaan" })).toBeNull();
    expect(calls).toEqual([
      GET_COMPETITION,
      "DELETE /api/v1/institutions/institusi-contoh/competitions/comp_1/host-check",
      GET_COMPETITION,
    ]);
  });

  it("offers no withdraw for a draft that only needs a check", async () => {
    stubFetchSequence([() => loadOk(readinessWith({ state: "needed" }))]);
    mount();
    await screen.findByText(NEEDED_SENTENCE);
    expect(screen.queryByRole("button", { name: "Tarik Permintaan" })).toBeNull();
  });

  it("names the draft that holds the host check", async () => {
    stubFetchSequence([
      () =>
        loadOk(
          readinessWith({ state: "pending_other_draft", competitionTitle: "Lomba Poster Digital" }),
        ),
    ]);

    mount();

    expect(await screen.findByText(OTHER_DRAFT_SENTENCE)).toBeTruthy();
  });

  it("shows the guideline and the staff note of a turned-down draft", async () => {
    stubFetchSequence([
      () =>
        loadOk(
          readinessWith({
            state: "turned_down",
            guidelineItem: "kontak-nyata",
            note: "Nomor kontak tidak aktif",
          }),
        ),
    ]);

    mount();

    expect(await screen.findByText(TURNED_DOWN_SENTENCE)).toBeTruthy();
    expect(lastStepLink().getAttribute("href")).toBe(LAST_STEP_HREF);
  });
});

describe("InstitutionCompetitionDetailShell withdrawal", () => {
  it("the Tarik dialog says what Tarik does", async () => {
    const withdrawableCompetition = {
      ...PUBLISHED_COMPETITION,
      registrationEndAt: new Date(now() + 5 * DAY).toISOString(),
    };
    stubFetchSequence([() => loadOk(BLOCKED, withdrawableCompetition)]);

    mount();

    fireEvent.click(await screen.findByRole("button", { name: "Tarik" }));
    const dialog = await screen.findByRole("alertdialog");

    expect(within(dialog).getByText("Tarik publikasi lomba?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        `Tarik mengembalikan lomba ini ke draf dan menghapusnya dari daftar publik. Semua pendaftaran peserta untuk “${PUBLISHED_COMPETITION.title}” dibatalkan, semua tim dibubarkan, dan setiap peserta diberi tahu. Jika lomba diterbitkan lagi, pendaftaran yang sudah dibatalkan tidak kembali.`,
      ),
    ).toBeTruthy();
  });

  it("says that owners and staff may withdraw when the server refuses the withdrawal as forbidden", async () => {
    const withdrawableCompetition = {
      ...PUBLISHED_COMPETITION,
      registrationEndAt: new Date(now() + 5 * DAY).toISOString(),
    };
    const refusedAsForbidden = {
      ok: false,
      status: 403,
      json: async () => ({ error: { code: "forbidden" } }),
    } as unknown as Response;
    const calls = stubFetchSequence([
      () => loadOk(BLOCKED, withdrawableCompetition),
      () => refusedAsForbidden,
    ]);

    mount();

    fireEvent.click(await screen.findByRole("button", { name: "Tarik" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tarik" }));

    expect(
      await within(dialog).findByText("Hanya pemilik dan staf institusi yang dapat menarik lomba."),
    ).toBeTruthy();
    expect(calls).toEqual([
      "GET /api/v1/competitions/comp_1",
      "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/unpublish",
    ]);
  });

  it("tells a host whose trust staff removed that the live competition cannot be withdrawn", async () => {
    const withdrawableCompetition = {
      ...PUBLISHED_COMPETITION,
      registrationEndAt: new Date(now() + 5 * DAY).toISOString(),
    };
    const refusedAsTrustRemoved = {
      ok: false,
      status: 403,
      json: async () => ({ error: { code: "competition_unpublish_blocked_trust_removed" } }),
    } as unknown as Response;
    const calls = stubFetchSequence([
      () => loadOk(BLOCKED, withdrawableCompetition),
      () => refusedAsTrustRemoved,
    ]);

    mount();

    fireEvent.click(await screen.findByRole("button", { name: "Tarik" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tarik" }));

    expect(
      await within(dialog).findByText(
        "Status tepercaya akun Anda dicabut staf, jadi lomba yang sudah terbit tidak dapat Anda tarik. Minta pemilik atau staf lain di institusi ini menariknya, atau hubungi staf Lombakita lewat halaman Kontak.",
      ),
    ).toBeTruthy();
    expect(calls).toEqual([
      "GET /api/v1/competitions/comp_1",
      "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/unpublish",
    ]);
  });
});

describe("InstitutionCompetitionDetailShell freeze", () => {
  const GUIDELINE_TEXT =
    "Penyelenggara tidak meminta kata sandi, kode OTP, PIN, atau data rekening selain untuk pembayaran yang tertulis di halaman lomba.";
  const STAFF_NOTE = "Diminta transfer di luar rekening yang tertulis.";
  const DECISION_DUE_AT = "2027-01-12T03:00:00.000Z";
  const NOTICE: OrganizerFreezeNoticeView = {
    decisionDueAt: DECISION_DUE_AT,
    guidelineItem: "tanpa-kata-sandi",
    staffNote: STAFF_NOTE,
  };
  const FROZEN_PUBLISHED = { ...PUBLISHED_COMPETITION, frozenAt: "2027-01-05T03:00:00.000Z" };
  const WAITING = { ...PUBLISHED_COMPETITION, dateCheckRequiredAt: DECISION_DUE_AT };
  const WITHDRAWABLE = {
    ...PUBLISHED_COMPETITION,
    registrationEndAt: new Date(now() + 5 * DAY).toISOString(),
    eventStartAt: new Date(now() + 10 * DAY).toISOString(),
    eventEndAt: new Date(now() + 11 * DAY).toISOString(),
  };
  const NOT_DECIDING = { ...PARTICIPATION, canCancel: false, canConfirmProceed: false };
  const GET_COMPETITION = "/api/v1/competitions/comp_1";
  const SHOW_AGAIN_URL = "/api/v1/institutions/institusi-contoh/competitions/comp_1/show-again";

  const refusedWith = (status: number, code: string) =>
    ({ ok: false, status, json: async () => ({ error: { code } }) }) as unknown as Response;

  const loadWithParticipation = (competition: unknown, participation: unknown) =>
    okJson({
      competition,
      cabang: [],
      withdrawalClosesAt: (competition as { registrationEndAt: string | null }).registrationEndAt,
      hasActiveRegistrations: true,
      participation,
      publishReadiness: BLOCKED,
    });

  type RecordedCall = { method: string; url: string; expectedUserId: string | null };

  const stubFetchRecording = (responses: Array<() => Response | Promise<Response>>) => {
    const queue = [...responses];
    const calls: RecordedCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          method: init?.method ?? "GET",
          url: String(input),
          expectedUserId: new Headers(init?.headers).get(SESSION_USER_HEADER),
        });
        const next = queue.shift();
        if (!next) throw new Error(`unexpected request: ${calls[calls.length - 1]?.url}`);
        return next();
      }),
    );
    return calls;
  };

  const banner = (title: string): HTMLElement => {
    const element = screen.getByText(title).closest('[data-tone="warning"]');
    if (!(element instanceof HTMLElement)) throw new Error(`no warning banner holds ${title}`);
    return element;
  };

  const paragraphStartingWith = (container: HTMLElement, start: string): HTMLElement => {
    const paragraph = Array.from(container.querySelectorAll("p")).find((candidate) =>
      candidate.textContent?.startsWith(start),
    );
    if (!paragraph) throw new Error(`no paragraph starts with ${start}`);
    return paragraph;
  };

  const toastTypeOf = (text: string): string | null | undefined =>
    screen.getByText(text).closest("[data-toast-type]")?.getAttribute("data-toast-type");

  it("shows the frozen banner with the decision date, the guideline and the staff note", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, FROZEN_PUBLISHED)]);

    mount("institusi-contoh", NOTICE);

    await screen.findByText(ORGANIZER_FREEZE_BANNER_TITLE);
    const frozenBanner = banner(ORGANIZER_FREEZE_BANNER_TITLE);
    const dated = paragraphStartingWith(frozenBanner, ORGANIZER_FREEZE_BANNER_BODY);
    expect(
      dated.textContent?.startsWith(
        `${ORGANIZER_FREEZE_BANNER_BODY} Staf memutuskan paling lambat `,
      ),
    ).toBe(true);
    expect(dated.textContent?.endsWith(".")).toBe(true);
    expect(dated.querySelector("time")?.getAttribute("datetime")).toBe(DECISION_DUE_AT);
    const guideline = paragraphStartingWith(frozenBanner, "Pedoman:");
    expect(guideline.textContent).toBe(`Pedoman: ${GUIDELINE_TEXT}`);
    expect(guideline.querySelector("strong")?.textContent).toBe("Pedoman:");
    const staffNote = paragraphStartingWith(frozenBanner, "Catatan staf:");
    expect(staffNote.textContent).toBe(`Catatan staf: ${STAFF_NOTE}`);
    expect(staffNote.querySelector("strong")?.textContent).toBe("Catatan staf:");
    expect(screen.queryByRole("button", { name: "Tampilkan lagi" })).toBeNull();
  });

  it("leaves out the decision sentence of a freeze that has no decision date", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, FROZEN_PUBLISHED)]);

    mount("institusi-contoh", { decisionDueAt: null, guidelineItem: null, staffNote: null });

    await screen.findByText(ORGANIZER_FREEZE_BANNER_TITLE);
    const frozenBanner = banner(ORGANIZER_FREEZE_BANNER_TITLE);
    const undated = paragraphStartingWith(frozenBanner, ORGANIZER_FREEZE_BANNER_BODY);
    expect(undated.textContent).toBe(ORGANIZER_FREEZE_BANNER_BODY);
    expect(frozenBanner.querySelector("time")).toBeNull();
    expect(frozenBanner.textContent).not.toContain("Catatan staf:");
  });

  it("links the guide's review section from the frozen banner", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, FROZEN_PUBLISHED)]);

    mount("institusi-contoh", null);

    await screen.findByText(ORGANIZER_FREEZE_BANNER_TITLE);
    const frozenBanner = banner(ORGANIZER_FREEZE_BANNER_TITLE);
    expect(
      within(frozenBanner)
        .getByRole("link", { name: "Apa yang terjadi selama pemeriksaan" })
        .getAttribute("href"),
    ).toBe("/panduan#pemeriksaan");
  });

  it("shows the frozen banner without a date when the page read no notice", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, FROZEN_PUBLISHED)]);

    mount("institusi-contoh", null);

    await screen.findByText(ORGANIZER_FREEZE_BANNER_TITLE);
    const frozenBanner = banner(ORGANIZER_FREEZE_BANNER_TITLE);
    expect(paragraphStartingWith(frozenBanner, ORGANIZER_FREEZE_BANNER_BODY).textContent).toBe(
      ORGANIZER_FREEZE_BANNER_BODY,
    );
    expect(frozenBanner.querySelector("time")).toBeNull();
    expect(screen.queryByText("Pedoman:")).toBeNull();
    expect(screen.queryByText("Catatan staf:")).toBeNull();
  });

  it("holds Tarik and the participation decision while frozen and says why", async () => {
    const calls = stubFetchSequence([() => loadOk(BLOCKED, FROZEN_PUBLISHED)]);

    mount("institusi-contoh", NOTICE);

    const withdraw = (await screen.findByRole("button", { name: "Tarik" })) as HTMLButtonElement;
    const decide = cancelButton() as HTMLButtonElement;
    expect(withdraw.disabled).toBe(true);
    expect(withdraw.getAttribute("aria-describedby")).toBe("unpublish-blocked-reason");
    expect(document.getElementById("unpublish-blocked-reason")?.textContent).toBe(
      ORGANIZER_COMPETITION_FROZEN_MESSAGE,
    );
    expect(decide.disabled).toBe(true);
    expect(decide.getAttribute("aria-describedby")).toBe("participation-frozen-reason");
    expect(document.getElementById("participation-frozen-reason")?.textContent).toBe(
      ORGANIZER_COMPETITION_FROZEN_MESSAGE,
    );

    fireEvent.click(withdraw);
    fireEvent.click(decide);

    expect(calls).toEqual(["GET /api/v1/competitions/comp_1"]);
  });

  it("names a refusal of Tarik because the competition is frozen", async () => {
    stubFetchSequence([
      () => loadWithParticipation(WITHDRAWABLE, NOT_DECIDING),
      () => refusedWith(409, "competition_frozen"),
    ]);

    mount("institusi-contoh", null);

    fireEvent.click(await screen.findByRole("button", { name: "Tarik" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Tarik" }));

    expect(await within(dialog).findByText(ORGANIZER_COMPETITION_FROZEN_MESSAGE)).toBeTruthy();
    expect(
      screen.queryByText("Lomba ditarik ke draft dan semua pendaftaran dibatalkan."),
    ).toBeNull();
  });

  it("names a refusal of the participation decision because the competition is frozen", async () => {
    stubFetchSequence([
      () => loadOk(BLOCKED, PUBLISHED_COMPETITION),
      () => refusedWith(409, "competition_frozen"),
    ]);

    mount("institusi-contoh", null);

    await screen.findByRole("button", { name: "Batalkan" });
    await decideToCancel();

    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByText(ORGANIZER_COMPETITION_FROZEN_MESSAGE)).toBeTruthy();
    expect(screen.queryByText("Lomba dibatalkan.")).toBeNull();
  });

  it("offers Tampilkan lagi on a competition waiting for the date check", async () => {
    const calls = stubFetchRecording([
      () => loadOk(BLOCKED, WAITING),
      () => okJson({ competitionId: "comp_1" }),
      () => loadOk(BLOCKED, WAITING),
    ]);

    mount("institusi-contoh", null);

    await screen.findByText(DATE_CHECK_BANNER_TITLE);
    const waitingBanner = banner(DATE_CHECK_BANNER_TITLE);
    expect(within(waitingBanner).getByText(DATE_CHECK_BANNER_BODY)).toBeTruthy();
    expect(screen.queryByText(ORGANIZER_FREEZE_BANNER_TITLE)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tampilkan lagi" }));

    expect(await screen.findByText("Lomba tampil lagi di daftar.")).toBeTruthy();
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls).toEqual([
      { method: "GET", url: GET_COMPETITION, expectedUserId: null },
      { method: "POST", url: SHOW_AGAIN_URL, expectedUserId: "org_1" },
      { method: "GET", url: GET_COMPETITION, expectedUserId: null },
    ]);
  });

  it("names each refusal of Tampilkan lagi", async () => {
    const rows: Array<{ answer: () => Response; message: string }> = [
      {
        answer: () => refusedWith(422, "competition_dates_still_passed"),
        message: "Batas pendaftaran masih terlewat. Majukan dulu batas pendaftaran.",
      },
      {
        answer: () => refusedWith(409, "competition_not_waiting_for_date_check"),
        message: "Lomba ini tidak sedang menunggu untuk ditampilkan lagi.",
      },
      {
        answer: () => refusedWith(409, "session_user_mismatch"),
        message: SESSION_MISMATCH_MESSAGE,
      },
      {
        answer: () => refusedWith(500, "unexpected_code"),
        message: "Lomba gagal ditampilkan lagi. Coba lagi.",
      },
      {
        answer: () => {
          throw new TypeError("network down");
        },
        message: NETWORK_ERROR_MESSAGE,
      },
    ];

    for (const { answer, message } of rows) {
      cleanup();
      const calls = stubFetchRecording([() => loadOk(BLOCKED, WAITING), answer]);
      mount("institusi-contoh", null);

      fireEvent.click(await screen.findByRole("button", { name: "Tampilkan lagi" }));

      expect(await screen.findByText(message)).toBeTruthy();
      expect(toastTypeOf(message)).toBe("error");
      expect(calls.map((call) => call.method)).toEqual(["GET", "POST"]);
      expect(screen.getByRole("button", { name: "Tampilkan lagi" })).toBeTruthy();
    }
  });

  it("shows Tampilkan lagi as waiting until the server answers", async () => {
    stubFetchRecording([() => loadOk(BLOCKED, WAITING), () => new Promise<Response>(() => {})]);

    mount("institusi-contoh", null);

    fireEvent.click(await screen.findByRole("button", { name: "Tampilkan lagi" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Tampilkan lagi" }).getAttribute("aria-busy")).toBe(
        "true",
      );
    });
  });

  it("shows neither banner on a live published competition", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);

    mount("institusi-contoh", null);

    await screen.findByText("Tautan publik");
    expect(screen.queryByText(ORGANIZER_FREEZE_BANNER_TITLE)).toBeNull();
    expect(screen.queryByText(DATE_CHECK_BANNER_TITLE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Tampilkan lagi" })).toBeNull();
  });
});

describe("InstitutionCompetitionDetailShell cabang dashboard", () => {
  const GET_COMPETITION = "/api/v1/competitions/comp_1";
  const FEE_URL = "/api/v1/competitions/comp_1/fee";
  const READY = { canPublish: true, blockers: [] };

  const cardOf = (overrides: Record<string, unknown>) => ({
    id: "cat_1",
    position: 0,
    title: "Biologi",
    registrationEndAt: "2027-03-10T16:59:00.000Z",
    isPaid: false,
    feeWaves: [],
    participationState: "collecting_entries",
    entrantCount: 0,
    unpaidCount: null,
    missingDocumentCount: 0,
    resultPublishedCount: 0,
    ...overrides,
  });

  const loadWithCabang = (
    competition: Record<string, unknown>,
    cabang: unknown[],
    overrides: Record<string, unknown> = {},
  ) =>
    okJson({
      competition,
      cabang,
      withdrawalClosesAt: competition.registrationEndAt,
      hasActiveRegistrations: true,
      participation: PARTICIPATION,
      publishReadiness: READY,
      ...overrides,
    });

  it("shows one card per cabang under Cabang lomba", async () => {
    stubFetchSequence([
      () =>
        loadWithCabang(PUBLISHED_COMPETITION, [
          cardOf({ id: "cat_1", title: "Biologi", participationState: "decision_due" }),
          cardOf({ id: "cat_2", position: 1, title: "Fisika", participationState: "decision_due" }),
        ]),
    ]);

    mount();

    expect(await screen.findByRole("heading", { name: "Cabang lomba" })).toBeTruthy();
    const biologi = screen.getByRole("article", { name: "Biologi" });
    const fisika = screen.getByRole("article", { name: "Fisika" });
    const base = "/institution/institusi-contoh/competitions/lomba-1/participants";
    expect(within(biologi).getByRole("link", { name: "Kelola cabang" }).getAttribute("href")).toBe(
      `${base}?cabang=cat_1`,
    );
    expect(within(fisika).getByRole("link", { name: "Kelola cabang" }).getAttribute("href")).toBe(
      `${base}?cabang=cat_2`,
    );
    expect(screen.queryByText("Mode")).toBeNull();
    expect(screen.queryByText("Topik")).toBeNull();
    expect(screen.queryByText("Minimum peserta")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Menunggu keputusan" })).toBeNull();
  });

  it("gives each cabang card the payments address of its cabang", async () => {
    stubFetchSequence([
      () =>
        loadWithCabang(PUBLISHED_COMPETITION, [
          cardOf({ id: "cat_1", title: "Biologi", isPaid: true, unpaidCount: 2 }),
          cardOf({ id: "cat_2", position: 1, title: "Fisika", isPaid: true, unpaidCount: 1 }),
        ]),
    ]);

    mount();

    await screen.findByRole("heading", { name: "Cabang lomba" });
    const base = "/institution/institusi-contoh/competitions/lomba-1/payments";
    const biologiLink = screen.getByRole("link", { name: "Verifikasi pembayaran Biologi" });
    const fisikaLink = screen.getByRole("link", { name: "Verifikasi pembayaran Fisika" });
    expect(biologiLink.getAttribute("href")).toBe(`${base}?cabang=cat_1`);
    expect(fisikaLink.getAttribute("href")).toBe(`${base}?cabang=cat_2`);
  });

  it("gives the only cabang the payments address without a query", async () => {
    stubFetchSequence([
      () => loadWithCabang(PUBLISHED_COMPETITION, [cardOf({ isPaid: true, unpaidCount: 1 })]),
    ]);

    mount();

    const link = await screen.findByRole("link", { name: "Verifikasi pembayaran" });
    expect(link.getAttribute("href")).toBe(
      "/institution/institusi-contoh/competitions/lomba-1/payments",
    );
  });

  it("shows the only cabang under Peserta with no cabang heading", async () => {
    stubFetchSequence([() => loadWithCabang(PUBLISHED_COMPETITION, [cardOf({})])]);

    mount();

    expect(await screen.findByRole("heading", { name: "Peserta" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Cabang lomba" })).toBeNull();
    expect(screen.getByRole("link", { name: "Kelola" }).getAttribute("href")).toBe(
      "/institution/institusi-contoh/competitions/lomba-1/participants",
    );
  });

  it("names a competition cancelled with its last cabang", async () => {
    const cancelled = {
      ...PUBLISHED_COMPETITION,
      cancelledAt: new Date(now() - DAY).toISOString(),
      cancellationReason: "all_cabang_cancelled",
    };
    stubFetchSequence([
      () =>
        loadWithCabang(cancelled, [
          cardOf({ participationState: "cancelled" }),
          cardOf({ id: "cat_2", position: 1, title: "Kimia", participationState: "cancelled" }),
        ]),
    ]);

    mount();

    expect(await screen.findByText("Semua cabang lomba dibatalkan.")).toBeTruthy();
  });

  it("gives a competition whose only cabang was cancelled the reason of insufficient participants", async () => {
    const cancelled = {
      ...PUBLISHED_COMPETITION,
      cancelledAt: new Date(now() - DAY).toISOString(),
      cancellationReason: "all_cabang_cancelled",
    };
    stubFetchSequence([
      () => loadWithCabang(cancelled, [cardOf({ participationState: "cancelled" })]),
    ]);

    mount();

    expect(await screen.findAllByText("Minimum peserta tidak tercapai.")).not.toHaveLength(0);
    expect(screen.queryByText("Semua cabang lomba dibatalkan.")).toBeNull();
  });

  it("closes withdrawal at the earliest cabang close", async () => {
    const competition = {
      ...PUBLISHED_COMPETITION,
      registrationEndAt: new Date(now() + 5 * DAY).toISOString(),
      eventStartAt: new Date(now() + 10 * DAY).toISOString(),
    };
    stubFetchSequence([
      () =>
        loadWithCabang(competition, [cardOf({})], {
          withdrawalClosesAt: new Date(now() - DAY).toISOString(),
        }),
    ]);

    mount();

    const withdraw = (await screen.findByRole("button", { name: "Tarik" })) as HTMLButtonElement;
    expect(withdraw.disabled).toBe(true);
    expect(document.getElementById("unpublish-blocked-reason")?.textContent).toBe(
      "Pendaftaran sudah ditutup. Lomba tidak dapat ditarik lagi; gunakan keputusan minimum peserta yang tersedia.",
    );
  });

  type PaidDraftCall = { method: string; url: string; headers: Headers; body: unknown };

  const stubPaidDraft = () => {
    const calls: PaidDraftCall[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({
          method: init?.method ?? "GET",
          url,
          headers: new Headers(init?.headers),
          body: init?.body,
        });
        if (url === FEE_URL) {
          return okJson({
            feeRule: {
              id: "rule_1",
              basisPoints: 250,
              flatAmount: 0,
              minimumFeeAmount: null,
              maximumFeeAmount: null,
              currency: "IDR",
            },
          });
        }
        if (url === GET_COMPETITION) {
          return loadWithCabang(COMPETITION, [
            cardOf({
              title: "Fisika",
              isPaid: true,
              feeWaves: [
                { position: 0, amount: 50000, endDate: "2027-02-02" },
                { position: 1, amount: 75000, endDate: null },
              ],
              unpaidCount: 0,
            }),
          ]);
        }
        throw new Error(`unexpected request: ${url}`);
      }),
    );
    return calls;
  };

  it("links a paid draft to its last step and publishes nothing itself", async () => {
    const calls = stubPaidDraft();

    mount();

    await screen.findByRole("heading", { level: 2, name: "Aksi status" });
    expectOnlyALinkToTheLastStep(calls.map((call) => call.url));
  });

  it("shows the participation decision buttons and no owner-only sentence", async () => {
    const OWNER_ONLY_NOTE =
      "Hanya pemilik institusi yang dapat memilih untuk tetap menjalankan atau membatalkan lomba.";
    const loadDecisionDue = () =>
      okJson({
        competition: PUBLISHED_COMPETITION,
        topics: [],
        cabang: [],
        withdrawalClosesAt: PUBLISHED_COMPETITION.registrationEndAt,
        hasActiveRegistrations: true,
        participation: { ...PARTICIPATION, canCancel: true, canConfirmProceed: true },
        publishReadiness: BLOCKED,
      });

    stubFetchSequence([loadDecisionDue]);
    mount("institusi-contoh", null);

    expect(await screen.findByRole("button", { name: "Tetap jalankan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Batalkan" })).toBeTruthy();
    expect(screen.queryByText(OWNER_ONLY_NOTE)).toBeNull();
  });

  it("names no team and no money in the cancel dialog of a competition without a branch", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);
    mount();
    await screen.findByRole("button", { name: "Batalkan" });

    fireEvent.click(cancelButton());

    const dialog = await screen.findByRole("alertdialog", { name: "Batalkan lomba?" });
    expect(
      within(dialog).getByText(
        "Minimum peserta belum tercapai. Lomba akan tetap terlihat dengan status Dibatalkan, semua pendaftaran aktif dibatalkan, dan peserta diberi tahu. Tindakan ini tidak dapat dibatalkan.",
      ),
    ).toBeTruthy();
  });
});

describe("InstitutionCompetitionDetailShell fee consent banner", () => {
  const FEE_BANNER_LEAD = "Biaya layanan Lombakita berubah mulai 3 Januari 2027";
  const FEE_BANNER: FeeConsentBannerView = {
    feeRuleId: "rule_g",
    phase: "scheduled",
    startDateText: "3 Januari 2027",
    currentTermsText: "0%",
    newTermsText: "2,5%",
    institutionName: "Komunitas Pena",
  };

  it("shows the fee consent banner it is given", async () => {
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);
    const withBanner = mount("institusi-contoh", null, FEE_BANNER);

    expect(await screen.findByText(FEE_BANNER_LEAD)).toBeTruthy();

    withBanner.unmount();
    stubFetchSequence([() => loadOk(BLOCKED, PUBLISHED_COMPETITION)]);
    mount("institusi-contoh", null);

    await screen.findByText(PUBLISHED_COMPETITION.title);
    expect(screen.queryByText(FEE_BANNER_LEAD)).toBeNull();
  });
});

describe("InstitutionCompetitionDetailShell a read that fails", () => {
  const LIST_HREF = "/institution/institusi-contoh/competitions";
  const thrownRead = (): Response => {
    throw new TypeError("Failed to fetch");
  };
  const serverError = () => ({ ok: false, status: 500, json: async () => ({}) }) as Response;
  const notFound = () =>
    ({
      ok: false,
      status: 404,
      json: async () => ({ error: { code: "competition_not_found" } }),
    }) as Response;
  const retryButton = () => screen.getByRole("button", { name: "Coba lagi" });
  const skeletons = () => document.querySelectorAll(".skeleton").length;

  it.each([
    ["throws", thrownRead],
    ["answers 500", serverError],
  ])("shows the failure page when the first read %s", async (_name, read) => {
    stubFetchSequence([read]);

    mount();

    expect(await screen.findByRole("heading", { name: "Terjadi kesalahan" })).toBeTruthy();
    // Once: the page says it and no toast says it again.
    expect(screen.getAllByText(LOAD_FAILED_MESSAGE)).toHaveLength(1);
    const back = screen.getByRole("link", { name: "Kembali ke daftar" });
    expect(back.getAttribute("href")).toBe(LIST_HREF);
    const controls = [...screen.getByRole("alert").querySelectorAll("button, a")];
    expect(controls).toEqual([retryButton(), back]);
    expect(skeletons()).toBe(0);
  });

  it("keeps the retry button on screen with the focus while the new read runs", async () => {
    stubFetchSequence([thrownRead, () => new Promise(() => {}) as unknown as Response]);
    mount();
    await screen.findByRole("heading", { name: "Terjadi kesalahan" });
    const retry = retryButton();
    retry.focus();

    fireEvent.click(retry);

    await waitFor(() => expect(retry.getAttribute("aria-busy")).toBe("true"));
    expect(retry.isConnected).toBe(true);
    expect(document.activeElement).toBe(retry);
  });

  it("shows the competition when the retry works", async () => {
    stubFetchSequence([thrownRead, () => loadOk(BLOCKED)]);
    mount();
    await screen.findByRole("heading", { name: "Terjadi kesalahan" });

    fireEvent.click(retryButton());

    expect(await screen.findByText(COMPETITION.title)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Coba lagi" })).toBeNull();
  });

  it("keeps the not-found page and its toast for a competition that is not there", async () => {
    stubFetchSequence([notFound]);

    mount();

    expect(await screen.findByRole("heading", { name: "Lomba tidak ditemukan" })).toBeTruthy();
    expect(screen.getByText("Lomba tidak ditemukan.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Coba lagi" })).toBeNull();
  });

  it("keeps the competition on screen when a later read throws", async () => {
    stubFetchSequence([() => loadOk(BLOCKED), () => decisionOk, thrownRead]);
    mount();
    await screen.findByText(UNVERIFIED_REASON);

    await decideToCancel();

    expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
    expect(screen.getByText(COMPETITION.title)).toBeTruthy();
    expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull();
    expect(skeletons()).toBe(0);
  });

  it("lets a read that was overtaken by a newer one change nothing", async () => {
    let answerFirstRead: (response: Response) => void = () => {};
    const firstRead = new Promise<Response>((resolve) => {
      answerFirstRead = resolve;
    });
    const calls = stubFetchSequence([
      () => firstRead as unknown as Response,
      () => loadOk(BLOCKED),
    ]);
    const shellOf = (competitionId: string) => (
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionDetailShell
            institutionSlug="institusi-contoh"
            competitionId={competitionId}
            expectedUserId="org_1"
            initialPublishReadiness={BLOCKED}
            freezeNotice={null}
            publicLinimasaNodes={null}
            primaryTopic={null}
            nowIso="2026-12-08T00:00:00.000Z"
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    );
    const view = render(shellOf("comp_0"));
    await waitFor(() => expect(calls).toHaveLength(1));
    view.rerender(shellOf("comp_1"));
    await screen.findByText(COMPETITION.title);

    await act(async () => answerFirstRead(serverError()));

    expect(screen.getByText(COMPETITION.title)).toBeTruthy();
    expect(screen.queryByText(LOAD_FAILED_MESSAGE)).toBeNull();
  });
});
