// @vitest-environment jsdom
//
// WHAT THIS FILE EXISTS TO PIN (C2.2).
//
// F5: a readiness answer the shell could not REFRESH must not keep the publish control disabled. The server is still the authority — pressing Terbitkan sends
// the attempt, and a refusal comes back as Indonesian text through `competition-publish-messages` —
// so an unknown answer disables nothing and prints no reason. A reason is a claim about what the
// server will do, and after a failed read the shell has just admitted it does not know.
//
// The SECOND save is what makes the F5 test able to fail. A single failed refetch proves only that
// the control is enabled afterwards; it is satisfied by an implementation that never becomes ready
// again, which would leave the reason permanently unreachable. The sequence therefore runs
// known-blocked → unknown → known-blocked and asserts each state.
//
// A2: a DISABLED Terbitkan must always carry a visible reason. The server's checklist reason is
// dropped only when the shell is already saying the same thing about this form: on missing fields,
// out-of-order dates and a registration window that has CLOSED (competition-core.ts:877-883).
//
// A6: a successful read clears the unknown state even when the response omits the optional
// `publishReadiness` key.

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { SESSION_MISMATCH_MESSAGE } from "@/lib/session/session-fetch";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { COMPETITION_GUIDELINES } from "@/lib/competitions/competition-guidelines";
import { formatRupiah } from "@/lib/finance/payment-display";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";
import { CompetitionEligibilityEditor } from "./competition-eligibility-editor";
import { CompetitionFeeSection } from "./competition-fee-section";
import { CompetitionPrizesEditor } from "./competition-prizes-editor";
import { CompetitionRoundsEditor } from "./competition-rounds-editor";
import { CompetitionTopicsEditor } from "./competition-topics-editor";

const { mockPush, mockReplace } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
}));

// PageTransitionProvider reads the pathname; the shell reads the router for its navigations.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mockPush, replace: mockReplace }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit",
}));

// jsdom does no layout, so it has no scrollIntoView; a failed Lanjut or Simpan scrolls to the first error.
beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

// The vitest config clears no mocks between tests.
beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
});

const DAY = 24 * 60 * 60 * 1000;

// A checklist-valid, future-dated timeline: registrationStart < registrationEnd <
// eventStart < eventEnd <= resultAnnouncement. The shell validates this
// on the client (`validateCompetitionTimeline`), so a fixture that failed it would disable Terbitkan
// for a reason of the test's own making.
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
  description: "Deskripsi kompetisi untuk pengujian.",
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

const BLOCKED = {
  canPublish: false,
  blockers: ["competition_institution_not_verified" as const],
};
const READY = { canPublish: true, blockers: [] as const };

// The exact sentence `competition-publish-messages.ts` renders for that code.
const UNVERIFIED_REASON =
  "Kompetisi berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.";
const VALIDATION_REASON = "Data kompetisi belum lengkap atau belum valid.";
const REGISTRATION_END_PAST_MESSAGE =
  "Tanggal berakhir pendaftaran sudah lewat. Pilih tanggal mendatang agar kompetisi dapat diterbitkan.";
// The server's message is never shown: a refused load with no known code shows the load fallback.
const SERVER_LOAD_FAILED_MESSAGE = "Gagal memuat kompetisi.";
const LOAD_FAILED_MESSAGE = "Data kompetisi gagal dimuat. Muat ulang halaman lalu coba lagi.";

const BLOCKED_BY_CHECKLIST = {
  canPublish: false,
  blockers: ["competition_publish_validation_failed" as const],
};

// The same competition with its registration window CLOSED and its ordering still valid.
// `getMissingCompetitionPublishFields` reads presence only and `validateCompetitionTimeline`
// compares fields to each other and never to the clock, so the shell reads the clock for the
// registration end on its own (D160) and names that field.
const closedRegistrationWindow = () => {
  const now = Date.now();
  return {
    registrationStartAt: new Date(now - 30 * DAY).toISOString(),
    registrationEndAt: new Date(now - 20 * DAY).toISOString(),
    eventStartAt: new Date(now + 10 * DAY).toISOString(),
    eventEndAt: new Date(now + 11 * DAY).toISOString(),
    resultAnnouncementAt: new Date(now + 20 * DAY).toISOString(),
  };
};

const STORED_TOPICS = ["hackathon"];

// A competition read carries the stored topics beside it, like the route does. A body that names no
// topics gets one, so a fixture that is not about topics is a complete draft; a test about topics
// names them itself.
const withStoredTopics = (body: unknown): unknown => {
  if (typeof body !== "object" || body === null) return body;
  if (!("competition" in body) || "topics" in body) return body;
  return { ...body, topics: STORED_TOPICS };
};

const okJson = (body: unknown): Response =>
  ({ ok: true, json: async () => withStoredTopics(body) }) as unknown as Response;

const failedJson = (body: unknown): Response =>
  ({ ok: false, json: async () => body }) as unknown as Response;

const loadOk = (publishReadiness: unknown) =>
  okJson({ competition: COMPETITION, publishReadiness });
// A successful read whose payload omits the OPTIONAL `publishReadiness` key. The type says the key
// may be absent, so the shell has to behave for a response that carries no new answer.
const loadOkWithoutReadiness = okJson({ competition: COMPETITION });
const patchOk = okJson({ competition: COMPETITION });
const loadFailed = failedJson({ error: { message: SERVER_LOAD_FAILED_MESSAGE } });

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

const mount = () =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionEditShell
          institutionSlug="institusi-contoh"
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={BLOCKED}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

const publishButton = () => screen.getByRole("button", { name: "Terbitkan" });
const saveButton = () => screen.getByRole("button", { name: "Simpan" });

describe("InstitutionCompetitionEditShell save body", () => {
  it("does not send an empty patch when a published form has no changes", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () =>
        failedJson({
          error: {
            code: "competition_invalid_payload",
            message: "At least one editable competition field is required",
          },
        }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });
    fireEvent.click(saveButton());
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
    expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
  });

  it("sends the changed cutoff form field after cancellation is toggled back off", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => okJson({ competition }),
      () => okJson({ competition, publishReadiness: READY }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });
    const cancellationCheckbox = screen.getByRole("checkbox", {
      name: "Izinkan peserta membatalkan pendaftaran sendiri",
    });
    fireEvent.click(cancellationCheckbox);
    fireEvent.change(
      screen.getByLabelText(
        /^Batas pembatalan \(hari sebelum acara mulai\)(?: \* \(wajib\)| \(opsional\))?$/,
      ),
      {
        target: { value: "3" },
      },
    );
    fireEvent.click(cancellationCheckbox);
    fireEvent.click(saveButton());
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));
    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    const body = JSON.parse(patchCall![1]!.body as string);
    expect(body).toEqual({ cancellationCutoffDays: null });
  });

  it.each(["published", "draft"])(
    "sends only changed fields for published saves and every field for drafts (%s)",
    async (status) => {
      const competition = { ...COMPETITION, status, ...closedRegistrationWindow() };
      stubFetchSequence([
        () => okJson({ competition, publishReadiness: READY }),
        () => okJson({ competition }),
        () => okJson({ competition, publishReadiness: READY }),
      ]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });
      fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
      fireEvent.click(saveButton());
      await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));
      const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
      const body = JSON.parse(patchCall![1]!.body as string);
      if (status === "published") {
        expect(body).toEqual({ description: "Deskripsi baru" });
        return;
      }
      const minuteDate = (iso: string) => {
        const date = new Date(iso);
        date.setSeconds(0, 0);
        return date.toISOString();
      };
      expect(body).toEqual({
        title: competition.title,
        slug: competition.slug,
        description: "Deskripsi baru",
        mode: competition.mode,
        location: competition.location,
        minTeamSize: null,
        maxTeamSize: null,
        minimumParticipantEntries: competition.minimumParticipantEntries,
        registrationStartAt: minuteDate(competition.registrationStartAt),
        registrationEndAt: minuteDate(competition.registrationEndAt),
        eventStartAt: minuteDate(competition.eventStartAt),
        eventEndAt: minuteDate(competition.eventEndAt),
        resultAnnouncementAt: minuteDate(competition.resultAnnouncementAt),
        allowCancellation: false,
        cancellationCutoffDays: null,
      });
    },
  );

  it("sends only a later registration deadline on a published save while the date check is required", async () => {
    const competition = {
      ...COMPETITION,
      status: "published",
      ...validTimeline(),
      dateCheckRequiredAt: new Date().toISOString(),
    };
    const deadline = new Date(competition.registrationEndAt);
    deadline.setDate(deadline.getDate() + 1);
    deadline.setSeconds(0, 0);
    const updated = { ...competition, registrationEndAt: deadline.toISOString() };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => okJson({ competition: updated }),
      () => okJson({ competition: updated, publishReadiness: READY }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });
    const deadlineInput = screen.getByLabelText(/Pendaftaran berakhir/);
    const localDeadline = new Date(deadline);
    localDeadline.setMinutes(localDeadline.getMinutes() - localDeadline.getTimezoneOffset());
    fireEvent.change(deadlineInput, {
      target: { value: localDeadline.toISOString().slice(0, 16) },
    });
    fireEvent.click(saveButton());
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));
    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    const body = JSON.parse(patchCall![1]!.body as string);
    expect(body).toEqual({ registrationEndAt: deadline.toISOString() });
  });

  it("sends no unchanged date key on a published save with stored seconds", async () => {
    const timeline = validTimeline();
    for (const field of Object.keys(timeline) as Array<keyof typeof timeline>) {
      const date = new Date(timeline[field]);
      date.setSeconds(37, 555);
      timeline[field] = date.toISOString();
    }
    const competition = { ...COMPETITION, status: "published", ...timeline };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => okJson({ competition }),
      () => okJson({ competition, publishReadiness: READY }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });
    fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));
    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    const body = JSON.parse(patchCall![1]!.body as string);
    for (const field of Object.keys(timeline)) {
      expect(Object.hasOwn(body, field), field).toBe(false);
    }
  });

  it.each(["published", "draft"])(
    "sends the immutable fields only for a draft (%s)",
    async (status) => {
      const competition = { ...COMPETITION, status };
      stubFetchSequence([
        () => okJson({ competition, publishReadiness: READY }),
        () => okJson({ competition }),
        () => okJson({ competition, publishReadiness: READY }),
      ]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });
      fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
      fireEvent.click(saveButton());

      await waitFor(() => {
        const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
        expect(patchCall).toBeDefined();
        const body = JSON.parse(patchCall![1]!.body as string) as Record<string, unknown>;
        expect(body.description).toBe("Deskripsi baru");
        for (const field of ["mode", "minTeamSize", "maxTeamSize", "minimumParticipantEntries"]) {
          expect(Object.hasOwn(body, field), field).toBe(status === "draft");
        }
      });
      await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));
    },
  );
});

describe("InstitutionCompetitionEditShell after publish", () => {
  const PUBLISHED_TEAM = {
    ...COMPETITION,
    status: "published",
    mode: "team",
    minTeamSize: 3,
    maxTeamSize: 4,
    allowCancellation: true,
    cancellationCutoffDays: 3,
  };
  const loadPublishedTeam = () => okJson({ competition: PUBLISHED_TEAM, publishReadiness: READY });
  const SLUG_REASON =
    "Slug tidak dapat diubah setelah kompetisi terbit, agar tautan yang sudah dibagikan tetap berfungsi.";
  const MIN_REASON = "Setelah kompetisi terbit, minimum anggota tim hanya dapat diturunkan.";
  const CLOSE_REASON =
    "Setelah kompetisi terbit, tanggal tutup pendaftaran tidak dapat diubah, kecuali setelah pemeriksaan staf selesai.";
  const PUBLISHED_TEAM_AWAITING_DATE_CHECK = {
    ...PUBLISHED_TEAM,
    dateCheckRequiredAt: new Date().toISOString(),
  };
  const loadPublishedTeamAwaitingDateCheck = () =>
    okJson({ competition: PUBLISHED_TEAM_AWAITING_DATE_CHECK, publishReadiness: READY });
  const START_REASON =
    "Setelah kompetisi terbit, tanggal mulai acara hanya dapat diundur, selama acara belum dimulai.";
  const CANCEL_REASON = "Setelah kompetisi terbit, izin pembatalan tidak dapat dicabut.";
  const CUTOFF_REASON = "Setelah kompetisi terbit, batas pembatalan hanya dapat dikurangi.";
  const toLocalInput = (date: Date): string => {
    const local = new Date(date);
    local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
    return local.toISOString().slice(0, 16);
  };

  it("shows the slug of a published competition locked, with its reason", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });
    const slugInput = screen.getByLabelText(/^Slug/) as HTMLInputElement;

    expect({
      disabled: slugInput.disabled,
      describedBy: slugInput.getAttribute("aria-describedby"),
      reason: document.getElementById("slug-lock")?.textContent,
    }).toEqual({ disabled: true, describedBy: "slug-lock", reason: SLUG_REASON });
  });

  it("holds back a raised team minimum of a published competition and says why", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/^Min\. anggota tim/), { target: { value: "4" } });
    fireEvent.submit(document.querySelector(".competition-edit-form")!);
    await waitFor(() => expect(screen.getAllByText(MIN_REASON)).toHaveLength(2));
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));

    expect({
      line: document.getElementById("min-team-size-lock")?.getAttribute("role"),
      saveDisabled: saveButton().hasAttribute("disabled"),
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({ line: "alert", saveDisabled: false, requests: 1 });
  });

  describe("the location", () => {
    const LOCATION_REASON =
      "Setelah kompetisi terbit, lokasi tidak dapat dikosongkan atau dipersempit. Memilih Hybrid selalu diizinkan.";
    const loadPublishedAt = (location: string | null) => () =>
      okJson({
        competition: { ...COMPETITION, status: "published", location },
        publishReadiness: READY,
      });
    const locationControl = () => screen.getByRole("combobox", { name: /^Lokasi/ });
    const chooseLocation = (label: string) => {
      fireEvent.click(locationControl());
      fireEvent.click(screen.getByRole("option", { name: label }));
    };
    const patchBody = () => {
      const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
      return JSON.parse(patchCall![1]!.body as string);
    };

    it("holds back a narrower location of a published competition and says why", async () => {
      stubFetchSequence([loadPublishedAt("hybrid")]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      chooseLocation("Online");
      fireEvent.submit(document.querySelector(".competition-edit-form")!);
      await waitFor(() => expect(screen.getAllByText(LOCATION_REASON)).toHaveLength(2));

      expect({
        line: document.getElementById("location-lock")?.getAttribute("role"),
        requests: vi.mocked(fetch).mock.calls.length,
      }).toEqual({ line: "alert", requests: 1 });
    });

    it("shows the lock line under the location before anything is chosen", async () => {
      stubFetchSequence([loadPublishedAt("online")]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      expect({
        line: document.getElementById("location-lock")?.textContent,
        role: document.getElementById("location-lock")?.getAttribute("role"),
      }).toEqual({ line: LOCATION_REASON, role: null });
    });

    it("sends a move to hybrid of a published competition, and only that field", async () => {
      stubFetchSequence([
        loadPublishedAt("online"),
        () => okJson({ competition: COMPETITION }),
        loadPublishedAt("hybrid"),
      ]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      chooseLocation("Hybrid");
      fireEvent.click(saveButton());
      await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));

      expect(patchBody()).toEqual({ location: "hybrid" });
    });

    it("keeps the control of a published competition with no location enabled", async () => {
      stubFetchSequence([loadPublishedAt(null)]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      expect((locationControl() as HTMLButtonElement).disabled).toBe(false);
    });

    it("leaves an empty location out of the save of an unrelated edit", async () => {
      stubFetchSequence([
        loadPublishedAt(null),
        () => okJson({ competition: COMPETITION }),
        loadPublishedAt(null),
      ]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
      fireEvent.click(saveButton());
      await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));

      expect(patchBody()).toEqual({ description: "Deskripsi baru" });
    });

    it("sends the location chosen on a draft", async () => {
      stubFetchSequence([
        () =>
          okJson({
            competition: { ...COMPETITION, location: null },
            publishReadiness: READY,
          }),
        () => okJson({ competition: COMPETITION }),
        () => okJson({ competition: COMPETITION, publishReadiness: READY }),
      ]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      chooseLocation("Offline");
      fireEvent.click(saveButton());
      await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));

      expect(patchBody()).toMatchObject({ location: "offline" });
    });

    it("names Lokasi among the fields a draft still needs, and says nothing of it on a published one", async () => {
      stubFetchSequence([
        () =>
          okJson({
            competition: { ...COMPETITION, location: null },
            publishReadiness: BLOCKED_BY_CHECKLIST,
          }),
      ]);
      const draft = mount();
      await screen.findByRole("button", { name: "Terbitkan" });
      const statusLine = () => document.querySelector("#publish-readiness-message > span");

      expect(statusLine()?.textContent).toBe("Lengkapi untuk menerbitkan: Lokasi");

      draft.unmount();
      stubFetchSequence([loadPublishedAt(null)]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      expect(screen.queryByText(/Lengkapi untuk menerbitkan/)).toBeNull();
    });
  });

  it("moves focus to the first field in error and says how many when Simpan is pressed with one", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    const minTeamSize = screen.getByLabelText(/^Min\. anggota tim/);
    fireEvent.change(minTeamSize, { target: { value: "4" } });
    fireEvent.click(saveButton());

    await waitFor(() => expect(document.activeElement).toBe(minTeamSize));
    expect({
      status: document.querySelector('p.sr-only[role="status"]')?.textContent,
      scrolledTo: scrollIntoView.mock.contexts[0],
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({ status: "Periksa 1 isian", scrolledTo: minTeamSize, requests: 1 });
    scrollIntoView.mockRestore();
  });

  it("sends a lowered team minimum and a raised team maximum of a published competition", async () => {
    stubFetchSequence([
      loadPublishedTeam,
      () => okJson({ competition: PUBLISHED_TEAM }),
      loadPublishedTeam,
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/^Min\. anggota tim/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/^Maks\. anggota tim/), { target: { value: "6" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));

    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    const body = JSON.parse(patchCall![1]!.body as string);
    expect(body).toEqual({ minTeamSize: 2, maxTeamSize: 6 });
  });

  it("holds back an earlier registration close of a published competition and says why", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Pendaftaran berakhir/), {
      target: {
        value: toLocalInput(
          new Date(new Date(PUBLISHED_TEAM.registrationEndAt).getTime() - 4 * DAY),
        ),
      },
    });

    expect({
      line: document.getElementById("registration-end-lock")?.getAttribute("role"),
      text: document.getElementById("registration-end-lock")?.textContent,
      saveDisabled: saveButton().hasAttribute("disabled"),
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({ line: "alert", text: CLOSE_REASON, saveDisabled: false, requests: 1 });
  });

  it("holds back a later registration close of a published competition and says why", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Pendaftaran berakhir/), {
      target: {
        value: toLocalInput(
          new Date(new Date(PUBLISHED_TEAM.registrationEndAt).getTime() + 4 * DAY),
        ),
      },
    });
    fireEvent.submit(document.querySelector(".competition-edit-form")!);
    await waitFor(() => expect(screen.getAllByText(CLOSE_REASON)).toHaveLength(2));

    expect({
      line: document.getElementById("registration-end-lock")?.getAttribute("role"),
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({ line: "alert", requests: 1 });
  });

  it("shows the registration close of a published competition read-only until the date check is required", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    const closeField = screen.getByLabelText(/Pendaftaran berakhir/) as HTMLInputElement;

    expect(closeField.readOnly).toBe(true);
  });

  it("lets the registration close of a published competition move while the date check is required", async () => {
    stubFetchSequence([loadPublishedTeamAwaitingDateCheck]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    const closeField = screen.getByLabelText(/Pendaftaran berakhir/) as HTMLInputElement;

    expect(closeField.readOnly).toBe(false);
  });

  it("still holds back an earlier registration close while the date check is required", async () => {
    stubFetchSequence([loadPublishedTeamAwaitingDateCheck]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Pendaftaran berakhir/), {
      target: {
        value: toLocalInput(
          new Date(new Date(PUBLISHED_TEAM.registrationEndAt).getTime() - 4 * DAY),
        ),
      },
    });

    expect(document.getElementById("registration-end-lock")?.getAttribute("role")).toBe("alert");
  });

  it("holds back an earlier event start of a published competition and says why", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/^Acara mulai/), {
      target: {
        value: toLocalInput(new Date(new Date(PUBLISHED_TEAM.eventStartAt).getTime() - 5 * DAY)),
      },
    });

    expect({
      line: document.getElementById("event-start-lock")?.getAttribute("role"),
      text: document.getElementById("event-start-lock")?.textContent,
      saveDisabled: saveButton().hasAttribute("disabled"),
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({ line: "alert", text: START_REASON, saveDisabled: false, requests: 1 });
  });

  it("locks the right to cancel of a published competition that allows it, and holds back a larger cutoff", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    const checkboxDisabled = (
      screen.getByRole("checkbox", {
        name: "Izinkan peserta membatalkan pendaftaran sendiri",
      }) as HTMLInputElement
    ).disabled;
    const cancelReason = document.getElementById("allow-cancellation-lock")?.textContent;

    fireEvent.change(screen.getByLabelText(/^Batas pembatalan/), { target: { value: "5" } });
    const cutoffReason = document.getElementById("cancellation-cutoff-lock")?.textContent;
    const raisedLine = document.getElementById("cancellation-cutoff-lock")?.getAttribute("role");
    const raisedSaveDisabled = saveButton().hasAttribute("disabled");

    fireEvent.change(screen.getByLabelText(/^Batas pembatalan/), { target: { value: "1" } });
    const loweredLine = document.getElementById("cancellation-cutoff-lock")?.getAttribute("role");
    const loweredSaveDisabled = saveButton().hasAttribute("disabled");

    expect({
      checkboxDisabled,
      cancelReason,
      cutoffReason,
      raisedLine,
      raisedSaveDisabled,
      loweredLine,
      loweredSaveDisabled,
    }).toEqual({
      checkboxDisabled: true,
      cancelReason: CANCEL_REASON,
      cutoffReason: CUTOFF_REASON,
      raisedLine: "alert",
      raisedSaveDisabled: false,
      loweredLine: null,
      loweredSaveDisabled: false,
    });
  });

  it("shows no publish lock on a draft", async () => {
    stubFetchSequence([
      () =>
        okJson({ competition: { ...PUBLISHED_TEAM, status: "draft" }, publishReadiness: READY }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    expect({
      slugDisabled: (screen.getByLabelText(/^Slug/) as HTMLInputElement).disabled,
      lockLines: document.querySelectorAll('[id$="-lock"]').length,
      slugHelp: screen.queryByText("Gunakan huruf kecil, angka, dan tanda hubung.") !== null,
    }).toEqual({ slugDisabled: false, lockLines: 0, slugHelp: true });
  });

  it.each([
    {
      state: "a published competition in both mode",
      competition: { ...PUBLISHED_TEAM, mode: "both", minTeamSize: 1, maxTeamSize: 4 },
      min: ["form-label", "form-input-lock-wrap", "form-help"],
      max: ["form-label", "form-input", "form-help"],
      minLine:
        "Minimum anggota tim tetap 1 karena kompetisi ini juga menerima pendaftaran individu.",
    },
    {
      state: "a published competition in team mode",
      competition: PUBLISHED_TEAM,
      min: ["form-label", "form-input", "form-help"],
      max: ["form-label", "form-input", "form-help"],
      minLine: MIN_REASON,
    },
    {
      state: "a draft in both mode",
      competition: {
        ...PUBLISHED_TEAM,
        status: "draft",
        mode: "both",
        minTeamSize: 1,
        maxTeamSize: 4,
      },
      min: ["form-label", "form-input-lock-wrap"],
      max: ["form-label", "form-input"],
      minLine: undefined,
    },
  ])(
    "keeps the team size fields in one row with the label and input first, on $state",
    async ({ competition, min, max, minLine }) => {
      stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      const minField = screen.getByLabelText(/^Min\. anggota tim/).closest(".form-field")!;
      const maxField = screen.getByLabelText(/^Maks\. anggota tim/).closest(".form-field")!;
      const classesOf = (field: Element) => Array.from(field.children, (child) => child.className);

      expect({
        sameRow: minField.parentElement === maxField.parentElement,
        row: minField.parentElement?.className,
        min: classesOf(minField),
        max: classesOf(maxField),
        minLine: document.getElementById("min-team-size-lock")?.textContent,
      }).toEqual({ sameRow: true, row: "form-grid", min, max, minLine });
    },
  );

  it("holds back an earlier event end once a published competition's event has started", async () => {
    const now = Date.now();
    const started = {
      ...PUBLISHED_TEAM,
      registrationStartAt: new Date(now - 40 * DAY).toISOString(),
      registrationEndAt: new Date(now - 30 * DAY).toISOString(),
      eventStartAt: new Date(now - DAY).toISOString(),
      eventEndAt: new Date(now + 2 * DAY).toISOString(),
      resultAnnouncementAt: new Date(now + 10 * DAY).toISOString(),
    };
    stubFetchSequence([() => okJson({ competition: started, publishReadiness: READY })]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/^Acara berakhir/), {
      target: { value: toLocalInput(new Date(now + DAY)) },
    });

    expect({
      line: document.getElementById("event-end-lock")?.getAttribute("role"),
      text: document.getElementById("event-end-lock")?.textContent,
      saveDisabled: saveButton().hasAttribute("disabled"),
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({
      line: "alert",
      text: "Setelah acara dimulai, tanggal berakhir acara hanya dapat diundur.",
      saveDisabled: false,
      requests: 1,
    });
  });

  it("names the pending transfer when the server holds a later close", async () => {
    stubFetchSequence([
      loadPublishedTeamAwaitingDateCheck,
      () => failedJson({ error: { code: "competition_close_waits_for_transfer_review" } }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Pendaftaran berakhir/), {
      target: {
        value: toLocalInput(
          new Date(new Date(PUBLISHED_TEAM.registrationEndAt).getTime() + 4 * DAY),
        ),
      },
    });
    fireEvent.click(saveButton());
    const dialog = await screen.findByRole("alertdialog");

    expect({
      title: within(dialog).queryByText("Perubahan belum dapat disimpan") !== null,
      sentence:
        within(dialog).queryByText(
          "Pendaftaran belum dapat diperpanjang karena masih ada bukti transfer yang menunggu verifikasi. Verifikasi atau tolak bukti transfer itu terlebih dahulu, lalu simpan lagi.",
        ) !== null,
      unpublishAdvice: screen.queryByText(/batalkan publikasi/),
    }).toEqual({ title: true, sentence: true, unpublishAdvice: null });
  });

  it("tells the host to reload when the competition changed during the edit", async () => {
    stubFetchSequence([
      loadPublishedTeamAwaitingDateCheck,
      () => failedJson({ error: { code: "competition_changed_during_edit" } }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Pendaftaran berakhir/), {
      target: {
        value: toLocalInput(
          new Date(new Date(PUBLISHED_TEAM.registrationEndAt).getTime() + 4 * DAY),
        ),
      },
    });
    fireEvent.click(saveButton());
    const toast = await screen.findByText(
      "Kompetisi ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
    );

    expect({
      toast: toast.textContent,
      fallback: screen.queryByText("Perubahan gagal disimpan. Coba lagi."),
      dialog: screen.queryByRole("alertdialog"),
    }).toEqual({
      toast: "Kompetisi ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
      fallback: null,
      dialog: null,
    });
  });

  it("tells a host whose trust staff removed that the live competition keeps its public fields", async () => {
    stubFetchSequence([
      loadPublishedTeamAwaitingDateCheck,
      () => failedJson({ error: { code: "competition_public_edit_blocked_trust_removed" } }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Pendaftaran berakhir/), {
      target: {
        value: toLocalInput(
          new Date(new Date(PUBLISHED_TEAM.registrationEndAt).getTime() + 4 * DAY),
        ),
      },
    });
    fireEvent.click(saveButton());
    const toast = await screen.findByText(
      "Status tepercaya akun Anda dicabut staf, jadi isi kompetisi yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
    );

    expect({
      toast: toast.textContent,
      fallback: screen.queryByText("Perubahan gagal disimpan. Coba lagi."),
      dialog: screen.queryByRole("alertdialog"),
    }).toEqual({
      toast:
        "Status tepercaya akun Anda dicabut staf, jadi isi kompetisi yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
      fallback: null,
      dialog: null,
    });
  });

  it("names a save refused because the competition is frozen", async () => {
    stubFetchSequence([
      loadPublishedTeamAwaitingDateCheck,
      () => failedJson({ error: { code: "competition_frozen" } }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Pendaftaran berakhir/), {
      target: {
        value: toLocalInput(
          new Date(new Date(PUBLISHED_TEAM.registrationEndAt).getTime() + 4 * DAY),
        ),
      },
    });
    fireEvent.click(saveButton());
    await screen.findByText(ORGANIZER_COMPETITION_FROZEN_MESSAGE);

    expect(screen.queryByText("Perubahan gagal disimpan. Coba lagi.")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

describe("InstitutionCompetitionEditShell publish readiness", () => {
  it("drops a server refusal it could not refresh, and takes it back when a later read succeeds", async () => {
    const calls = stubFetchSequence([
      () => loadOk(BLOCKED),
      () => patchOk,
      () => loadFailed,
      () => patchOk,
      () => loadOk(BLOCKED),
    ]);

    mount();

    // 1. KNOWN-BLOCKED. The server refused; the control says so and prints the server's reason.
    await screen.findByRole("button", { name: "Terbitkan" });
    expect(publishButton().hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(UNVERIFIED_REASON)).toBeTruthy();

    // 2. UNKNOWN. A save succeeds, the refetch behind it fails. The readiness that provoked this
    // must go with it: the client's own checks pass, so Terbitkan is offered and no reason is shown.
    // The error toast is what tells the user the read failed.
    fireEvent.click(saveButton());

    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
    expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull();
    expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(SERVER_LOAD_FAILED_MESSAGE)).toBeNull();

    // 3. KNOWN-BLOCKED AGAIN. A second save whose refetch succeeds restores the refusal, which is
    // what proves the unknown state is not sticky.
    fireEvent.click(saveButton());

    // Waits on the reason, not on `disabled`: Terbitkan is also disabled while the save is in
    // flight, before the refetch that restores the refusal has landed.
    expect(await screen.findByText(UNVERIFIED_REASON)).toBeTruthy();
    expect(publishButton().hasAttribute("disabled")).toBe(true);

    expect(calls).toEqual([
      "GET /api/v1/competitions/comp_1",
      "PATCH /api/v1/competitions/comp_1",
      "GET /api/v1/competitions/comp_1",
      "PATCH /api/v1/competitions/comp_1",
      "GET /api/v1/competitions/comp_1",
    ]);
  });

  it("translates a session-mismatch refusal instead of relaying the server's English", async () => {
    // The exact prose `assertSessionMatchesExpectedUser` puts in the envelope (access-core.ts:56-61).
    const SERVER_ENGLISH =
      "Session changed since this page was rendered — reload the page and try again";
    stubFetchSequence([
      () => loadOk(READY),
      () => failedJson({ error: { code: "session_user_mismatch", message: SERVER_ENGLISH } }),
    ]);

    mount();

    await screen.findByRole("button", { name: "Terbitkan" });
    fireEvent.click(saveButton());

    expect(await screen.findByText(SESSION_MISMATCH_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(SERVER_ENGLISH)).toBeNull();
  });

  it("offers Terbitkan when the server is ready, and refuses it on the client's own checks alone", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    mount();

    await screen.findByRole("button", { name: "Terbitkan" });
    expect(publishButton().hasAttribute("disabled")).toBe(false);
    expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull();
    // The other half of A2's claim: the wording belongs to an ENABLED control, and this is the state
    // that is allowed to say it.
    expect(screen.getByText("Semua perubahan tersimpan dan siap diterbitkan")).toBeTruthy();
  });

  describe("a registration end that is already past", () => {
    const ORDERING_MESSAGE = "Harus setelah pendaftaran mulai.";

    // The three places the message can appear, read separately so that one rendering cannot be
    // mistaken for another.
    const registrationEndField = () => screen.getByLabelText(/Pendaftaran berakhir/);
    const registrationEndFieldError = () =>
      document.getElementById("registration-end-timeline-error");
    const statusLine = () => document.querySelector("#publish-readiness-message > span");

    const draftWithClosedWindow = () =>
      okJson({
        competition: { ...COMPETITION, ...closedRegistrationWindow() },
        publishReadiness: BLOCKED_BY_CHECKLIST,
      });

    const publishedWithClosedWindow = () =>
      okJson({
        competition: { ...COMPETITION, status: "published", ...closedRegistrationWindow() },
        publishReadiness: { canPublish: false, blockers: [] },
      });

    it("flags the field on a draft, with the message as the field's own error", async () => {
      stubFetchSequence([draftWithClosedWindow]);

      mount();

      await screen.findByRole("button", { name: "Terbitkan" });
      await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(true));

      expect(registrationEndField().getAttribute("aria-invalid")).toBe("true");
      expect(registrationEndFieldError()?.textContent).toBe(REGISTRATION_END_PAST_MESSAGE);
    });

    it("says it in the status line on a draft", async () => {
      stubFetchSequence([draftWithClosedWindow]);

      mount();

      await screen.findByRole("button", { name: "Terbitkan" });
      await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(true));

      expect(statusLine()?.textContent).toBe(REGISTRATION_END_PAST_MESSAGE);
      // The client says what the server's generic sentence would have said, so that sentence is
      // dropped rather than shown beside a more specific one.
      expect(screen.queryByText(VALIDATION_REASON)).toBeNull();
      expect(screen.queryAllByText(/siap diterbitkan/)).toHaveLength(0);
    });

    it("blocks publishing a draft but not saving it", async () => {
      stubFetchSequence([draftWithClosedWindow]);

      mount();

      await screen.findByRole("button", { name: "Terbitkan" });
      await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(true));

      expect(saveButton().hasAttribute("disabled")).toBe(false);
    });

    it("shows none of the three on a published competition", async () => {
      stubFetchSequence([publishedWithClosedWindow]);

      mount();

      // A published competition has no Terbitkan control, so wait on its Simpan.
      await screen.findByRole("button", { name: "Simpan" });

      expect(
        screen.queryByText("Hanya kompetisi berstatus draf yang dapat diterbitkan."),
      ).toBeNull();
      expect(registrationEndField().getAttribute("aria-invalid")).toBeNull();
      expect(registrationEndFieldError()).toBeNull();
      expect(statusLine()?.textContent ?? "").not.toContain(REGISTRATION_END_PAST_MESSAGE);
      expect(screen.queryByText(REGISTRATION_END_PAST_MESSAGE)).toBeNull();
    });

    it("shows no publish reason in the save bar of a published competition, whatever the server sent", async () => {
      stubFetchSequence([
        () =>
          okJson({
            competition: { ...COMPETITION, status: "published" },
            publishReadiness: { canPublish: false, blockers: ["competition_invalid_transition"] },
          }),
      ]);

      mount();

      await screen.findByRole("button", { name: "Simpan" });
      fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });

      expect({
        reason: screen.queryByText("Hanya kompetisi berstatus draf yang dapat diterbitkan."),
        unsavedHint: screen.queryByText(/Simpan perubahan sebelum menerbitkan/),
        note: document.getElementById("publish-readiness-message"),
      }).toEqual({ reason: null, unsavedHint: null, note: null });
    });

    // The ordering error blocks saving as well, so it must read the same for every status and must
    // outrank the past-date message wherever both could apply.
    it("lets the ordering error take precedence on a draft", async () => {
      const now = Date.now();
      stubFetchSequence([
        () =>
          okJson({
            competition: {
              ...COMPETITION,
              registrationStartAt: new Date(now - 10 * DAY).toISOString(),
              registrationEndAt: new Date(now - 20 * DAY).toISOString(),
            },
            publishReadiness: BLOCKED_BY_CHECKLIST,
          }),
      ]);

      mount();

      await screen.findByRole("button", { name: "Terbitkan" });
      await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(true));

      expect(registrationEndFieldError()?.textContent).toBe(ORDERING_MESSAGE);
      expect(statusLine()?.textContent).toContain(ORDERING_MESSAGE);
      expect(screen.queryByText(REGISTRATION_END_PAST_MESSAGE)).toBeNull();
      expect(registrationEndField().getAttribute("aria-invalid")).toBe("true");
    });

    it("still flags an ordering error on a published competition", async () => {
      const now = Date.now();
      stubFetchSequence([
        () =>
          okJson({
            competition: {
              ...COMPETITION,
              status: "published",
              registrationStartAt: new Date(now + 10 * DAY).toISOString(),
              registrationEndAt: new Date(now + 5 * DAY).toISOString(),
            },
            publishReadiness: { canPublish: false, blockers: ["competition_invalid_transition"] },
          }),
      ]);

      mount();

      await screen.findByRole("button", { name: "Simpan" });
      await waitFor(() => expect(registrationEndFieldError()).not.toBeNull());

      expect(registrationEndFieldError()?.textContent).toBe(ORDERING_MESSAGE);
      expect(registrationEndField().getAttribute("aria-invalid")).toBe("true");
    });
  });

  it("shows a reason on a disabled Terbitkan that no client check can explain", async () => {
    stubFetchSequence([
      () =>
        okJson({
          competition: COMPETITION,
          publishReadiness: BLOCKED_BY_CHECKLIST,
        }),
    ]);

    mount();

    await screen.findByRole("button", { name: "Terbitkan" });
    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(true));

    // The reason is the LOADED answer, not the readiness the page was rendered with.
    expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull();
    expect(screen.getByText(VALIDATION_REASON)).toBeTruthy();

    // No link: this shell IS the page the link would point at.
    expect(screen.queryByRole("link", { name: "Buka halaman edit" })).toBeNull();

    // And nothing on screen claims the draft is ready while the control says it is not.
    expect(screen.queryAllByText(/siap diterbitkan/)).toHaveLength(0);
    expect(screen.queryAllByText(/Lengkapi untuk menerbitkan/)).toHaveLength(0);
  });

  it("clears the unknown state on a successful read that carries no readiness key", async () => {
    const calls = stubFetchSequence([
      () => loadOk(BLOCKED),
      () => patchOk,
      () => loadFailed,
      () => patchOk,
      () => loadOkWithoutReadiness,
    ]);

    mount();

    // 1. KNOWN-BLOCKED.
    await screen.findByRole("button", { name: "Terbitkan" });
    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(true));

    // 2. UNKNOWN — a failed refetch disables nothing.
    fireEvent.click(saveButton());
    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));

    // 3. KNOWN AGAIN — the read succeeded, so the shell stops treating its answer as unknown. Under
    // the latch this step left the control enabled forever: only a response carrying the optional
    // key could clear the flag, so a key-less success was indistinguishable from a failure.
    fireEvent.click(saveButton());
    // Waits on the reason, not on `disabled`: Terbitkan is also disabled while the save is in
    // flight, before the refetch that restores the refusal has landed.
    expect(await screen.findByText(UNVERIFIED_REASON)).toBeTruthy();
    expect(publishButton().hasAttribute("disabled")).toBe(true);

    expect(calls).toEqual([
      "GET /api/v1/competitions/comp_1",
      "PATCH /api/v1/competitions/comp_1",
      "GET /api/v1/competitions/comp_1",
      "PATCH /api/v1/competitions/comp_1",
      "GET /api/v1/competitions/comp_1",
    ]);
  });
});

describe("InstitutionCompetitionEditShell steps", () => {
  const STEP_TITLES = {
    1: "Informasi dasar",
    2: "Peserta",
    3: "Jadwal",
    4: "Hadiah dan biaya",
    5: "Tinjau dan terbitkan",
  } as const;
  const SECTION_HEADINGS_BY_STEP = {
    1: ["Informasi utama"],
    2: ["Mode dan ukuran tim", "Minimum peserta"],
    3: ["Jadwal kompetisi"],
    4: ["Kebijakan pembatalan peserta"],
  } as const;
  const ALL_SECTION_HEADINGS = [
    "Informasi utama",
    "Mode dan ukuran tim",
    "Jadwal kompetisi",
    "Minimum peserta",
    "Kebijakan pembatalan peserta",
  ];
  const STEP_FIELD_LABELS = {
    1: ["Judul", "Deskripsi", "Slug"],
    2: ["Mode", "Lokasi", "Min. anggota tim", "Maks. anggota tim", "Minimum pendaftaran"],
    3: [
      "Pendaftaran mulai",
      "Pendaftaran berakhir",
      "Acara mulai",
      "Acara berakhir",
      "Pengumuman hasil",
    ],
    4: ["Batas pembatalan (hari sebelum acara mulai)"],
  } as const;
  const STEP_CHILD_TEXT = {
    1: "Sub-editor langkah 1",
    2: "Sub-editor langkah 2",
    3: "Sub-editor langkah 3",
    4: "Sub-editor langkah 4",
  } as const;
  const ALL_CHILDREN_TEXT = "Semua sub-editor";
  const EDIT_URL = "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit";
  const LIST_URL = "/institution/institusi-contoh/competitions";

  const shellAt = (step: 1 | 2 | 3 | 4 | 5 | null) => (
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionEditShell
          institutionSlug="institusi-contoh"
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={{ canPublish: true, blockers: [] }}
          step={step}
          stepChildren={{
            1: <p>{STEP_CHILD_TEXT[1]}</p>,
            2: <p>{STEP_CHILD_TEXT[2]}</p>,
            3: <p>{STEP_CHILD_TEXT[3]}</p>,
            4: <p>{STEP_CHILD_TEXT[4]}</p>,
          }}
        >
          <p>{ALL_CHILDREN_TEXT}</p>
        </InstitutionCompetitionEditShell>
      </PageTransitionProvider>
    </UIPrimitivesProvider>
  );

  const indicatorLine = () => document.querySelector(".step-indicator-text")?.textContent;
  const sectionHeadings = () =>
    screen.queryAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
  const withoutMarker = (labelText: string | null) =>
    labelText?.replace(/ \* \(wajib\)$| \(opsional\)$/, "") ?? null;
  const fieldLabels = () =>
    [...document.querySelectorAll(".competition-edit-form .form-label")].map((label) =>
      withoutMarker(label.textContent),
    );
  const readinessNote = () => document.getElementById("publish-readiness-message");
  const clickPreviousStepArrow = () => {
    const [stepRowArrow] = screen.getAllByRole("button", { name: "Kembali ke langkah sebelumnya" });
    fireEvent.click(stepRowArrow!);
  };
  const sectionNav = () => screen.getByRole("navigation", { name: "Bagian kompetisi" });
  const summaryTerms = () =>
    [...document.querySelectorAll(".management-detail-grid dt")].map((term) => term.textContent);
  const summaryValue = (term: string) => {
    const terms = [...document.querySelectorAll(".management-detail-grid dt")].filter(
      (element) => element.textContent === term,
    );
    expect(terms, term).toHaveLength(1);
    return terms[0]?.nextElementSibling?.textContent;
  };
  const patchBodies = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === "PATCH")
      .map(([, init]) => JSON.parse(init!.body as string) as Record<string, unknown>);
  const minuteDate = (iso: string) => {
    const date = new Date(iso);
    date.setSeconds(0, 0);
    return date.toISOString();
  };
  const toLocalInput = (date: Date) => {
    const local = new Date(date);
    local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
    return local.toISOString().slice(0, 16);
  };
  const failingRequest = (): Response => {
    throw new TypeError("Failed to fetch");
  };
  const transitionMessage = (message: string) =>
    document.querySelector(".page-transition-message")?.textContent === message;

  // Records any rejection nothing handled, so a test can assert that a failed request stays inside
  // the shell instead of escaping from a click handler.
  const watchUnhandledRejections = () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    return {
      unhandled,
      stop: () => process.off("unhandledRejection", unhandled),
    };
  };

  it.each([1, 2, 3, 4] as const)("renders only the blocks of step %i", async (step) => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(step));

    await screen.findByRole("button", { name: "Lanjut" });
    expect(indicatorLine()).toBe(`Langkah ${step} dari 5: ${STEP_TITLES[step]}`);
    const expectedHeadings: readonly string[] = SECTION_HEADINGS_BY_STEP[step];
    for (const heading of ALL_SECTION_HEADINGS) {
      expect(sectionHeadings().includes(heading), heading).toBe(expectedHeadings.includes(heading));
    }
    expect(fieldLabels()).toEqual(STEP_FIELD_LABELS[step]);
    for (const childStep of [1, 2, 3, 4] as const) {
      const shown = screen.queryByText(STEP_CHILD_TEXT[childStep]) !== null;
      expect(shown, `child of step ${childStep}`).toBe(childStep === step);
    }
    expect(screen.queryByText(ALL_CHILDREN_TEXT)).toBeNull();
  });

  it.each([1, 2, 3, 4] as const)("shows the step bar on step %i", async (step) => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(step));

    const next = await screen.findByRole("button", { name: "Lanjut" });
    expect(next.getAttribute("data-variant")).toBe("primary");
    expect(screen.queryByRole("button", { name: "Simpan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
    // The bar says nothing about publishing or errors: the door or the back arrow, and "Lanjut".
    expect(readinessNote()).toBeNull();
    expect(screen.queryByText(/siap diterbitkan/)).toBeNull();
    const barControls = [
      ...document.querySelectorAll(
        ".form-action-bar-panel .ui-icon-button, .form-action-bar-panel .ui-button",
      ),
    ].map((control) => control.getAttribute("aria-label") ?? control.textContent);
    if (step === 1) {
      // Step 1 has no door and no arrow in the step row: the bar holds the back arrow.
      expect(barControls).toEqual(["Kembali ke Kompetisi", "Lanjut"]);
      expect(screen.queryByRole("button", { name: "Kembali ke langkah sebelumnya" })).toBeNull();
      return;
    }
    const door = screen.getByRole("button", { name: "Simpan dan keluar" });
    expect(barControls).toEqual(["Simpan dan keluar", "Lanjut"]);
    expect(door.getAttribute("data-variant")).toBe("outline");
    expect(door.textContent).toBe("");
    // The step row holds the one back arrow of steps 2 to 4.
    expect(screen.getAllByRole("button", { name: "Kembali ke langkah sebelumnya" })).toHaveLength(
      1,
    );
    expect(screen.queryByRole("button", { name: "Kembali ke Kompetisi" })).toBeNull();
  });

  it("keeps the bar to the door and Lanjut when a date is out of order, and focuses the field", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(3));

    const next = await screen.findByRole("button", { name: "Lanjut" });
    const registrationEnd = screen.getByLabelText(/Pendaftaran berakhir/);
    fireEvent.change(registrationEnd, {
      target: {
        value: toLocalInput(new Date(new Date(COMPETITION.registrationStartAt).getTime() - DAY)),
      },
    });
    fireEvent.click(next);

    await waitFor(() => expect(document.activeElement).toBe(registrationEnd));
    expect({
      status: document.querySelector('p.sr-only[role="status"]')?.textContent,
      saves: patchBodies().length,
      barText: document.querySelector(".form-action-bar-panel")?.textContent,
      barControls: document.querySelectorAll(
        ".form-action-bar-panel .ui-button, .form-action-bar-panel .ui-icon-button",
      ).length,
    }).toEqual({ status: "Periksa 1 isian", saves: 0, barText: "Lanjut", barControls: 2 });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows step 5 with its summary and its own bar", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(5));

    const publish = await screen.findByRole("button", { name: "Terbitkan" });
    expect(indicatorLine()).toBe("Langkah 5 dari 5: Tinjau dan terbitkan");
    expect(sectionHeadings()).toEqual([
      STEP_TITLES[1],
      STEP_TITLES[2],
      STEP_TITLES[3],
      STEP_TITLES[4],
    ]);
    expect(fieldLabels()).toEqual([]);
    for (const text of [...Object.values(STEP_CHILD_TEXT), ALL_CHILDREN_TEXT]) {
      expect(screen.queryByText(text), text).toBeNull();
    }
    expect(publish.getAttribute("data-variant")).toBe("primary");
    expect(publish.hasAttribute("disabled")).toBe(false);
    const exit = screen.getByRole("link", { name: "Keluar dari editor" });
    expect(exit.getAttribute("href")).toBe(LIST_URL);
    expect(exit.getAttribute("data-variant")).toBe("outline");
    expect(screen.getAllByRole("button", { name: "Kembali ke langkah sebelumnya" })).toHaveLength(
      1,
    );
    expect(screen.queryByRole("button", { name: "Lanjut" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Simpan dan keluar" })).toBeNull();
    expect(readinessNote()).toBeNull();
    expect(screen.queryByText("Draf belum bisa diterbitkan.")).toBeNull();
  });

  it("shows the Pedoman kompetisi panel on step 5 of a draft", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(5));

    const heading = await screen.findByRole("heading", { level: 3, name: "Pedoman kompetisi" });
    const panel = heading.closest("section") as HTMLElement;
    const items = within(panel)
      .getAllByRole("listitem")
      .map((item) => item.textContent);
    expect(items).toEqual(COMPETITION_GUIDELINES.map((guideline) => guideline.text));
    expect(
      within(panel).getByRole("link", { name: "Baca panduan lengkap" }).getAttribute("href"),
    ).toBe("/panduan#pedoman");
  });

  it("shows the Pedoman kompetisi panel on step 5 of a draft that cannot be published yet", async () => {
    const competition = { ...COMPETITION, category: null, mode: null };
    stubFetchSequence([() => okJson({ competition, publishReadiness: BLOCKED_BY_CHECKLIST })]);

    render(shellAt(5));

    expect(await screen.findByText("Draf belum bisa diterbitkan.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Pedoman kompetisi" })).toBeTruthy();
  });

  describe("the step 5 notice and review bar", () => {
    const notice = () =>
      screen.queryByText("Draf belum bisa diterbitkan.")?.closest(".feedback") ?? null;
    const reasonLines = () =>
      [...(notice()?.querySelectorAll("li") ?? [])].map((item) => item.textContent?.trim());
    const barNote = () => document.querySelector(".form-action-bar-panel .bar-note")?.textContent;

    it("counts the missing fields in the bar when they are all that blocks publishing", async () => {
      const competition = {
        ...COMPETITION,
        title: "Lomba Contoh 2026",
        mode: null,
      };
      stubFetchSequence([
        () => okJson({ competition, topics: [], publishReadiness: BLOCKED_BY_CHECKLIST }),
      ]);

      render(shellAt(5));

      await screen.findByText("Draf belum bisa diterbitkan.");
      expect(barNote()).toBe("2 isian belum lengkap");
      expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
      expect(reasonLines()).toEqual(["Lengkapi bidang wajib sebelum menerbitkan: Topik, Mode."]);
    });

    it("lists each reason on its own line and says only that it cannot be published when more than fields block it", async () => {
      const competition = { ...COMPETITION };
      stubFetchSequence([
        () =>
          okJson({
            competition,
            topics: [],
            publishReadiness: {
              canPublish: false,
              blockers: [
                "competition_publish_validation_failed",
                "competition_institution_not_verified",
              ],
            },
          }),
      ]);

      render(shellAt(5));

      await screen.findByText("Draf belum bisa diterbitkan.");
      expect(barNote()).toBe("Belum bisa diterbitkan");
      expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
      expect(reasonLines()).toEqual([
        `${UNVERIFIED_REASON} Ajukan verifikasi`,
        "Lengkapi bidang wajib sebelum menerbitkan: Topik.",
      ]);
      expect(screen.getByRole("link", { name: "Ajukan verifikasi" }).getAttribute("href")).toBe(
        "/institution/institusi-contoh/verification",
      );
      expect(screen.getByRole("link", { name: "Keluar dari editor" })).toBeTruthy();
    });

    it("leaves out the notice and offers Terbitkan when nothing blocks publishing", async () => {
      stubFetchSequence([() => loadOk(READY)]);

      render(shellAt(5));

      await screen.findByRole("button", { name: "Terbitkan" });
      expect({ notice: notice(), note: barNote() }).toEqual({ notice: null, note: undefined });
    });
  });

  it("opens a section of a published competition opened at a step", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(2));

    await screen.findByRole("button", { name: "Simpan" });
    expect(indicatorLine()).toBeUndefined();
    const links = within(sectionNav()).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      STEP_TITLES[1],
      STEP_TITLES[2],
      STEP_TITLES[3],
      STEP_TITLES[4],
    ]);
    links.forEach((link, index) => {
      const isCurrent = index === 1;
      expect(link.getAttribute("href")).toBe(`${EDIT_URL}?langkah=${index + 1}`);
      expect(link.getAttribute("aria-current")).toBe(isCurrent ? "page" : null);
      expect(link.className).toBe("section-tab");
    });
    const expectedHeadings: readonly string[] = SECTION_HEADINGS_BY_STEP[2];
    for (const heading of ALL_SECTION_HEADINGS) {
      expect(sectionHeadings().includes(heading), heading).toBe(expectedHeadings.includes(heading));
    }
    expect(fieldLabels()).toEqual(STEP_FIELD_LABELS[2]);
    for (const childStep of [1, 2, 3, 4] as const) {
      const shown = screen.queryByText(STEP_CHILD_TEXT[childStep]) !== null;
      expect(shown, `child of step ${childStep}`).toBe(childStep === 2);
    }
    expect(screen.queryByText(ALL_CHILDREN_TEXT)).toBeNull();
    expect(screen.getByRole("button", { name: "Kembali ke Lomba Contoh 2026" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lanjut" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Simpan dan keluar" })).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("covers Lanjut with the transition screen until the next step arrives", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);

    const view = render(shellAt(1));

    fireEvent.click(await screen.findByRole("button", { name: "Lanjut" }));
    expect(transitionMessage("Menyimpan kompetisi…")).toBe(true);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=2`));
    expect(transitionMessage("Menyimpan kompetisi…")).toBe(true);

    view.rerender(shellAt(2));

    await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
  });

  it.each(["Lanjut", "Simpan dan keluar"])(
    "keeps the user on the step when the request behind %s throws",
    async (action) => {
      const watcher = watchUnhandledRejections();
      try {
        stubFetchSequence([() => loadOk(READY), failingRequest]);

        render(shellAt(2));

        fireEvent.click(await screen.findByRole("button", { name: action }));

        expect(await screen.findByText(NETWORK_ERROR_MESSAGE)).toBeTruthy();
        await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
        for (const name of ["Lanjut", "Simpan dan keluar"]) {
          const button = screen.getByRole("button", { name });
          expect(button.hasAttribute("disabled"), name).toBe(false);
          expect(button.hasAttribute("aria-busy"), name).toBe(false);
        }
        expect(mockPush).not.toHaveBeenCalled();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(watcher.unhandled).not.toHaveBeenCalled();
      } finally {
        watcher.stop();
      }
    },
  );

  it("opens a draft without a step at the step it should resume at", async () => {
    // A team draft with no team size resumes at step 2.
    const competition = { ...COMPETITION, mode: "team", minTeamSize: null, maxTeamSize: null };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(null));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${EDIT_URL}?langkah=2`));
    expect(screen.getByLabelText("Memuat formulir kompetisi")).toBeTruthy();
    expect(document.querySelector("form")).toBeNull();
    for (const text of [...Object.values(STEP_CHILD_TEXT), ALL_CHILDREN_TEXT]) {
      expect(screen.queryByText(text), text).toBeNull();
    }
  });

  it("sends a published competition opened without a step to section 1", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(null));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${EDIT_URL}?langkah=1`));
    expect(screen.getByLabelText("Memuat formulir kompetisi")).toBeTruthy();
    expect(document.querySelector("form")).toBeNull();
    for (const text of [...Object.values(STEP_CHILD_TEXT), ALL_CHILDREN_TEXT]) {
      expect(screen.queryByText(text), text).toBeNull();
    }
  });

  it("sends a published competition opened at step 5 to section 1", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${EDIT_URL}?langkah=1`));
    expect(screen.getByLabelText("Memuat formulir kompetisi")).toBeTruthy();
    expect(document.querySelector("form")).toBeNull();
    expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
  });

  it("drops an unsaved value of another step when the step changes", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);

    const view = render(shellAt(3));

    await screen.findByRole("button", { name: "Lanjut" });
    const later = new Date(COMPETITION.resultAnnouncementAt);
    later.setDate(later.getDate() + 3);
    fireEvent.change(screen.getByLabelText(/Pengumuman hasil/), {
      target: { value: toLocalInput(later) },
    });

    view.rerender(shellAt(2));
    fireEvent.click(await screen.findByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(patchBodies()).toHaveLength(1));
    expect(patchBodies()[0]?.resultAnnouncementAt).toBe(
      minuteDate(COMPETITION.resultAnnouncementAt),
    );
  });

  it("keeps a value saved on one step when the reload after it is refused", async () => {
    stubFetchSequence([
      () => loadOk(READY),
      () => patchOk,
      () => loadFailed,
      () => patchOk,
      () => loadOk(READY),
    ]);

    const view = render(shellAt(2));

    await screen.findByRole("button", { name: "Lanjut" });
    fireEvent.change(screen.getByLabelText(/Minimum pendaftaran/), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=3`));
    expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();

    view.rerender(shellAt(3));
    fireEvent.click(await screen.findByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(patchBodies()).toHaveLength(2));
    expect(patchBodies()[0]?.minimumParticipantEntries).toBe(5);
    expect(patchBodies()[1]?.minimumParticipantEntries).toBe(5);
  });

  it("does not open step 5 with the unsaved changes of step 4", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    const view = render(shellAt(4));

    await screen.findByRole("button", { name: "Lanjut" });
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Izinkan peserta membatalkan pendaftaran sendiri" }),
    );

    view.rerender(shellAt(5));

    // Step 5 offers Terbitkan, so the unsaved change of step 4 blocks nothing there.
    await screen.findByRole("button", { name: "Terbitkan" });
    expect(screen.queryByText("Draf belum bisa diterbitkan.")).toBeNull();
    expect(screen.queryByText(/Simpan perubahan sebelum menerbitkan/)).toBeNull();
  });

  it("opens the next step at the slug step 1 just saved", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Lanjut" });
    fireEvent.change(screen.getByLabelText(/^Slug/), { target: { value: "lomba-baru" } });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        "/institution/institusi-contoh/competitions/lomba-baru/edit?langkah=2",
      ),
    );
    expect(patchBodies()[0]?.slug).toBe("lomba-baru");
  });

  it("sums up each step of a draft on step 5 with a link to edit it", async () => {
    const competition = {
      ...COMPETITION,
      description: "a".repeat(250),
      mode: "team",
      minTeamSize: 2,
      maxTeamSize: 4,
      minimumParticipantEntries: 1500,
      registrationStartAt: new Date(2026, 11, 1, 9, 0).toISOString(),
      resultAnnouncementAt: null,
      allowCancellation: true,
      cancellationCutoffDays: 3,
    };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("link", { name: "Keluar dari editor" });
    const editLabels = [
      "Edit informasi dasar",
      "Edit peserta",
      "Edit jadwal",
      "Edit hadiah dan biaya",
    ];
    editLabels.forEach((label, index) => {
      const link = screen.getByRole("link", { name: label });
      expect(link.getAttribute("href")).toBe(`${EDIT_URL}?langkah=${index + 1}`);
      expect(link.getAttribute("data-variant")).toBe("outline");
      expect(link.getAttribute("data-size")).toBe("md");
    });
    expect(summaryValue("Judul")).toBe(COMPETITION.title);
    expect(summaryValue("Topik")).toBe("Hackathon");
    expect(summaryValue("Deskripsi")).toBe("a".repeat(250));
    expect(summaryValue("Slug")).toBe(COMPETITION.slug);
    expect(summaryValue("Mode")).toBe("Tim");
    expect(summaryValue("Min. anggota tim")).toBe("2");
    expect(summaryValue("Maks. anggota tim")).toBe("4");
    expect(summaryValue("Minimum pendaftaran")).toBe("1.500");
    expect(summaryValue("Pendaftaran mulai")).toBe("2026-12-01 09:00");
    expect(summaryValue("Pengumuman hasil")).toBe("—");
    expect(summaryValue("Pembatalan oleh peserta")).toBe("Diizinkan");
    expect(summaryValue("Batas pembatalan")).toBe("3 hari sebelum acara mulai");
    expect(summaryTerms()).toEqual([
      "Judul",
      "Topik",
      "Deskripsi",
      "Slug",
      "Mode",
      "Lokasi",
      "Min. anggota tim",
      "Maks. anggota tim",
      "Minimum pendaftaran",
      "Pendaftaran mulai",
      "Pendaftaran berakhir",
      "Acara mulai",
      "Acara berakhir",
      "Pengumuman hasil",
      "Pembatalan oleh peserta",
      "Batas pembatalan",
    ]);
  });

  it("shows the whole description on a row of its own", async () => {
    const competition = { ...COMPETITION, description: "Baris satu\nBaris dua" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("button", { name: "Terbitkan" });
    expect(summaryValue("Deskripsi")).toBe("Baris satu\nBaris dua");
    expect(
      screen
        .getByText("Deskripsi", { selector: "dt" })
        .parentElement?.classList.contains("management-detail-wide"),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Lihat selengkapnya" })).toBeNull();
  });

  it("offers Lihat selengkapnya when the description runs past three lines, and folds it back", async () => {
    const competition = {
      ...COMPETITION,
      description: "Baris satu\nBaris dua\nBaris tiga\nBaris empat",
    };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);
    const scrollHeight = vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(120);
    const clientHeight = vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(60);

    try {
      render(shellAt(5));

      const more = await screen.findByRole("button", { name: "Lihat selengkapnya" });
      expect(more.getAttribute("aria-expanded")).toBe("false");
      const text = document.getElementById(more.getAttribute("aria-controls") ?? "");
      expect(text?.textContent).toBe("Baris satu\nBaris dua\nBaris tiga\nBaris empat");
      expect(text?.getAttribute("data-expanded")).toBe("false");
      fireEvent.click(more);
      const less = screen.getByRole("button", { name: "Tampilkan lebih sedikit" });
      expect(less.getAttribute("aria-expanded")).toBe("true");
      expect(text?.getAttribute("data-expanded")).toBe("true");
      fireEvent.click(less);
      expect(
        screen.getByRole("button", { name: "Lihat selengkapnya" }).getAttribute("aria-expanded"),
      ).toBe("false");
    } finally {
      scrollHeight.mockRestore();
      clientHeight.mockRestore();
    }
  });

  it("shows a dash and no button for an empty description", async () => {
    const competition = { ...COMPETITION, description: "" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("link", { name: "Keluar dari editor" });
    expect(summaryValue("Deskripsi")).toBe("—");
    expect(screen.queryByRole("button", { name: "Lihat selengkapnya" })).toBeNull();
  });

  it.each([
    ["individual", false],
    ["team", true],
    ["both", true],
  ])("shows the team size rows on step 5 for mode %s: %s", async (mode, showsTeamRows) => {
    const competition = { ...COMPETITION, mode, minTeamSize: 1, maxTeamSize: 3 };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("button", { name: "Terbitkan" });
    expect(summaryTerms().includes("Min. anggota tim")).toBe(showsTeamRows);
    expect(summaryTerms().includes("Maks. anggota tim")).toBe(showsTeamRows);
  });

  it("shows no cutoff on step 5 when participants may not cancel", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(5));

    await screen.findByRole("button", { name: "Terbitkan" });
    expect(summaryValue("Pembatalan oleh peserta")).toBe("Tidak diizinkan");
    expect(summaryTerms().includes("Batas pembatalan")).toBe(false);
  });

  it("asks before another section opens with unsaved changes", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => okJson({ competition, publishReadiness: READY }),
    ]);

    const view = render(shellAt(1));

    await screen.findByRole("button", { name: "Simpan" });
    fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
    const notPrevented = fireEvent.click(
      within(sectionNav()).getByRole("link", { name: "Jadwal" }),
    );

    expect(notPrevented).toBe(false);
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Keluar tanpa menyimpan?")).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Buang perubahan" }));

    expect(transitionMessage("Membuka bagian kompetisi…")).toBe(true);
    expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=3`);

    view.rerender(shellAt(3));

    await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
    fireEvent.click(saveButton());
    expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
    expect(patchBodies()).toEqual([]);
  });

  it("saves a published section on Enter and stays on it", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => okJson({ competition }),
      () => okJson({ competition, publishReadiness: READY }),
    ]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Simpan" });
    fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
    fireEvent.submit(document.querySelector(".competition-edit-form")!);

    expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
    expect(patchBodies()).toEqual([{ title: "Lomba Contoh Baru" }]);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("opens another section as a plain link without unsaved changes", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Simpan" });
    const notPrevented = fireEvent.click(
      within(sectionNav()).getByRole("link", { name: "Jadwal" }),
    );

    expect(notPrevented).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.querySelector(".page-transition")).toBeNull();
  });

  it("asks nothing when the current section is pressed with unsaved changes", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Simpan" });
    fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
    const current = within(sectionNav()).getByRole("link", { name: STEP_TITLES[1] });
    const notPrevented = fireEvent.click(current);

    expect(notPrevented).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("opens the status actions from the back control of every published section", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    const view = render(shellAt(1));

    await screen.findByRole("button", { name: "Simpan" });
    for (const section of [1, 2, 3, 4] as const) {
      view.rerender(shellAt(section));
      fireEvent.click(screen.getByRole("button", { name: "Kembali ke Lomba Contoh 2026" }));
      expect(mockPush).toHaveBeenLastCalledWith(
        "/institution/institusi-contoh/competitions/lomba-contoh-2026",
      );
    }
    expect(mockPush).toHaveBeenCalledTimes(4);
  });

  it("has no participant confirmation field in published section 3", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(3));

    await screen.findByRole("button", { name: "Simpan" });

    expect(screen.queryByLabelText(/konfirmasi/i)).toBeNull();
    expect(document.getElementById("minimum-participation-help")).toBeNull();
  });

  it("holds the event start of a draft to the registration close", async () => {
    stubFetchSequence([() => okJson({ competition: COMPETITION, publishReadiness: READY })]);

    render(shellAt(3));

    await screen.findByRole("button", { name: "Lanjut" });
    const eventStart = screen.getByLabelText(/^Acara mulai/) as HTMLInputElement;
    const registrationEnd = screen.getByLabelText(/Pendaftaran berakhir/) as HTMLInputElement;

    expect({ eventStartMin: eventStart.min, registrationEndMax: registrationEnd.max }).toEqual({
      eventStartMin: registrationEnd.value,
      registrationEndMax: eventStart.value,
    });
  });

  it("runs Lanjut when a step form is submitted", async () => {
    const competition = { ...COMPETITION, allowCancellation: true, cancellationCutoffDays: 3 };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => okJson({ competition }),
      () => okJson({ competition, publishReadiness: READY }),
    ]);

    render(shellAt(4));

    await screen.findByRole("button", { name: "Lanjut" });
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=5`));
    expect(patchBodies()).toHaveLength(1);
  });

  it("publishes from step 5 and opens the management page", async () => {
    const calls = stubFetchSequence([() => loadOk(READY), () => okJson({})]);

    render(shellAt(5));

    fireEvent.click(await screen.findByRole("button", { name: "Terbitkan" }));

    expect(await screen.findByText("Kompetisi diterbitkan.")).toBeTruthy();
    await waitFor(() =>
      expect(mockPush).toHaveBeenCalledWith(
        "/institution/institusi-contoh/competitions/lomba-contoh-2026",
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([
      "GET /api/v1/competitions/comp_1",
      "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/publish",
    ]);
  });

  describe("with the real parts", () => {
    const COMPETITION_URL = "/api/v1/competitions/comp_1";
    const PUBLISHED = { ...COMPETITION, status: "published" };
    const ARCHIVED = { ...COMPETITION, status: "archived" };
    const FIRST_TOPIC = "Hackathon";
    const FEE_RULE = {
      basisPoints: 250,
      flatAmount: 0,
      currency: "IDR",
      minimumFeeAmount: null,
      maximumFeeAmount: null,
    };
    const PAID_FEE = {
      pricing: { feeAmount: 150_000, feeCurrency: "IDR", paymentWindowDays: 3 },
      feeRule: FEE_RULE,
    };
    const PRIZE_TITLE_REASON =
      "Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki judul.";
    const PRIZE_SERVER_REASON = "Periksa data hadiah lalu coba lagi.";
    const ROUND_TITLE_REASON =
      "Periksa data tahapan lalu coba lagi. Setiap tahapan wajib memiliki judul.";
    const OWNER_ONLY_FEE_MESSAGE = "Hanya pemilik institusi yang dapat mengatur biaya pendaftaran.";
    const REMOVED_PART_SUCCESS_MESSAGES = [
      "Topik berhasil disimpan.",
      "Informasi kelayakan berhasil disimpan.",
      "Tahapan berhasil disimpan.",
      "Hadiah berhasil disimpan.",
      "Pendaftaran berbayar diaktifkan.",
      "Pendaftaran dikembalikan ke gratis.",
    ];

    type RouteResponses = Record<string, Array<() => Response | Promise<Response>>>;
    type RecordedCall = { key: string; expectedUserId: string | null; body: unknown };

    const stubFetchRoutes = (routes: RouteResponses) => {
      const queues = new Map(Object.entries(routes).map(([key, answers]) => [key, [...answers]]));
      const calls: RecordedCall[] = [];

      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const key = `${init?.method ?? "GET"} ${String(input)}`;
          const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
          const expectedUserId = new Headers(init?.headers).get("X-Expected-User-Id");
          calls.push({ key, expectedUserId, body });
          const queue = queues.get(key) ?? [];
          const answer = queue.length > 1 ? queue.shift() : queue[0];
          if (!answer) throw new Error(`unexpected request: ${key}`);
          return answer();
        }),
      );

      return calls;
    };

    const partRoutes = (competition: unknown = COMPETITION): RouteResponses => ({
      [`GET ${COMPETITION_URL}`]: [() => okJson({ competition, publishReadiness: READY })],
      [`PATCH ${COMPETITION_URL}`]: [() => okJson({ competition })],
      [`GET ${COMPETITION_URL}/topics`]: [() => okJson({ topics: [] })],
      [`GET ${COMPETITION_URL}/eligibility`]: [() => okJson({ eligibilityNote: null })],
      [`GET ${COMPETITION_URL}/rounds`]: [() => okJson({ rounds: [] })],
      [`GET ${COMPETITION_URL}/prizes`]: [
        () =>
          okJson({ prizes: [], locked: (competition as { status: string }).status !== "draft" }),
      ],
      [`GET ${COMPETITION_URL}/fee`]: [() => okJson(PAID_FEE)],
      [`PUT ${COMPETITION_URL}/topics`]: [() => okJson({})],
      [`PUT ${COMPETITION_URL}/eligibility`]: [() => okJson({})],
      [`PUT ${COMPETITION_URL}/rounds`]: [() => okJson({})],
      [`PUT ${COMPETITION_URL}/prizes`]: [() => okJson({})],
      [`PUT ${COMPETITION_URL}/fee`]: [() => okJson({})],
    });

    const refusedWith = (code: string): Response =>
      new Response(JSON.stringify({ error: { code } }), { status: 400 });

    const writeKeys = (calls: RecordedCall[]) =>
      calls.filter(({ key }) => !key.startsWith("GET ")).map(({ key }) => key);

    const realParts = (viewerIsOwner: boolean) => ({
      1: <CompetitionTopicsEditor competitionId="comp_1" expectedUserId="org_1" />,
      2: <CompetitionEligibilityEditor competitionId="comp_1" expectedUserId="org_1" />,
      3: <CompetitionRoundsEditor competitionId="comp_1" expectedUserId="org_1" />,
      4: (
        <>
          <CompetitionPrizesEditor competitionId="comp_1" expectedUserId="org_1" />
          <CompetitionFeeSection
            competitionId="comp_1"
            expectedUserId="org_1"
            viewerIsOwner={viewerIsOwner}
          />
        </>
      ),
    });

    const shellWithPartsAt = (step: 1 | 2 | 3 | 4 | 5, viewerIsOwner = true) => (
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionEditShell
            institutionSlug="institusi-contoh"
            competitionId="comp_1"
            expectedUserId="org_1"
            initialPublishReadiness={{ canPublish: true, blockers: [] }}
            step={step}
            stepChildren={realParts(viewerIsOwner)}
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    );

    const inputValue = (label: string) =>
      (screen.getByLabelText((content) => withoutMarker(content) === label) as HTMLInputElement)
        .value;

    const addPrizeTitled = async (title: string) => {
      fireEvent.click(await screen.findByRole("button", { name: "Tambah hadiah" }));
      fireEvent.change(screen.getByLabelText(/^Nama hadiah(?: \* \(wajib\)| \(opsional\))?$/), {
        target: { value: title },
      });
      fireEvent.change(
        screen.getByLabelText(/^Nominal tunai \(Rp\)(?: \* \(wajib\)| \(opsional\))?$/),
        {
          target: { value: "100000" },
        },
      );
    };

    const changeFeeWindowWithAcknowledgement = async () => {
      fireEvent.change(
        await screen.findByLabelText(
          /^Batas waktu pembayaran \(hari\)(?: \* \(wajib\)| \(opsional\))?$/,
        ),
        {
          target: { value: "5" },
        },
      );
      fireEvent.click(screen.getByRole("checkbox", { name: /menyetujui/ }));
    };

    const expectStepBarIdle = () => {
      for (const name of ["Lanjut", "Simpan dan keluar"]) {
        const button = screen.getByRole("button", { name });
        expect(button.hasAttribute("disabled"), name).toBe(false);
        expect(button.hasAttribute("aria-busy"), name).toBe(false);
      }
    };

    const unloadIsPrevented = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    it("saves in order and reports once", async () => {
      const calls = stubFetchRoutes(partRoutes());

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Lanjut" });
      await addPrizeTitled("Medali");
      await changeFeeWindowWithAcknowledgement();
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=5`));
      expect(writeKeys(calls)).toEqual([
        `PATCH ${COMPETITION_URL}`,
        `PUT ${COMPETITION_URL}/prizes`,
        `PUT ${COMPETITION_URL}/fee`,
      ]);
      for (const call of calls.filter(({ key }) => !key.startsWith("GET "))) {
        expect(call.expectedUserId, call.key).toBe("org_1");
      }
      expect(calls.find(({ key }) => key === `PUT ${COMPETITION_URL}/prizes`)?.body).toEqual({
        prizes: [
          {
            rankLabel: null,
            title: "Medali",
            cashAmount: 100000,
            isCertificate: false,
            description: null,
          },
        ],
      });
      expect(calls.find(({ key }) => key === `PUT ${COMPETITION_URL}/fee`)?.body).toEqual({
        feeAmount: 150000,
        feeCurrency: "IDR",
        paymentWindowDays: 5,
        feeDisclosureAcknowledged: true,
      });
      expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(1);
      for (const message of REMOVED_PART_SUCCESS_MESSAGES) {
        expect(screen.queryByText(message), message).toBeNull();
      }
    });

    it.each(["Lanjut", "Simpan dan keluar"])(
      "stops at the first failure behind %s and keeps what was typed",
      async (action) => {
        const calls = stubFetchRoutes({
          ...partRoutes(),
          [`PUT ${COMPETITION_URL}/prizes`]: [
            () => refusedWith("competition_prizes_invalid_value"),
          ],
        });

        render(shellWithPartsAt(4));

        await screen.findByRole("button", { name: action });
        await addPrizeTitled("Medali");
        await changeFeeWindowWithAcknowledgement();
        fireEvent.click(screen.getByRole("button", { name: action }));

        expect(
          await screen.findByText(`Hadiah belum tersimpan. ${PRIZE_SERVER_REASON}`),
        ).toBeTruthy();
        await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
        expect(writeKeys(calls)).not.toContain(`PUT ${COMPETITION_URL}/fee`);
        expect(mockPush).not.toHaveBeenCalled();
        expect(screen.queryByText("Perubahan tersimpan.")).toBeNull();
        expect(inputValue("Nama hadiah")).toBe("Medali");
        expect(inputValue("Batas waktu pembayaran (hari)")).toBe("5");
        expectStepBarIdle();
        const patchIndex = calls.findIndex(({ key }) => key === `PATCH ${COMPETITION_URL}`);
        expect(patchIndex).toBeGreaterThanOrEqual(0);
        const readsAfterPatch = calls
          .slice(patchIndex + 1)
          .filter(
            ({ key }) =>
              key === `GET ${COMPETITION_URL}` || key === `GET ${COMPETITION_URL}/prizes`,
          );
        expect(readsAfterPatch).toEqual([]);
      },
    );

    it("stops before every part when the main fields are refused", async () => {
      const calls = stubFetchRoutes({
        ...partRoutes(),
        [`PATCH ${COMPETITION_URL}`]: [() => refusedWith("competition_invalid_value")],
      });

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Lanjut" });
      await addPrizeTitled("Medali");
      await changeFeeWindowWithAcknowledgement();
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      expect(await screen.findByText("Periksa isian formulir lalu coba lagi.")).toBeTruthy();
      expect(writeKeys(calls)).toEqual([`PATCH ${COMPETITION_URL}`]);
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("shows the success message only after the last part has saved", async () => {
      let releasePrizes: (response: Response) => void = () => {};
      const heldPrizes = new Promise<Response>((resolve) => {
        releasePrizes = resolve;
      });
      const calls = stubFetchRoutes({
        ...partRoutes(),
        [`PUT ${COMPETITION_URL}/prizes`]: [() => heldPrizes],
      });

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Lanjut" });
      await addPrizeTitled("Medali");
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(writeKeys(calls)).toContain(`PUT ${COMPETITION_URL}/prizes`));
      expect(screen.queryByText("Perubahan tersimpan.")).toBeNull();

      releasePrizes(okJson({}));

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(1);
    });

    it("sends only the payment window for a staff member", async () => {
      const calls = stubFetchRoutes({
        ...partRoutes(),
        [`PATCH ${COMPETITION_URL}/fee`]: [() => okJson({ ok: true })],
      });

      render(shellWithPartsAt(4, false));

      await screen.findByRole("button", { name: "Lanjut" });
      const windowInput = await screen.findByLabelText(
        /^Batas waktu pembayaran \(hari\)(?: \* \(wajib\)| \(opsional\))?$/,
      );
      const amount = document.querySelector("p.data-text");
      expect(amount?.textContent).toBe(formatRupiah(150_000, "IDR"));
      expect(amount?.previousElementSibling?.textContent).toBe("Biaya per pendaftaran");
      expect(screen.queryByRole("checkbox", { name: "Pendaftaran berbayar" })).toBeNull();
      expect(
        screen.queryByLabelText(/^Biaya per pendaftaran(?: \* \(wajib\)| \(opsional\))?$/),
      ).toBeNull();
      expect(screen.queryByRole("checkbox", { name: /menyetujui/ })).toBeNull();
      fireEvent.change(windowInput, { target: { value: "5" } });
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=5`));
      const feePatches = calls.filter(({ key }) => key === `PATCH ${COMPETITION_URL}/fee`);
      expect(feePatches).toHaveLength(1);
      expect(feePatches[0]?.body).toEqual({ paymentWindowDays: 5 });
      expect(feePatches[0]?.expectedUserId).toBe("org_1");
      expect(writeKeys(calls)).not.toContain(`PUT ${COMPETITION_URL}/fee`);
    });

    it("sends no fee request for a staff member while the fee is off", async () => {
      const calls = stubFetchRoutes({
        ...partRoutes(),
        [`GET ${COMPETITION_URL}/fee`]: [
          () =>
            okJson({
              pricing: { feeAmount: null, feeCurrency: null, paymentWindowDays: 3 },
              feeRule: FEE_RULE,
            }),
        ],
      });

      render(shellWithPartsAt(4, false));

      await screen.findByRole("button", { name: "Lanjut" });
      expect(await screen.findByText(OWNER_ONLY_FEE_MESSAGE)).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=5`));
      expect(
        calls.filter(
          ({ key }) => key.endsWith(`${COMPETITION_URL}/fee`) && !key.startsWith("GET "),
        ),
      ).toEqual([]);
    });

    it("asks before leaving a step with an unsaved round", async () => {
      stubFetchRoutes(partRoutes());

      render(shellWithPartsAt(3));

      fireEvent.click(await screen.findByRole("button", { name: "Tambah tahapan" }));
      fireEvent.change(screen.getByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/), {
        target: { value: "Penyisihan" },
      });
      clickPreviousStepArrow();

      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText("Keluar tanpa menyimpan?")).toBeTruthy();
      expect(mockPush).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole("button", { name: "Tetap di sini" }));
      expect(inputValue("Nama tahapan")).toBe("Penyisihan");
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("leaves a step without asking when no part has changed", async () => {
      stubFetchRoutes(partRoutes());

      render(shellWithPartsAt(3));

      await screen.findByRole("button", { name: "Tambah tahapan" });
      clickPreviousStepArrow();

      expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=2`);
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("asks before another section opens with an unsaved tag", async () => {
      stubFetchRoutes(partRoutes(PUBLISHED));

      render(shellWithPartsAt(1));

      fireEvent.click(await screen.findByRole("checkbox", { name: FIRST_TOPIC }));
      const notPrevented = fireEvent.click(
        within(sectionNav()).getByRole("link", { name: "Jadwal" }),
      );

      expect(notPrevented).toBe(false);
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText("Keluar tanpa menyimpan?")).toBeTruthy();
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("warns before the page unloads once a part has unsaved changes", async () => {
      stubFetchRoutes(partRoutes());

      render(shellWithPartsAt(1));

      const tag = await screen.findByRole("checkbox", { name: FIRST_TOPIC });
      expect(unloadIsPrevented()).toBe(false);
      fireEvent.click(tag);

      expect(unloadIsPrevented()).toBe(true);
    });

    it("says nothing about publishing in the bar while a part has unsaved changes", async () => {
      stubFetchRoutes(partRoutes());

      render(shellWithPartsAt(1));

      fireEvent.click(await screen.findByRole("checkbox", { name: FIRST_TOPIC }));

      expect(readinessNote()).toBeNull();
      expect(screen.queryByText(/Simpan perubahan sebelum menerbitkan/)).toBeNull();
    });

    it("saves a published section in which only a part changed", async () => {
      const calls = stubFetchRoutes(partRoutes(PUBLISHED));

      render(shellWithPartsAt(2));

      fireEvent.change(
        await screen.findByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/),
        {
          target: { value: "Terbuka untuk umum." },
        },
      );
      fireEvent.click(saveButton());

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      expect(writeKeys(calls)).toEqual([`PUT ${COMPETITION_URL}/eligibility`]);
      expect(calls.find(({ key }) => key === `PUT ${COMPETITION_URL}/eligibility`)?.body).toEqual({
        eligibilityNote: "Terbuka untuk umum.",
        audience: [],
      });
      expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(1);
      await waitFor(() => expect(unloadIsPrevented()).toBe(false));

      fireEvent.click(saveButton());

      await waitFor(() => expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(2));
      expect(writeKeys(calls)).toEqual([`PUT ${COMPETITION_URL}/eligibility`]);
    });

    it("shows the connection message when a published Simpan request throws", async () => {
      const watcher = watchUnhandledRejections();
      try {
        stubFetchSequence([
          () => okJson({ competition: PUBLISHED, publishReadiness: READY }),
          failingRequest,
        ]);

        render(shellAt(1));

        await screen.findByRole("button", { name: "Simpan" });
        fireEvent.change(screen.getByLabelText(/^Judul/), {
          target: { value: "Lomba Contoh Baru" },
        });
        fireEvent.click(saveButton());

        expect(await screen.findByText(NETWORK_ERROR_MESSAGE)).toBeTruthy();
        await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
        expect(saveButton().hasAttribute("aria-busy")).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(watcher.unhandled).not.toHaveBeenCalled();
      } finally {
        watcher.stop();
      }
    });

    it("shows the connection message when Terbitkan on step 5 throws", async () => {
      const watcher = watchUnhandledRejections();
      try {
        stubFetchSequence([() => loadOk(READY), failingRequest]);

        render(shellAt(5));

        fireEvent.click(await screen.findByRole("button", { name: "Terbitkan" }));

        expect(await screen.findByText(NETWORK_ERROR_MESSAGE)).toBeTruthy();
        await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
        expect(publishButton().hasAttribute("disabled")).toBe(false);
        expect(publishButton().hasAttribute("aria-busy")).toBe(false);
        expect(mockPush).not.toHaveBeenCalled();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(watcher.unhandled).not.toHaveBeenCalled();
      } finally {
        watcher.stop();
      }
    });

    it("shows the connection message when the single-page Terbitkan throws", async () => {
      const watcher = watchUnhandledRejections();
      try {
        stubFetchSequence([() => loadOk(READY), failingRequest]);

        mount();

        await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
        fireEvent.click(publishButton());

        expect(await screen.findByText(NETWORK_ERROR_MESSAGE)).toBeTruthy();
        await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
        expect(publishButton().hasAttribute("aria-busy")).toBe(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(watcher.unhandled).not.toHaveBeenCalled();
      } finally {
        watcher.stop();
      }
    });

    it("names the part whose save request throws and stays on the step", async () => {
      stubFetchRoutes({
        ...partRoutes(),
        [`PUT ${COMPETITION_URL}/prizes`]: [failingRequest],
      });

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Lanjut" });
      await addPrizeTitled("Medali");
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      expect(
        await screen.findByText(
          "Hadiah belum tersimpan. Gagal menyimpan hadiah karena gangguan koneksi.",
        ),
      ).toBeTruthy();
      await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
      expect(mockPush).not.toHaveBeenCalled();
      expect(inputValue("Nama hadiah")).toBe("Medali");
    });

    it.each([
      {
        refusal: "no amount",
        edit: () =>
          fireEvent.change(
            screen.getByLabelText(/^Biaya per pendaftaran(?: \* \(wajib\)| \(opsional\))?$/),
            {
              target: { value: "" },
            },
          ),
        reason: "Isi biaya per pendaftaran.",
      },
      {
        refusal: "no acknowledgement",
        edit: () =>
          fireEvent.change(
            screen.getByLabelText(
              /^Batas waktu pembayaran \(hari\)(?: \* \(wajib\)| \(opsional\))?$/,
            ),
            {
              target: { value: "5" },
            },
          ),
        reason:
          "Setujui rincian biaya layanan Lombakita sebelum mengaktifkan pendaftaran berbayar.",
      },
    ])(
      "refuses a paid fee with $refusal on the client and sends nothing",
      async ({ edit, reason }) => {
        const calls = stubFetchRoutes(partRoutes());

        render(shellWithPartsAt(4));

        await screen.findByRole("button", { name: "Lanjut" });
        await screen.findByLabelText(/^Biaya per pendaftaran(?: \* \(wajib\)| \(opsional\))?$/);
        edit();
        fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

        expect(
          await screen.findByText(`Biaya pendaftaran belum tersimpan. ${reason}`),
        ).toBeTruthy();
        expect(writeKeys(calls)).not.toContain(`PUT ${COMPETITION_URL}/fee`);
        await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
        expect(mockPush).not.toHaveBeenCalled();
      },
    );

    it("keeps a read-only competition's parts read-only", async () => {
      stubFetchRoutes(partRoutes(ARCHIVED));

      render(
        <UIPrimitivesProvider>
          <PageTransitionProvider>
            <InstitutionCompetitionEditShell
              institutionSlug="institusi-contoh"
              competitionId="comp_1"
              expectedUserId="org_1"
              initialPublishReadiness={{ canPublish: true, blockers: [] }}
              step={1}
              stepChildren={realParts(true)}
            >
              <CompetitionTopicsEditor competitionId="comp_1" expectedUserId="org_1" />
            </InstitutionCompetitionEditShell>
          </PageTransitionProvider>
        </UIPrimitivesProvider>,
      );

      await screen.findByRole("checkbox", { name: FIRST_TOPIC });
      const controls = [
        ...document.querySelectorAll(
          ".competition-editor-parts input, .competition-editor-parts button",
        ),
      ];
      expect(controls.length).toBeGreaterThan(0);
      for (const control of controls) {
        expect(control.matches(":disabled"), control.outerHTML).toBe(true);
      }
    });

    it("locks the parts while a published Simpan saves", async () => {
      let releaseNote: (response: Response) => void = () => {};
      const heldNote = new Promise<Response>((resolve) => {
        releaseNote = resolve;
      });
      const calls = stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`PUT ${COMPETITION_URL}/eligibility`]: [() => heldNote],
      });

      render(shellWithPartsAt(2));

      fireEvent.change(
        await screen.findByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/),
        {
          target: { value: "Terbuka untuk umum." },
        },
      );
      fireEvent.click(saveButton());

      await waitFor(() => expect(writeKeys(calls)).toContain(`PUT ${COMPETITION_URL}/eligibility`));
      expect(
        screen
          .getByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/)
          .matches(":disabled"),
      ).toBe(true);

      releaseNote(okJson({}));

      await waitFor(() =>
        expect(
          screen
            .getByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/)
            .matches(":disabled"),
        ).toBe(false),
      );
      expect(inputValue("Catatan kelayakan")).toBe("Terbuka untuk umum.");
    });

    it.each([
      {
        row: "a prize with only a cash amount",
        step: 4 as const,
        addRow: "Tambah hadiah",
        type: () =>
          fireEvent.change(
            screen.getByLabelText(/^Nominal tunai \(Rp\)(?: \* \(wajib\)| \(opsional\))?$/),
            {
              target: { value: "500000" },
            },
          ),
        typedIsKept: () => inputValue("Nominal tunai (Rp)") === "500000",
        clear: () =>
          fireEvent.change(
            screen.getByLabelText(/^Nominal tunai \(Rp\)(?: \* \(wajib\)| \(opsional\))?$/),
            {
              target: { value: "" },
            },
          ),
        refusal: `Hadiah belum tersimpan. ${PRIZE_TITLE_REASON}`,
        partWrite: `PUT ${COMPETITION_URL}/prizes`,
        blankBody: { prizes: [] },
      },
      {
        row: "a prize with only Termasuk sertifikat ticked",
        step: 4 as const,
        addRow: "Tambah hadiah",
        type: () => fireEvent.click(screen.getByRole("checkbox", { name: "Termasuk sertifikat" })),
        typedIsKept: () =>
          (screen.getByRole("checkbox", { name: "Termasuk sertifikat" }) as HTMLInputElement)
            .checked,
        clear: () => fireEvent.click(screen.getByRole("checkbox", { name: "Termasuk sertifikat" })),
        refusal: `Hadiah belum tersimpan. ${PRIZE_TITLE_REASON}`,
        partWrite: `PUT ${COMPETITION_URL}/prizes`,
        blankBody: { prizes: [] },
      },
      {
        row: "a round with only a description",
        step: 3 as const,
        addRow: "Tambah tahapan",
        type: () =>
          fireEvent.change(screen.getByLabelText(/^Deskripsi(?: \* \(wajib\)| \(opsional\))?$/), {
            target: { value: "Babak awal" },
          }),
        typedIsKept: () => inputValue("Deskripsi") === "Babak awal",
        clear: () =>
          fireEvent.change(screen.getByLabelText(/^Deskripsi(?: \* \(wajib\)| \(opsional\))?$/), {
            target: { value: "" },
          }),
        refusal: `Tahapan & linimasa belum tersimpan. ${ROUND_TITLE_REASON}`,
        partWrite: `PUT ${COMPETITION_URL}/rounds`,
        blankBody: { rounds: [] },
      },
    ])(
      "refuses a typed round or prize with no title and sends nothing ($row)",
      async ({ step, addRow, type, typedIsKept, clear, refusal, partWrite, blankBody }) => {
        const calls = stubFetchRoutes(partRoutes());

        render(shellWithPartsAt(step));

        fireEvent.click(await screen.findByRole("button", { name: addRow }));
        type();
        fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

        expect(await screen.findByText(refusal)).toBeTruthy();
        await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
        expect(writeKeys(calls)).not.toContain(partWrite);
        expect(typedIsKept()).toBe(true);
        expect(mockPush).not.toHaveBeenCalled();

        clear();
        fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

        await waitFor(() =>
          expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=${step + 1}`),
        );
        expect(screen.queryAllByText(refusal).length).toBeLessThanOrEqual(1);
        expect(calls.find(({ key }) => key === partWrite)?.body).toEqual(blankBody);
      },
    );

    it("refuses a titled prize with neither cash nor certificate and sends nothing", async () => {
      const calls = stubFetchRoutes(partRoutes());

      render(shellWithPartsAt(4));

      fireEvent.click(await screen.findByRole("button", { name: "Tambah hadiah" }));
      fireEvent.change(screen.getByLabelText(/^Nama hadiah(?: \* \(wajib\)| \(opsional\))?$/), {
        target: { value: "Medali" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      expect(
        await screen.findByText(
          "Hadiah belum tersimpan. Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki nominal tunai atau sertifikat.",
        ),
      ).toBeTruthy();
      await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
      expect(writeKeys(calls)).not.toContain(`PUT ${COMPETITION_URL}/prizes`);
      expect(inputValue("Nama hadiah")).toBe("Medali");
      expect(mockPush).not.toHaveBeenCalled();
    });

    it("starts no second save while a published Simpan saves", async () => {
      let releaseFee: (response: Response) => void = () => {};
      const heldFee = new Promise<Response>((resolve) => {
        releaseFee = resolve;
      });
      const calls = stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`PUT ${COMPETITION_URL}/fee`]: [() => heldFee],
      });

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Simpan" });
      await changeFeeWindowWithAcknowledgement();
      fireEvent.click(saveButton());

      await waitFor(() => expect(writeKeys(calls)).toContain(`PUT ${COMPETITION_URL}/fee`));
      fireEvent.submit(document.querySelector(".competition-edit-form")!);
      fireEvent.click(saveButton());

      releaseFee(okJson({}));

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
      const writes = writeKeys(calls);
      expect(writes.filter((key) => key === `PATCH ${COMPETITION_URL}`).length).toBeLessThan(2);
      expect(writes.filter((key) => key === `PUT ${COMPETITION_URL}/fee`)).toHaveLength(1);
      expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(1);
    });

    it("starts no second save while Lanjut saves", async () => {
      let releasePatch: (response: Response) => void = () => {};
      const heldPatch = new Promise<Response>((resolve) => {
        releasePatch = resolve;
      });
      const calls = stubFetchRoutes({
        ...partRoutes(),
        [`PATCH ${COMPETITION_URL}`]: [() => heldPatch],
      });

      render(shellWithPartsAt(1));

      await screen.findByRole("button", { name: "Lanjut" });
      fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(writeKeys(calls)).toContain(`PATCH ${COMPETITION_URL}`));
      fireEvent.submit(document.querySelector(".competition-edit-form")!);
      expect(document.querySelector(".page-transition")).not.toBeNull();

      releasePatch(okJson({ competition: COMPETITION }));

      await waitFor(() => expect(mockPush).toHaveBeenCalled());
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(writeKeys(calls).filter((key) => key === `PATCH ${COMPETITION_URL}`)).toHaveLength(1);
      expect(mockPush).toHaveBeenCalledTimes(1);
    });

    it("locks the main form while a published Simpan saves", async () => {
      let releasePatch: (response: Response) => void = () => {};
      const heldPatch = new Promise<Response>((resolve) => {
        releasePatch = resolve;
      });
      const renamed = { ...PUBLISHED, title: "Lomba Contoh Baru" };
      const calls = stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`GET ${COMPETITION_URL}`]: [
          () => okJson({ competition: PUBLISHED, publishReadiness: READY }),
          () => okJson({ competition: renamed, publishReadiness: READY }),
        ],
        [`PATCH ${COMPETITION_URL}`]: [() => heldPatch],
      });
      const titleInput = () => screen.getByLabelText(/^Judul/) as HTMLInputElement;

      render(shellWithPartsAt(1));

      await screen.findByRole("button", { name: "Simpan" });
      fireEvent.change(titleInput(), { target: { value: "Lomba Contoh Baru" } });
      fireEvent.click(saveButton());

      await waitFor(() => expect(writeKeys(calls)).toContain(`PATCH ${COMPETITION_URL}`));
      expect(titleInput().matches(":disabled")).toBe(true);

      releasePatch(okJson({ competition: renamed }));

      await waitFor(() => expect(titleInput().matches(":disabled")).toBe(false));
      expect(titleInput().value).toBe("Lomba Contoh Baru");
    });

    it("reloads after a part-only save so the page shows the saved title", async () => {
      const renamed = { ...PUBLISHED, title: "Lomba Contoh Baru" };
      const patchHasGone = () => calls.some(({ key }) => key === `PATCH ${COMPETITION_URL}`);
      const calls = stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`GET ${COMPETITION_URL}`]: [
          () =>
            okJson({
              competition: patchHasGone() ? renamed : PUBLISHED,
              publishReadiness: READY,
            }),
        ],
        [`PUT ${COMPETITION_URL}/topics`]: [
          () => refusedWith("competition_topics_invalid_value"),
          () => okJson({}),
        ],
      });

      render(shellWithPartsAt(1));

      await screen.findByRole("button", { name: "Simpan" });
      fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
      fireEvent.click(await screen.findByRole("checkbox", { name: FIRST_TOPIC }));
      fireEvent.click(saveButton());

      expect(
        await screen.findByText("Topik belum tersimpan. Pilih topik dari daftar yang tersedia."),
      ).toBeTruthy();
      await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
      fireEvent.click(saveButton());

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      expect(
        await screen.findByRole("heading", { level: 1, name: /^Lomba Contoh Baru/ }),
      ).toBeTruthy();
      await waitFor(() => expect(unloadIsPrevented()).toBe(false));
      fireEvent.click(screen.getByRole("button", { name: /^Kembali ke Lomba Contoh/ }));

      expect(mockPush).toHaveBeenCalledWith(
        "/institution/institusi-contoh/competitions/lomba-contoh-2026",
      );
    });

    it("asks before leaving when a part fails after the main fields saved", async () => {
      stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`PUT ${COMPETITION_URL}/topics`]: [() => refusedWith("competition_topics_invalid_value")],
      });

      render(shellWithPartsAt(1));

      await screen.findByRole("button", { name: "Simpan" });
      fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
      fireEvent.click(await screen.findByRole("checkbox", { name: FIRST_TOPIC }));
      fireEvent.click(saveButton());

      expect(
        await screen.findByText("Topik belum tersimpan. Pilih topik dari daftar yang tersedia."),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /^Kembali ke Lomba Contoh/ }));
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Buang perubahan" }));

      expect(mockPush).toHaveBeenCalledWith(
        "/institution/institusi-contoh/competitions/lomba-contoh-2026",
      );
    });

    it("keeps the editor on screen when the reload after a part-only save throws", async () => {
      const watcher = watchUnhandledRejections();
      try {
        stubFetchRoutes({
          ...partRoutes(PUBLISHED),
          [`GET ${COMPETITION_URL}`]: [
            () => okJson({ competition: PUBLISHED, publishReadiness: READY }),
            failingRequest,
          ],
        });

        render(shellWithPartsAt(2));

        fireEvent.change(
          await screen.findByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/),
          {
            target: { value: "Terbuka untuk umum." },
          },
        );
        fireEvent.click(saveButton());

        expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
        expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
        await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(watcher.unhandled).not.toHaveBeenCalled();
      } finally {
        watcher.stop();
      }
    });

    it("sends an unsent consent tick once from a published Simpan", async () => {
      const calls = stubFetchRoutes(partRoutes(PUBLISHED));
      const feeWrites = () => calls.filter(({ key }) => key === `PUT ${COMPETITION_URL}/fee`);

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Simpan" });
      fireEvent.click(await screen.findByRole("checkbox", { name: /menyetujui/ }));
      fireEvent.click(saveButton());

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      expect(feeWrites()).toHaveLength(1);
      expect(feeWrites()[0]?.body).toEqual({
        feeAmount: 150000,
        feeCurrency: "IDR",
        paymentWindowDays: 3,
        feeDisclosureAcknowledged: true,
      });
      await waitFor(() => expect(unloadIsPrevented()).toBe(false));

      fireEvent.click(saveButton());

      await waitFor(() => expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(2));
      expect(feeWrites()).toHaveLength(1);
    });

    it("keeps the main fields saved before a part failed when the step is left and saved again", async () => {
      const calls = stubFetchRoutes({
        ...partRoutes(),
        [`PUT ${COMPETITION_URL}/prizes`]: [() => refusedWith("competition_prizes_invalid_value")],
      });
      const patchWrites = () => calls.filter(({ key }) => key === `PATCH ${COMPETITION_URL}`);

      const view = render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Lanjut" });
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Izinkan peserta membatalkan pendaftaran sendiri" }),
      );
      await addPrizeTitled("Medali");
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      expect(await screen.findByText(/^Hadiah belum tersimpan\./)).toBeTruthy();
      await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
      clickPreviousStepArrow();
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Buang perubahan" }));
      expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=3`);

      view.rerender(shellWithPartsAt(3));

      await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(patchWrites()).toHaveLength(2));
      expect(patchWrites()[1]?.body).toMatchObject({ allowCancellation: true });
    });

    it("clears a dropped blank round when the reload after its save fails", async () => {
      const storedRound = {
        title: "Penyisihan",
        platformLabel: null,
        startsAt: null,
        endsAt: null,
        description: null,
      };
      stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`GET ${COMPETITION_URL}/rounds`]: [
          () => okJson({ rounds: [storedRound] }),
          () => new Response(null, { status: 500 }),
        ],
      });

      render(shellWithPartsAt(3));

      const [storedTitle] = await screen.findAllByLabelText(
        /^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/,
      );
      fireEvent.click(screen.getByRole("button", { name: "Tambah tahapan" }));
      fireEvent.change(storedTitle!, { target: { value: "Penyisihan Daring" } });
      fireEvent.click(saveButton());

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      const blankTitles = screen
        .queryAllByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/)
        .filter((input) => (input as HTMLInputElement).value === "");
      expect(blankTitles).toEqual([]);
      expect(
        (
          screen.getAllByLabelText(
            /^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/,
          ) as HTMLInputElement[]
        ).map((input) => input.value),
      ).toEqual(["Penyisihan Daring"]);
      await waitFor(() => expect(unloadIsPrevented()).toBe(false));
      fireEvent.click(screen.getByRole("button", { name: /^Kembali ke Lomba Contoh/ }));

      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("clears a dropped blank prize when the reload after its save fails", async () => {
      const storedPrize = {
        rankLabel: null,
        title: "Medali",
        cashAmount: "100000.00",
        isCertificate: false,
        description: null,
      };
      stubFetchRoutes({
        ...partRoutes(COMPETITION),
        [`GET ${COMPETITION_URL}/prizes`]: [
          () => okJson({ prizes: [storedPrize], locked: false }),
          () => new Response(null, { status: 500 }),
        ],
        [`PUT ${COMPETITION_URL}/fee`]: [() => refusedWith("competition_invalid_value")],
      });

      render(shellWithPartsAt(4));

      const [storedTitle] = await screen.findAllByLabelText(
        /^Nama hadiah(?: \* \(wajib\)| \(opsional\))?$/,
      );
      fireEvent.click(screen.getByRole("button", { name: "Tambah hadiah" }));
      fireEvent.change(storedTitle!, { target: { value: "Medali Emas" } });
      await changeFeeWindowWithAcknowledgement();
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      expect(
        await screen.findByText(
          "Biaya pendaftaran belum tersimpan. Periksa biaya, mata uang, dan batas waktu pembayaran lalu coba lagi.",
        ),
      ).toBeTruthy();
      const titles = screen.getAllByLabelText(
        /^Nama hadiah(?: \* \(wajib\)| \(opsional\))?$/,
      ) as HTMLInputElement[];
      expect(titles.map((input) => input.value)).toEqual(["Medali Emas"]);
    });

    it("shows the prizes of a published competition read only and sends no prize save", async () => {
      const calls = stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`GET ${COMPETITION_URL}/prizes`]: [
          () =>
            okJson({
              prizes: [
                {
                  id: "prize_1",
                  rankLabel: "Juara 1",
                  title: "Medali",
                  cashAmount: "100000.00",
                  isCertificate: false,
                  description: null,
                  sortOrder: 0,
                },
              ],
              locked: true,
            }),
        ],
      });

      render(shellWithPartsAt(4));

      expect(
        await screen.findByText("Hadiah tidak dapat diubah setelah kompetisi terbit."),
      ).toBeTruthy();
      expect(screen.getByText("Medali")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
      expect(screen.queryByLabelText(/^Nama hadiah/)).toBeNull();
      fireEvent.click(saveButton());
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(writeKeys(calls)).not.toContain(`PUT ${COMPETITION_URL}/prizes`);
    });

    it.each([
      ["topics", 1, "Topik"],
      ["eligibility", 2, "Kelayakan"],
      ["rounds", 3, "Tahapan & linimasa"],
      ["prizes", 4, "Hadiah"],
    ] as const)(
      "shows the load failure in place of the %s list and sends nothing for it",
      async (key, step, label) => {
        const calls = stubFetchRoutes({
          ...partRoutes(PUBLISHED),
          [`GET ${COMPETITION_URL}/${key}`]: [() => new Response(null, { status: 500 })],
        });

        render(shellWithPartsAt(step));

        await screen.findByRole("button", { name: "Simpan" });
        expect(
          await screen.findByText(`${label} gagal dimuat. Muat ulang halaman lalu coba lagi.`),
        ).toBeTruthy();
        if (step === 1) {
          expect(screen.queryByRole("checkbox", { name: FIRST_TOPIC })).toBeNull();
          fireEvent.change(screen.getByLabelText(/^Judul/), {
            target: { value: "Lomba Contoh Baru" },
          });
        }
        if (step === 2) {
          expect(
            screen.queryByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/),
          ).toBeNull();
        }
        if (step === 3) {
          expect(screen.queryByRole("button", { name: "Tambah tahapan" })).toBeNull();
          expect(
            screen.queryByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/),
          ).toBeNull();
          const announcement = new Date(PUBLISHED.resultAnnouncementAt);
          announcement.setDate(announcement.getDate() + 1);
          announcement.setSeconds(0, 0);
          const localAnnouncement = new Date(announcement);
          localAnnouncement.setMinutes(
            localAnnouncement.getMinutes() - localAnnouncement.getTimezoneOffset(),
          );
          fireEvent.change(screen.getByLabelText(/Pengumuman hasil/), {
            target: { value: localAnnouncement.toISOString().slice(0, 16) },
          });
        }
        if (step === 4) {
          expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
          expect(
            screen.queryByLabelText(/^Nama hadiah(?: \* \(wajib\)| \(opsional\))?$/),
          ).toBeNull();
          fireEvent.click(
            screen.getByRole("checkbox", {
              name: "Izinkan peserta membatalkan pendaftaran sendiri",
            }),
          );
        }
        fireEvent.click(saveButton());

        expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
        expect(calls.map((call) => call.key)).not.toContain(`PUT ${COMPETITION_URL}/${key}`);
      },
    );

    it.each([
      ["topics", "throws", 1, "Topik"],
      ["topics", "answers an unreadable body", 1, "Topik"],
      ["eligibility", "throws", 2, "Kelayakan"],
      ["eligibility", "answers an unreadable body", 2, "Kelayakan"],
      ["rounds", "throws", 3, "Tahapan & linimasa"],
      ["rounds", "answers an unreadable body", 3, "Tahapan & linimasa"],
      ["prizes", "throws", 4, "Hadiah"],
      ["prizes", "answers an unreadable body", 4, "Hadiah"],
    ] as const)(
      "shows the load failure in place of the %s list when its read %s",
      async (key, kind, step, label) => {
        stubFetchRoutes({
          ...partRoutes(PUBLISHED),
          [`GET ${COMPETITION_URL}/${key}`]: [
            kind === "throws" ? failingRequest : () => new Response("not json", { status: 200 }),
          ],
        });

        render(shellWithPartsAt(step));

        await screen.findByRole("button", { name: "Simpan" });
        expect(
          await screen.findByText(`${label} gagal dimuat. Muat ulang halaman lalu coba lagi.`),
        ).toBeTruthy();
        if (step === 1) {
          expect(screen.queryByRole("checkbox", { name: FIRST_TOPIC })).toBeNull();
        }
        if (step === 2) {
          expect(
            screen.queryByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/),
          ).toBeNull();
        }
        if (step === 3) {
          expect(screen.queryByRole("button", { name: "Tambah tahapan" })).toBeNull();
          expect(
            screen.queryByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/),
          ).toBeNull();
        }
        if (step === 4) {
          expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
          expect(
            screen.queryByLabelText(/^Nama hadiah(?: \* \(wajib\)| \(opsional\))?$/),
          ).toBeNull();
        }
      },
    );

    it("keeps a part that fails to read again after the reload from replacing its stored rows", async () => {
      const storedRound = {
        title: "Penyisihan",
        platformLabel: null,
        startsAt: null,
        endsAt: null,
        description: null,
      };
      const calls = stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`GET ${COMPETITION_URL}`]: [
          () => okJson({ competition: PUBLISHED, publishReadiness: READY }),
          async () => {
            await new Promise((resolve) => setTimeout(resolve, 30));
            return okJson({ competition: PUBLISHED, publishReadiness: READY });
          },
        ],
        [`GET ${COMPETITION_URL}/rounds`]: [
          () => okJson({ rounds: [storedRound] }),
          () => okJson({ rounds: [{ ...storedRound, title: "Penyisihan Daring" }] }),
          () => new Response(null, { status: 500 }),
        ],
      });
      const roundWrites = () => calls.filter(({ key }) => key === `PUT ${COMPETITION_URL}/rounds`);
      const roundReads = () => calls.filter(({ key }) => key === `GET ${COMPETITION_URL}/rounds`);

      render(shellWithPartsAt(3));

      fireEvent.change(
        await screen.findByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/),
        {
          target: { value: "Penyisihan Daring" },
        },
      );
      fireEvent.click(saveButton());

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      expect(roundWrites()).toHaveLength(1);
      expect(
        await screen.findByText(
          "Tahapan & linimasa gagal dimuat. Muat ulang halaman lalu coba lagi.",
        ),
      ).toBeTruthy();
      expect(screen.queryByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Tambah tahapan" })).toBeNull();

      fireEvent.click(saveButton());

      // Five toasts were raised by now, and only the newest three stay on screen.
      await waitFor(() => {
        expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(1);
        expect(roundReads()).toHaveLength(4);
      });
      expect(roundWrites()).toHaveLength(1);
      expect(
        await screen.findByText(
          "Tahapan & linimasa gagal dimuat. Muat ulang halaman lalu coba lagi.",
        ),
      ).toBeTruthy();
    });

    it("tells a host whose trust staff removed that the live competition keeps its rounds", async () => {
      const storedRound = {
        title: "Penyisihan",
        platformLabel: null,
        startsAt: null,
        endsAt: null,
        description: null,
      };
      stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`GET ${COMPETITION_URL}/rounds`]: [() => okJson({ rounds: [storedRound] })],
        [`PUT ${COMPETITION_URL}/rounds`]: [
          () => refusedWith("competition_public_edit_blocked_trust_removed"),
        ],
      });

      render(shellWithPartsAt(3));

      fireEvent.change(
        await screen.findByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/),
        { target: { value: "Penyisihan Daring" } },
      );
      fireEvent.click(saveButton());

      expect(
        await screen.findByText(
          "Tahapan & linimasa belum tersimpan. Status tepercaya akun Anda dicabut staf, jadi isi kompetisi yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
        ),
      ).toBeTruthy();
      expect(
        screen.queryByText(
          "Tahapan & linimasa belum tersimpan. Gagal menyimpan tahapan. Coba lagi.",
        ),
      ).toBeNull();
    });

    it("holds Simpan and every field while the competition is frozen and says why", async () => {
      const calls = stubFetchRoutes(
        partRoutes({ ...PUBLISHED, frozenAt: "2027-01-05T03:00:00.000Z" }),
      );

      render(shellWithPartsAt(1));

      const note = await screen.findByText(ORGANIZER_COMPETITION_FROZEN_MESSAGE);
      const noteElement = note.closest("#competition-frozen-note");
      expect(noteElement?.getAttribute("data-tone")).toBe("warning");
      expect(noteElement?.textContent).toBe(ORGANIZER_COMPETITION_FROZEN_MESSAGE);
      const save = saveButton() as HTMLButtonElement;
      expect(save.disabled).toBe(true);
      expect(save.getAttribute("aria-describedby")).toBe("competition-frozen-note");
      expect(
        (document.querySelector(".competition-edit-form-fields") as HTMLFieldSetElement).disabled,
      ).toBe(true);
      expect(
        (document.querySelector(".competition-editor-parts") as HTMLFieldSetElement).disabled,
      ).toBe(true);

      fireEvent.click(save);

      expect(writeKeys(calls)).toEqual([]);
    });

    it("keeps Simpan open on a published competition that is not frozen", async () => {
      stubFetchRoutes(partRoutes(PUBLISHED));

      render(shellWithPartsAt(1));

      await screen.findByRole("button", { name: "Simpan" });
      expect(document.getElementById("competition-frozen-note")).toBeNull();
      expect((saveButton() as HTMLButtonElement).disabled).toBe(false);
      expect(
        (document.querySelector(".competition-edit-form-fields") as HTMLFieldSetElement).disabled,
      ).toBe(false);
      expect(
        (document.querySelector(".competition-editor-parts") as HTMLFieldSetElement).disabled,
      ).toBe(false);
    });

    it("names each part refused because the competition is frozen", async () => {
      const storedRound = {
        title: "Penyisihan",
        platformLabel: null,
        startsAt: null,
        endsAt: null,
        description: null,
      };
      const rows: Array<{
        label: string;
        step: 1 | 2 | 3 | 4;
        fallback: string;
        refusedKey: string;
        change: () => Promise<void>;
        routes?: RouteResponses;
      }> = [
        {
          label: "Topik",
          step: 1,
          fallback: "Gagal menyimpan topik. Coba lagi.",
          refusedKey: `PUT ${COMPETITION_URL}/topics`,
          change: async () => {
            fireEvent.click(await screen.findByRole("checkbox", { name: FIRST_TOPIC }));
          },
        },
        {
          label: "Kelayakan",
          step: 2,
          fallback: "Gagal menyimpan informasi. Coba lagi.",
          refusedKey: `PUT ${COMPETITION_URL}/eligibility`,
          change: async () => {
            fireEvent.change(
              await screen.findByLabelText(/^Catatan kelayakan(?: \* \(wajib\)| \(opsional\))?$/),
              { target: { value: "Terbuka untuk pelajar SMA." } },
            );
          },
        },
        {
          label: "Tahapan & linimasa",
          step: 3,
          fallback: "Gagal menyimpan tahapan. Coba lagi.",
          refusedKey: `PUT ${COMPETITION_URL}/rounds`,
          routes: { [`GET ${COMPETITION_URL}/rounds`]: [() => okJson({ rounds: [storedRound] })] },
          change: async () => {
            fireEvent.change(
              await screen.findByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/),
              { target: { value: "Penyisihan Daring" } },
            );
          },
        },
        {
          label: "Biaya pendaftaran",
          step: 4,
          fallback: "Biaya pendaftaran gagal disimpan. Coba lagi.",
          refusedKey: `PUT ${COMPETITION_URL}/fee`,
          change: changeFeeWindowWithAcknowledgement,
        },
      ];

      for (const { label, step, refusedKey, change, routes, fallback } of rows) {
        cleanup();
        stubFetchRoutes({
          ...partRoutes(PUBLISHED),
          ...routes,
          [refusedKey]: [() => refusedWith("competition_frozen")],
        });

        render(shellWithPartsAt(step));

        await screen.findByRole("button", { name: "Simpan" });
        await change();
        fireEvent.click(saveButton());

        expect(
          await screen.findByText(
            `${label} belum tersimpan. ${ORGANIZER_COMPETITION_FROZEN_MESSAGE}`,
          ),
        ).toBeTruthy();
        expect(screen.queryByText(fallback, { exact: false })).toBeNull();
      }
    });

    it("forgets a server refusal when the reload after a save throws", async () => {
      stubFetchSequence([() => loadOk(BLOCKED), () => patchOk, failingRequest]);

      mount();

      await screen.findByRole("button", { name: "Terbitkan" });
      expect(publishButton().hasAttribute("disabled")).toBe(true);
      expect(screen.getByText(UNVERIFIED_REASON)).toBeTruthy();
      fireEvent.click(saveButton());

      await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
      expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull();
      expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
      expect(screen.queryByText(SERVER_LOAD_FAILED_MESSAGE)).toBeNull();
    });
  });
});

describe("InstitutionCompetitionEditShell host check on the whole-page editor", () => {
  const NEEDED_SENTENCE =
    "Kompetisi pertama Anda diperiksa staf sebelum tayang. Perkiraan 1x24 jam pada hari kerja.";
  const PENDING_SENTENCE =
    "Staf Lombakita sedang memeriksa kompetisi ini. Perkiraan 1x24 jam pada hari kerja.";
  const OTHER_DRAFT_SENTENCE =
    'Kompetisi "Lomba Poster Digital" masih diperiksa staf. Tunggu hasilnya sebelum mengirim kompetisi lain.';
  const TURNED_DOWN_SENTENCE =
    "Belum dapat tayang. Pedoman: Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta. Catatan staf: Nomor kontak tidak aktif. Perbaiki draf lalu tekan Kirim untuk diperiksa lagi.";
  const GET_COMPETITION = "GET /api/v1/competitions/comp_1";
  const POST_PUBLISH = "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/publish";

  const readinessWith = (hostCheck: unknown) => ({ ...READY, hostCheck });
  const note = () => document.getElementById("publish-host-check-note");
  const barSentence = () => document.querySelector("#publish-readiness-message > span");
  const noteOutsideTheBar = () => note()?.closest(".form-action-bar");

  it("shows the needed host check sentence in the page flow, keeps the bar silent and names the sentence on the button", async () => {
    stubFetchSequence([() => loadOk(readinessWith({ state: "needed" }))]);
    mount();

    const button = await screen.findByRole("button", { name: "Kirim untuk diperiksa" });

    expect(button.hasAttribute("disabled")).toBe(false);
    expect(note()?.textContent).toBe(NEEDED_SENTENCE);
    expect(noteOutsideTheBar()).toBeNull();
    expect(barSentence()?.textContent).toBe("");
    expect(note()?.getAttribute("data-tone")).toBe("info");
    expect(button.getAttribute("aria-describedby")).toBe(
      "publish-readiness-message publish-host-check-note",
    );
  });

  it("shows the pending sentence in the page flow and sends nothing from the bar", async () => {
    const calls = stubFetchSequence([() => loadOk(readinessWith({ state: "pending" }))]);
    mount();

    const button = await screen.findByRole("button", { name: "Sedang diperiksa" });
    fireEvent.click(button);

    expect(button.hasAttribute("disabled")).toBe(true);
    expect(note()?.textContent).toBe(PENDING_SENTENCE);
    expect(noteOutsideTheBar()).toBeNull();
    expect(barSentence()?.textContent).toBe("");
    expect(calls).toEqual([GET_COMPETITION]);
  });

  it("names the other draft that waits for its check in the page flow", async () => {
    stubFetchSequence([
      () =>
        loadOk(
          readinessWith({ state: "pending_other_draft", competitionTitle: "Lomba Poster Digital" }),
        ),
    ]);
    mount();

    const button = await screen.findByRole("button", { name: "Kirim untuk diperiksa" });

    expect(button.hasAttribute("disabled")).toBe(true);
    expect(note()?.textContent).toBe(OTHER_DRAFT_SENTENCE);
    expect(noteOutsideTheBar()).toBeNull();
  });

  it("keeps the staff note of a turn-down on screen while the host edits the draft", async () => {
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
    await screen.findByRole("button", { name: "Kirim untuk diperiksa" });

    expect(note()?.textContent).toBe(TURNED_DOWN_SENTENCE);
    expect(note()?.getAttribute("data-tone")).toBe("warning");
    expect(noteOutsideTheBar()).toBeNull();

    fireEvent.change(screen.getByLabelText(/^Judul/), {
      target: { value: "Lomba Contoh 2026 Baru" },
    });

    expect(note()?.textContent).toBe(TURNED_DOWN_SENTENCE);
    expect(barSentence()?.textContent).toBe("Simpan perubahan sebelum menerbitkan");
  });

  it("names the other draft in the toast when the press finds another draft waiting for its check", async () => {
    const calls = stubFetchSequence([
      () => loadOk(readinessWith({ state: "needed" })),
      () =>
        failedJson({
          error: {
            code: "host_check_pending_other_draft",
            details: { pendingCompetitionTitle: "Lomba Poster Digital" },
          },
        }),
    ]);
    mount();
    const button = await screen.findByRole("button", { name: "Kirim untuk diperiksa" });

    fireEvent.click(button);

    const toastText = await screen.findByText(OTHER_DRAFT_SENTENCE);
    expect(toastText.closest("[data-toast-type]")).not.toBeNull();
    expect(calls).toEqual([GET_COMPETITION, POST_PUBLISH]);
  });

  it("asks for the profile contact when the press is refused for a missing host check contact", async () => {
    const calls = stubFetchSequence([
      () => loadOk(readinessWith({ state: "needed" })),
      () => failedJson({ error: { code: "host_check_contact_missing" } }),
    ]);
    mount();
    const button = await screen.findByRole("button", { name: "Kirim untuk diperiksa" });

    fireEvent.click(button);

    expect(
      await screen.findByText(
        "Lengkapi nama dan nomor ponsel di profil Anda sebelum mengirim kompetisi.",
      ),
    ).toBeTruthy();
    expect(calls).toEqual([GET_COMPETITION, POST_PUBLISH]);
  });
});

describe("the Pedoman kompetisi panel", () => {
  it("shows the Pedoman kompetisi panel on the whole-page editor of a draft", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    mount();

    const heading = await screen.findByRole("heading", { level: 3, name: "Pedoman kompetisi" });
    const panel = heading.closest("section") as HTMLElement;
    expect(
      within(panel).getByRole("link", { name: "Baca panduan lengkap" }).getAttribute("href"),
    ).toBe("/panduan#pedoman");
  });

  it("shows no Pedoman kompetisi panel on a published competition", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    mount();

    await screen.findByRole("button", { name: "Simpan" });
    expect(screen.queryByRole("heading", { name: "Pedoman kompetisi" })).toBeNull();
  });
});
