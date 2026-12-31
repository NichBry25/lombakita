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
// dropped only when the shell is already saying the same thing about this form: on missing fields
// and out-of-order dates.
//
// A6: a successful read clears the unknown state even when the response omits the optional
// `publishReadiness` key.

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { SESSION_MISMATCH_MESSAGE } from "@/lib/session/session-fetch";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import { NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { formatRupiah } from "@/lib/finance/payment-display";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";
import { CompetitionCabangEditor } from "./competition-cabang-editor";
import { CompetitionEligibilityEditor } from "./competition-eligibility-editor";
import { CompetitionFeeSection } from "./competition-fee-section";
import { CompetitionPrizesEditor } from "./competition-prizes-editor";
import { CompetitionRoundsEditor } from "./competition-rounds-editor";
import { CANCELLATION_SECTION_LOCK_REASON } from "@/lib/competitions/publish-locks";
import { CompetitionTopicsEditor } from "./competition-topics-editor";

const { mockPush, mockReplace } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
}));

// PageTransitionProvider reads the pathname; the shell reads the router for its navigations.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mockPush, replace: mockReplace }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit",
  useSearchParams: () => new URLSearchParams(),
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

// A checklist-valid, future-dated timeline: registrationStart < eventStart < eventEnd. The shell
// validates this on the client (`validateCompetitionTimeline`), so a fixture that failed it would
// disable Terbitkan for a reason of the test's own making.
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

const BLOCKED = {
  canPublish: false,
  blockers: ["competition_institution_not_verified" as const],
};
const READY = { canPublish: true, blockers: [] as const };

// The exact sentence `competition-publish-messages.ts` renders for that code.
const UNVERIFIED_REASON =
  "Lomba berbayar hanya dapat diterbitkan oleh institusi yang sudah terverifikasi.";
const VALIDATION_REASON = "Data lomba belum lengkap atau belum valid.";
// The server's message is never shown: a refused load with no known code shows the load fallback.
const SERVER_LOAD_FAILED_MESSAGE = "Gagal memuat lomba.";
const LOAD_FAILED_MESSAGE = "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.";

const BLOCKED_BY_CHECKLIST = {
  canPublish: false,
  blockers: ["competition_publish_validation_failed" as const],
};

// The same competition with its registration window in the past and its ordering still valid.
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

// A competition read carries the stored topics beside it, like the route does.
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
const ROUNDS_URL = "/api/v1/competitions/comp_1/rounds";
const CONTACTS_URL = "/api/v1/competitions/comp_1/contacts";

// The saved contacts step 5 reads for its summary: none, so the row reads Belum diisi.
const SAVED_CONTACTS_ANSWER = { contacts: [], isDraft: true, suggestion: null };

// Answers in the order the shell asks, and records what it asked, so a test that drifts out of
// sequence fails loudly instead of silently reading the wrong response. The stored cabang the shell
// reads beside its own reads, the stages of the Linimasa and the saved contacts of step 5's
// summary are answered outside the queue and the calls list.
const stubFetchSequence = (
  responses: Array<() => Response>,
  categories: unknown = CATEGORIES_FREE,
) => {
  const queue = [...responses];
  const calls: string[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === CATEGORIES_URL && init?.method === undefined) return okJson(categories);
      if (String(input) === ROUNDS_URL && init?.method === undefined) return okJson({ rounds: [] });
      if (String(input) === CONTACTS_URL && init?.method === undefined) {
        return okJson(SAVED_CONTACTS_ANSWER);
      }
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

// The single page with the stages part, whose Linimasa holds the dates.
const mountWithLinimasa = () =>
  render(
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionEditShell
          institutionSlug="institusi-contoh"
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={BLOCKED}
        >
          <CompetitionRoundsEditor competitionId="comp_1" expectedUserId="org_1" />
        </InstitutionCompetitionEditShell>
      </PageTransitionProvider>
    </UIPrimitivesProvider>,
  );

// A draft's Linimasa offers suggested stages in its gaps, and a published one a "+".
const ADD_STAGE_NAME = /^Tambah tahapan$|tambahkan sebagai tahapan$/;
const addStageButton = async (): Promise<HTMLElement> => {
  const [first] = await screen.findAllByRole("button", { name: ADD_STAGE_NAME });
  if (!first) throw new Error("the Linimasa offers no way to add a stage");
  return first;
};
// A stage's fields show once its point on the line is chosen.
const openStage = async (title: string) => {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${title}`) }));
};

const editDescription = (value: string) => {
  fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value } });
};

// The Linimasa shows the fields of one date at a time, so a date is opened before its field is read.
const openDateField = async (label: string): Promise<HTMLInputElement> => {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${label}`) }));
  return screen.getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
};

const publishButton = () => screen.getByRole("button", { name: "Terbitkan" });
const READS_RUNNING = "Isi lomba sedang dimuat. Anda dapat menerbitkannya setelah semuanya tampil.";
// Call these once the loaded page is on screen: the skeleton has no reading line either.
const summaryReadsAreShown = () =>
  waitFor(() => expect(screen.queryByText(READS_RUNNING)).toBeNull());
const openedPublishButton = async (): Promise<HTMLElement> => {
  await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
  return publishButton();
};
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

  it("sends a field that has no answer yet although it did not change", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => {
        throw new TypeError("Failed to fetch");
      },
      () => okJson({ competition }),
      () => okJson({ competition, publishReadiness: READY }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });
    editDescription("Deskripsi baru");
    fireEvent.click(saveButton());
    expect(await screen.findByText(NETWORK_ERROR_MESSAGE)).toBeTruthy();

    editDescription(COMPETITION.description);
    await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
    fireEvent.click(saveButton());

    expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
    const patchBodies = vi
      .mocked(fetch)
      .mock.calls.filter(([, init]) => init?.method === "PATCH")
      .map(([, init]) => JSON.parse(init!.body as string));
    expect(patchBodies).toEqual([
      { description: "Deskripsi baru" },
      { description: COMPETITION.description },
    ]);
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
    fireEvent.change(screen.getByLabelText(/^Batas pembatalan(?: \* \(wajib\)| \(opsional\))?$/), {
      target: { value: "3" },
    });
    fireEvent.click(cancellationCheckbox);
    fireEvent.click(saveButton());
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3));
    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    const body = JSON.parse(patchCall![1]!.body as string);
    expect(body).toEqual({ allowCancellation: false, cancellationCutoffDays: null });
  });

  it.each(["published", "draft"])(
    "sends only the changed fields of a %s competition",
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
      // A draft is read for its stored cabang after each competition read, a published one is not.
      const expectedRequests = status === "draft" ? 5 : 3;
      await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(expectedRequests));
      const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
      const body = JSON.parse(patchCall![1]!.body as string);
      expect(body).toEqual({ description: "Deskripsi baru" });
    },
  );

  it("sends the location together with a changed city of an offline draft", async () => {
    const competition = {
      ...COMPETITION,
      location: "offline",
      locationCity: "Bandung",
      ...closedRegistrationWindow(),
    };
    stubFetchSequence([
      () => okJson({ competition, publishReadiness: READY }),
      () => okJson({ competition }),
      () => okJson({ competition, publishReadiness: READY }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });
    fireEvent.change(screen.getByDisplayValue("Bandung"), { target: { value: "Bogor" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledTimes(5));
    const patchCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
    const body = JSON.parse(patchCall![1]!.body as string);
    expect(body).toEqual({ location: "offline", locationCity: "Bogor" });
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
});

describe("InstitutionCompetitionEditShell city and guidebook link", () => {
  const loadAtStep = async (location: string, step: 1 | 2) => {
    const competition = { ...COMPETITION, location };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);
    render(
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionEditShell
            institutionSlug="institusi-contoh"
            competitionId="comp_1"
            expectedUserId="org_1"
            initialPublishReadiness={{ canPublish: true, blockers: [] }}
            step={step}
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>,
    );
    await screen.findByRole("button", { name: "Lanjut" });
  };

  it.each([
    ["offline", true],
    ["hybrid", true],
    ["online", false],
  ])("shows the Kota field on step 2 for a %s location: %s", async (location, shown) => {
    await loadAtStep(location, 2);

    expect(screen.queryByLabelText(/^Kota/) !== null).toBe(shown);
  });

  it("marks the Kota field required when it shows", async () => {
    await loadAtStep("offline", 2);

    expect(screen.getByLabelText(/^Kota/).hasAttribute("required")).toBe(true);
  });

  it("renders the Tautan buku panduan field with its help text on step 1", async () => {
    await loadAtStep("online", 1);

    const field = screen.getByLabelText(/^Tautan buku panduan/);
    expect(field.getAttribute("type")).toBe("text");
    expect(field.getAttribute("inputmode")).toBe("url");
    expect(field.getAttribute("autocapitalize")).toBe("none");
    expect(field.getAttribute("autocorrect")).toBe("off");
    expect(field.getAttribute("spellcheck")).toBe("false");
    expect(
      screen.getByText("Tautan ke buku panduan lomba. Lombakita tidak menyimpan berkasnya."),
    ).toBeTruthy();
  });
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
    "Slug tidak dapat diubah setelah lomba terbit, agar tautan yang sudah dibagikan tetap berfungsi.";
  const PUBLISHED_TEAM_AWAITING_DATE_CHECK = {
    ...PUBLISHED_TEAM,
    dateCheckRequiredAt: new Date().toISOString(),
  };
  const loadPublishedTeamAwaitingDateCheck = () =>
    okJson({ competition: PUBLISHED_TEAM_AWAITING_DATE_CHECK, publishReadiness: READY });
  const START_REASON =
    "Setelah lomba terbit, tanggal mulai acara hanya dapat diundur, selama acara belum dimulai.";
  const CUTOFF_REASON = "Setelah lomba terbit, batas pembatalan hanya dapat dikurangi.";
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
      readOnly: slugInput.readOnly,
      describedBy: slugInput.getAttribute("aria-describedby"),
      reason: document.getElementById("slug-lock")?.textContent,
    }).toEqual({ readOnly: true, describedBy: "slug-lock", reason: SLUG_REASON });
  });

  describe("the location", () => {
    const LOCATION_REASON =
      "Setelah lomba terbit, lokasi tidak dapat dikosongkan atau dipersempit. Memilih Hybrid selalu diizinkan.";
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

    it("shows the lock reason in the info beside the location heading before anything is chosen", async () => {
      stubFetchSequence([loadPublishedAt("online")]);
      mount();
      await screen.findByRole("button", { name: "Simpan" });

      expect({
        line: document.getElementById("location-lock")?.textContent,
        role: document.getElementById("location-lock")?.getAttribute("role"),
      }).toEqual({ line: LOCATION_REASON, role: "tooltip" });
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

      expect(patchBody()).toEqual({ location: "hybrid", locationCity: null });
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

  it("brings the card its address names on screen once the form shows", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    window.location.hash = "#kontak-peserta";
    stubFetchSequence([loadPublishedTeam]);
    render(
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionEditShell
            institutionSlug="institusi-contoh"
            competitionId="comp_1"
            expectedUserId="org_1"
            initialPublishReadiness={BLOCKED}
            step={1}
            contactEditor={<p>Kontak panitia uji</p>}
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>,
    );
    const contactCard = (await screen.findByText("Kontak panitia uji")).parentElement;

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(contactCard?.id).toBe("kontak-peserta");
    expect(scrollIntoView.mock.contexts[0]).toBe(contactCard);
    window.location.hash = "";
    scrollIntoView.mockRestore();
  });

  it("scrolls nowhere when the address names no card", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    stubFetchSequence([loadPublishedTeam]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    expect(scrollIntoView).not.toHaveBeenCalled();
    scrollIntoView.mockRestore();
  });

  it("moves focus to the first field in error and says how many when Simpan is pressed with one", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    stubFetchSequence([loadPublishedTeam]);
    mountWithLinimasa();
    await screen.findByRole("button", { name: "Simpan" });

    const eventStart = await openDateField("Acara mulai");
    fireEvent.change(eventStart, {
      target: {
        value: toLocalInput(new Date(new Date(PUBLISHED_TEAM.eventStartAt).getTime() - DAY)),
      },
    });
    fireEvent.click(saveButton());

    await waitFor(() => expect(document.activeElement).toBe(eventStart));
    expect({
      status: document.querySelector('p.sr-only[role="status"]')?.textContent,
      scrolledTo: scrollIntoView.mock.contexts[0],
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({ status: "Periksa 1 isian", scrolledTo: eventStart, requests: 2 });
    scrollIntoView.mockRestore();
  });

  it("holds back an earlier event start of a published competition and says why", async () => {
    stubFetchSequence([loadPublishedTeam]);
    mountWithLinimasa();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(await openDateField("Acara mulai"), {
      target: {
        value: toLocalInput(new Date(new Date(PUBLISHED_TEAM.eventStartAt).getTime() - 5 * DAY)),
      },
    });

    expect({
      line: document.getElementById("event-start-lock")?.getAttribute("role"),
      text: document.getElementById("event-start-lock")?.textContent,
      saveDisabled: saveButton().hasAttribute("disabled"),
      requests: vi.mocked(fetch).mock.calls.length,
    }).toEqual({ line: "alert", text: START_REASON, saveDisabled: false, requests: 2 });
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
      cancelReason: CANCELLATION_SECTION_LOCK_REASON,
      cutoffReason: CUTOFF_REASON,
      raisedLine: "alert",
      raisedSaveDisabled: false,
      // The card's one lock line covers a cutoff the server would take, so no line stays under it.
      loweredLine: undefined,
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
    mountWithLinimasa();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(await openDateField("Acara berakhir"), {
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
      requests: 2,
    });
  });

  it("tells the host to reload when the competition changed during the edit", async () => {
    stubFetchSequence([
      loadPublishedTeamAwaitingDateCheck,
      () => failedJson({ error: { code: "competition_changed_during_edit" } }),
    ]);
    mount();
    await screen.findByRole("button", { name: "Simpan" });

    fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
    fireEvent.click(saveButton());
    const toast = await screen.findByText(
      "Lomba ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
    );

    expect({
      toast: toast.textContent,
      fallback: screen.queryByText("Perubahan gagal disimpan. Coba lagi."),
      dialog: screen.queryByRole("alertdialog"),
    }).toEqual({
      toast: "Lomba ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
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

    fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
    fireEvent.click(saveButton());
    const toast = await screen.findByText(
      "Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
    );

    expect({
      toast: toast.textContent,
      fallback: screen.queryByText("Perubahan gagal disimpan. Coba lagi."),
      dialog: screen.queryByRole("alertdialog"),
    }).toEqual({
      toast:
        "Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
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

    fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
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
    editDescription("Deskripsi pertama");
    fireEvent.click(saveButton());

    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
    expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull();
    expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
    expect(screen.queryByText(SERVER_LOAD_FAILED_MESSAGE)).toBeNull();

    // 3. KNOWN-BLOCKED AGAIN. A second save whose refetch succeeds restores the refusal, which is
    // what proves the unknown state is not sticky.
    editDescription("Deskripsi kedua");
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

  it("stands a reason that ends in a link inside an element with the class publish-reason", async () => {
    stubFetchSequence([() => loadOk(BLOCKED)]);

    mount();

    const link = await screen.findByRole("link", { name: "Ajukan verifikasi" });
    const reason = link.closest(".publish-reason");
    expect(reason).not.toBeNull();
    expect(reason?.textContent).toContain(UNVERIFIED_REASON);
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
    editDescription("Deskripsi pertama");
    fireEvent.click(saveButton());
    await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));

    // 3. KNOWN AGAIN — the read succeeded, so the shell stops treating its answer as unknown. Under
    // the latch this step left the control enabled forever: only a response carrying the optional
    // key could clear the flag, so a key-less success was indistinguishable from a failure.
    editDescription("Deskripsi kedua");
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

describe("InstitutionCompetitionEditShell a first load that fails", () => {
  const ACCOUNT_UNKNOWN = "Status akun Anda belum bisa diperiksa. Coba lagi beberapa saat.";

  it("shows the general sentence after a retry that throws, with a link back to the list", async () => {
    stubFetchSequence([
      () => failedJson({ error: { code: "account_state_unavailable" } }),
      () => {
        throw new TypeError("Failed to fetch");
      },
    ]);
    mount();
    expect(await screen.findByText(ACCOUNT_UNKNOWN)).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Coba lagi" });

    fireEvent.click(retry);

    const pageSentence = () =>
      document.getElementById(retry.getAttribute("aria-describedby")!)?.textContent;
    await waitFor(() => expect(pageSentence()).toBe(LOAD_FAILED_MESSAGE));
    expect(screen.queryByText(ACCOUNT_UNKNOWN)).toBeNull();
    const back = screen.getByRole("link", { name: "Kembali ke daftar" });
    expect(back.getAttribute("href")).toBe("/institution/institusi-contoh/competitions");
  });
});

describe("InstitutionCompetitionEditShell steps", () => {
  const STEP_TITLES = {
    1: "Informasi dasar",
    2: "Detail dan peserta",
    3: "Jadwal",
    4: "Pembayaran dan pembatalan",
    5: "Tinjau dan terbitkan",
  } as const;
  const SECTION_HEADINGS_BY_STEP = {
    1: ["Informasi utama"],
    2: ["Lokasi"],
    3: ["Linimasa"],
    4: ["Kebijakan pembatalan peserta"],
  } as const;
  const ALL_SECTION_HEADINGS = [
    "Lokasi",
    "Informasi utama",
    "Linimasa",
    "Kebijakan pembatalan peserta",
  ];
  const STEP_FIELD_LABELS = {
    1: ["Judul", "Deskripsi", "Slug", "Tautan buku panduan"],
    // Lokasi names its card, and its select sits on the heading's line.
    2: [],
    // The Linimasa holds the dates, one open at a time, outside the main form.
    3: [],
    // Batas pembatalan shows once participants may cancel.
    4: [],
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

  const shellAt = (
    step: 1 | 2 | 3 | 4 | 5 | null,
    initialImages?: { id: string; previewUrl: string | null }[],
  ) => (
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionEditShell
          institutionSlug="institusi-contoh"
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={{ canPublish: true, blockers: [] }}
          initialImages={initialImages}
          step={step}
          stepChildren={{
            1: <p>{STEP_CHILD_TEXT[1]}</p>,
            2: <p>{STEP_CHILD_TEXT[2]}</p>,
            3: (
              <>
                <p>{STEP_CHILD_TEXT[3]}</p>
                <CompetitionRoundsEditor competitionId="comp_1" expectedUserId="org_1" />
              </>
            ),
            4: <p>{STEP_CHILD_TEXT[4]}</p>,
          }}
        >
          <p>{ALL_CHILDREN_TEXT}</p>
          <CompetitionRoundsEditor competitionId="comp_1" expectedUserId="org_1" />
        </InstitutionCompetitionEditShell>
      </PageTransitionProvider>
    </UIPrimitivesProvider>
  );

  // The line under the title, without the required-field legend some steps end with.
  const indicatorLine = () =>
    document.querySelector(".tile-header-sub-line")?.textContent?.replace(/ · \* wajib diisi$/, "");
  const withoutMarker = (labelText: string | null) =>
    labelText?.replace(/ \* \(wajib\)$| \(opsional\)$/, "") ?? null;
  const sectionHeadings = () =>
    screen
      .queryAllByRole("heading", { level: 2 })
      .map((heading) => withoutMarker(heading.textContent));
  const fieldLabels = () =>
    [...document.querySelectorAll(".competition-edit-form .form-label")].map((label) =>
      withoutMarker(label.textContent),
    );
  const readinessNote = () => document.getElementById("publish-readiness-message");
  const clickPreviousStepArrow = () => {
    fireEvent.click(screen.getByRole("button", { name: "Kembali" }));
  };
  const sectionNav = () => screen.getByRole("navigation", { name: "Bagian lomba" });
  const summaryTerms = () =>
    [...document.querySelectorAll(".edit-summary-rows dt")].map((term) => term.textContent);
  const stepSummaryTerms = () =>
    [...document.querySelectorAll(".edit-summary-rows dt")].filter(
      (element) => element.closest(".cabang-summary") === null,
    );
  const summaryValue = (term: string) => {
    const terms = stepSummaryTerms().filter((element) => element.textContent === term);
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
    expect(indicatorLine()).toBe(`Langkah ${step} dari 5 · ${STEP_TITLES[step]}`);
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

  it("the hosted editor shows the posters inside Dokumen lomba on step 1", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(1, []));

    await screen.findByRole("button", { name: "Lanjut" });
    const section = screen.getByRole("heading", { level: 2, name: "Dokumen lomba" });
    const posters = screen.getByRole("heading", { level: 3, name: "Poster lomba" });
    expect(section.closest("section")?.contains(posters)).toBe(true);
    expect(
      screen.getByText(
        "Sebanyak-banyaknya 10 gambar JPEG, PNG, atau WebP, masing-masing sampai 8 MB. Gambar pertama menjadi sampul kartu dan gambar pratinjau tautan.",
      ),
    ).toBeTruthy();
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
        ".form-action-bar-panel .edit-bar-leave, .form-action-bar-panel .ui-button",
      ),
    ].map((control) => control.textContent);
    if (step === 1) {
      // Step 1 leaves without saving and has no step before it.
      expect(barControls).toEqual(["Keluar", "Lanjut"]);
      return;
    }
    // Steps 2 to 4 save what still waits before they leave, and go back one step with Kembali.
    // Steps 2 and 3 do not save as the author types, so their door says it saves.
    const door = step === 4 ? "Keluar" : "Simpan dan keluar";
    expect(barControls).toEqual([door, "Kembali", "Lanjut"]);
  });

  it("keeps the leave control's words as its accessible name inside the label span", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(2));

    const leave = await screen.findByRole("button", { name: "Simpan dan keluar" });
    const label = leave.querySelector(".edit-bar-leave-label");
    expect(label?.textContent).toBe("Simpan dan keluar");
  });

  it("keeps the bar to the door and Lanjut when a date is out of order, and focuses the field", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(3));

    const next = await screen.findByRole("button", { name: "Lanjut" });
    const eventEnd = await openDateField("Acara berakhir");
    fireEvent.change(eventEnd, {
      target: {
        value: toLocalInput(new Date(new Date(COMPETITION.eventStartAt).getTime() - DAY)),
      },
    });
    fireEvent.click(next);

    await waitFor(() => expect(document.activeElement).toBe(eventEnd));
    expect({
      status: document.querySelector('p.sr-only[role="status"]')?.textContent,
      saves: patchBodies().length,
      barText: document.querySelector(".form-action-bar-panel")?.textContent,
      barControls: document.querySelectorAll(
        ".form-action-bar-panel .ui-button, .form-action-bar-panel .edit-bar-leave",
      ).length,
    }).toEqual({
      status: "Periksa 1 isian",
      saves: 0,
      barText: "Simpan dan keluarKembaliLanjut",
      barControls: 3,
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("does not save the dates step on its own", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk]);

    render(shellAt(3));

    await screen.findByRole("button", { name: "Lanjut" });
    const eventEnd = await openDateField("Acara berakhir");
    fireEvent.change(eventEnd, {
      target: {
        value: toLocalInput(new Date(new Date(COMPETITION.eventEndAt).getTime() + DAY)),
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 2500));

    expect(patchBodies()).toHaveLength(0);
    expect(document.querySelector(".edit-bar-autosave")).toBeNull();
  }, 8000);

  it("stays on step 1 when Keluar finds a required field empty", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Lanjut" });
    fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Keluar" }));
    await new Promise((resolve) => setTimeout(resolve, 2500));

    expect(patchBodies()).toHaveLength(0);
    expect(mockPush).not.toHaveBeenCalled();
  }, 8000);

  it("saves a draft step on its own two seconds after typing, with no reload", async () => {
    const calls = stubFetchSequence([() => loadOk(READY), () => patchOk]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Lanjut" });
    fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
    expect(patchBodies()).toHaveLength(0);

    await waitFor(
      () => expect(document.querySelector(".edit-bar-autosave")?.textContent).toBe("Tersimpan"),
      { timeout: 4000 },
    );
    expect(calls).toEqual(["GET /api/v1/competitions/comp_1", "PATCH /api/v1/competitions/comp_1"]);
    expect(patchBodies()[0]?.title).toBe("Lomba Contoh Baru");
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("saves a draft step at once when the author leaves a field", async () => {
    const calls = stubFetchSequence([() => loadOk(READY), () => patchOk]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Lanjut" });
    const title = screen.getByLabelText(/^Judul/);
    fireEvent.change(title, { target: { value: "Lomba Contoh Baru" } });
    fireEvent.blur(title);

    await waitFor(() =>
      expect(calls).toEqual([
        "GET /api/v1/competitions/comp_1",
        "PATCH /api/v1/competitions/comp_1",
      ]),
    );
    expect(patchBodies()[0]?.title).toBe("Lomba Contoh Baru");
  });

  it("sends a guidebook link typed without http:// and shows the server's sentence, again on a later save", async () => {
    const refusal = () =>
      failedJson({
        error: { code: "competition_invalid_value", details: { fields: ["guidebookUrl"] } },
      });
    stubFetchSequence([() => loadOk(READY), refusal, refusal]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Lanjut" });
    const guidebook = screen.getByLabelText(/^Tautan buku panduan/);
    fireEvent.change(guidebook, { target: { value: "chat.example" } });
    fireEvent.blur(guidebook);

    await screen.findByText(
      "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.",
    );
    expect(patchBodies()).toHaveLength(1);
    expect(patchBodies()[0]?.guidebookUrl).toBe("chat.example");

    const title = screen.getByLabelText(/^Judul/);
    fireEvent.change(title, { target: { value: "Lomba Contoh Baru" } });
    fireEvent.blur(title);

    await waitFor(() => expect(patchBodies()).toHaveLength(2));
    expect(patchBodies()[1]?.guidebookUrl).toBe("chat.example");
  });

  it("saves a guidebook link with https:// when the author leaves the field", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk]);

    render(shellAt(1));

    await screen.findByRole("button", { name: "Lanjut" });
    const guidebook = screen.getByLabelText(/^Tautan buku panduan/);
    fireEvent.change(guidebook, { target: { value: "https://chat.example" } });
    fireEvent.blur(guidebook);

    await waitFor(
      () => expect(document.querySelector(".edit-bar-autosave")?.textContent).toBe("Tersimpan"),
      { timeout: 4000 },
    );
    expect(patchBodies()[0]?.guidebookUrl).toBe("https://chat.example");
    expect(
      screen.queryByText(
        "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.",
      ),
    ).toBeNull();
  });

  it("keeps step 1 and shows the server's sentence when Lanjut sends a guidebook link without http://", async () => {
    const refusal = () =>
      failedJson({
        error: { code: "competition_invalid_value", details: { fields: ["guidebookUrl"] } },
      });
    stubFetchSequence([() => loadOk(READY), refusal, refusal]);

    render(shellAt(1));

    fireEvent.change(await screen.findByLabelText(/^Tautan buku panduan/), {
      target: { value: "chat.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await screen.findByText(
      "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.",
    );
    expect(patchBodies().at(-1)?.guidebookUrl).toBe("chat.example");
    expect(mockPush).not.toHaveBeenCalled();
    expect(indicatorLine()).toBe(`Langkah 1 dari 5 · ${STEP_TITLES[1]}`);
  });

  it("moves on to step 2 when Lanjut sends a guidebook link with https://", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);

    render(shellAt(1));

    fireEvent.change(await screen.findByLabelText(/^Tautan buku panduan/), {
      target: { value: "https://chat.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=2`));
    expect(patchBodies()[0]?.guidebookUrl).toBe("https://chat.example");
    expect(
      screen.queryByText(
        "Tautan buku panduan harus berupa alamat lengkap yang diawali http:// atau https://, tanpa spasi.",
      ),
    ).toBeNull();
  });

  it("shows step 5 with its summary and its own bar", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(5));

    const publish = await screen.findByRole("button", { name: "Terbitkan" });
    await summaryReadsAreShown();
    expect(indicatorLine()).toBe("Langkah 5 dari 5 · Tinjau dan terbitkan");
    expect(sectionHeadings()).toEqual([
      STEP_TITLES[1],
      STEP_TITLES[2],
      STEP_TITLES[3],
      STEP_TITLES[4],
      "Bagian lain yang ikut tayang",
      "Pedoman lomba",
    ]);
    expect(fieldLabels()).toEqual([]);
    for (const text of [...Object.values(STEP_CHILD_TEXT), ALL_CHILDREN_TEXT]) {
      expect(screen.queryByText(text), text).toBeNull();
    }
    expect(publish.getAttribute("data-variant")).toBe("primary");
    expect(publish.hasAttribute("disabled")).toBe(false);
    const exit = screen.getByRole("link", { name: "Keluar" });
    expect(exit.getAttribute("href")).toBe(LIST_URL);
    expect(screen.getAllByRole("button", { name: "Kembali" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Lanjut" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Keluar" })).toBeNull();
    expect(readinessNote()).toBeNull();
    expect(screen.queryByText("Draf belum bisa diterbitkan.")).toBeNull();
  });

  it("shows the Pedoman lomba panel on step 5 of a draft", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(5));

    const heading = await screen.findByRole("heading", { level: 2, name: "Pedoman lomba" });
    const panel = heading.closest("section") as HTMLElement;
    expect(within(panel).queryAllByRole("listitem")).toHaveLength(0);
    expect(
      within(panel).getByRole("link", { name: "Baca panduan lengkap" }).getAttribute("href"),
    ).toBe("/panduan#pedoman");
  });

  describe("the sentence about an empty required field", () => {
    const MISSING_SENTENCE = "Ada isian wajib yang kosong.";
    const headerLine = () => document.querySelector(".tile-header-sub-line")?.textContent ?? "";

    it("names the empty required field in the header of a draft step", async () => {
      const incomplete = { ...COMPETITION, title: "" };
      stubFetchSequence([
        () => okJson({ competition: incomplete, publishReadiness: BLOCKED_BY_CHECKLIST }),
      ]);
      const draft = render(shellAt(1));
      await screen.findByRole("button", { name: "Lanjut" });

      expect(headerLine()).toContain(MISSING_SENTENCE);

      draft.unmount();
      stubFetchSequence([() => loadOk(READY)]);
      render(shellAt(1));
      await screen.findByRole("button", { name: "Lanjut" });

      expect(headerLine()).not.toContain(MISSING_SENTENCE);
    });

    it("names it in the header of step 1 when only the contact person is missing", async () => {
      const contactMissing = {
        canPublish: false,
        blockers: ["competition_organizer_contact_missing" as const],
      };
      stubFetchSequence([
        () => okJson({ competition: COMPETITION, publishReadiness: contactMissing }),
      ]);

      render(shellAt(1));

      await screen.findByRole("button", { name: "Lanjut" });
      expect(headerLine()).toContain(MISSING_SENTENCE);
    });

    it("names it in the header of a published lomba whose location is empty", async () => {
      const competition = { ...COMPETITION, status: "published", location: null };
      stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

      render(shellAt(2));

      await screen.findByRole("button", { name: "Simpan" });
      expect(headerLine()).toContain(
        "Perubahan yang memengaruhi peserta akan mengirim notifikasi.",
      );
      expect(headerLine()).toContain(MISSING_SENTENCE);
    });

    it("gives the step link of another step the same sentence as its title", async () => {
      const competition = { ...COMPETITION, location: null };
      stubFetchSequence([() => okJson({ competition, publishReadiness: BLOCKED_BY_CHECKLIST })]);

      render(shellAt(1));

      await screen.findByRole("button", { name: "Lanjut" });
      const link = screen.getByRole("link", { name: /Detail dan peserta/ });
      expect(link.getAttribute("title")).toBe(MISSING_SENTENCE);
    });
  });

  it("shows the Pedoman lomba panel on step 5 of a draft that cannot be published yet", async () => {
    const competition = { ...COMPETITION, category: null, mode: null };
    stubFetchSequence([() => okJson({ competition, publishReadiness: BLOCKED_BY_CHECKLIST })]);

    render(shellAt(5));

    expect(await screen.findByText("Draf belum bisa diterbitkan.")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Pedoman lomba" })).toBeTruthy();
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
        location: null,
      };
      stubFetchSequence([() => okJson({ competition, publishReadiness: BLOCKED_BY_CHECKLIST })]);

      render(shellAt(5));

      await screen.findByText("Draf belum bisa diterbitkan.");
      await summaryReadsAreShown();
      expect(barNote()).toBe("1 isian wajib belum diisi");
      expect(screen.getByRole("button", { name: "Terbitkan" }).hasAttribute("disabled")).toBe(true);
      expect(reasonLines()).toEqual(["Lengkapi Lokasi."]);
    });

    it("lists each reason on its own line and says only that it cannot be published when more than fields block it", async () => {
      const competition = { ...COMPETITION, location: null };
      stubFetchSequence([
        () =>
          okJson({
            competition,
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
      await summaryReadsAreShown();
      expect(barNote()).toBe("Belum bisa diterbitkan");
      expect(screen.getByRole("button", { name: "Terbitkan" }).hasAttribute("disabled")).toBe(true);
      expect(reasonLines()).toEqual([`${UNVERIFIED_REASON} Ajukan verifikasi`, "Lengkapi Lokasi."]);
      expect(screen.getByRole("link", { name: "Ajukan verifikasi" }).getAttribute("href")).toBe(
        "/institution/institusi-contoh/verification",
      );
      expect(screen.getByRole("link", { name: "Keluar" })).toBeTruthy();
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
    expect(indicatorLine()).toBe("Perubahan yang memengaruhi peserta akan mengirim notifikasi.");
    const links = [
      ...sectionNav().querySelectorAll<HTMLAnchorElement>(".competition-edit-nav-step"),
    ];
    // Numbered like a draft's steps, the number first.
    expect(links.map((link) => link.textContent)).toEqual([
      `1${STEP_TITLES[1]}`,
      `2${STEP_TITLES[2]}`,
      `3${STEP_TITLES[3]}`,
      `4${STEP_TITLES[4]}`,
    ]);
    links.forEach((link, index) => {
      const isCurrent = index === 1;
      expect(link.getAttribute("href")).toBe(`${EDIT_URL}?langkah=${index + 1}`);
      expect(link.getAttribute("aria-current")).toBe(isCurrent ? "page" : null);
      expect(link.className).toBe("competition-edit-nav-step");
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
    const back = screen.getByRole("button", { name: /^Kembali ke / });
    expect(back.getAttribute("data-variant")).toBe("plain");
    expect(back.getAttribute("data-size")).toBe("back");
    expect(back.textContent).toBe("");
    expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Lanjut" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Keluar" })).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("covers Lanjut with the transition screen until the next step arrives", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);

    const view = render(shellAt(1));

    fireEvent.click(await screen.findByRole("button", { name: "Lanjut" }));
    expect(transitionMessage("Menyimpan lomba…")).toBe(true);
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=2`));
    expect(transitionMessage("Menyimpan lomba…")).toBe(true);

    view.rerender(shellAt(2));

    await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
  });

  it.each(["Lanjut", "Simpan dan keluar"])(
    "keeps the user on the step when the request behind %s throws",
    async (action) => {
      const watcher = watchUnhandledRejections();
      try {
        stubFetchSequence([() => loadOk(READY), failingRequest]);

        render(shellAt(3));

        await screen.findByRole("button", { name: action });
        const later = new Date(COMPETITION.eventEndAt);
        later.setDate(later.getDate() + 3);
        fireEvent.change(await openDateField("Acara berakhir"), {
          target: { value: toLocalInput(later) },
        });
        fireEvent.click(screen.getByRole("button", { name: action }));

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
    // A draft with no location resumes at step 2.
    const competition = { ...COMPETITION, location: null };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(null));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`${EDIT_URL}?langkah=2`));
    expect(screen.getByLabelText("Memuat formulir lomba")).toBeTruthy();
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
    expect(screen.getByLabelText("Memuat formulir lomba")).toBeTruthy();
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
    expect(screen.getByLabelText("Memuat formulir lomba")).toBeTruthy();
    expect(document.querySelector("form")).toBeNull();
    expect(screen.queryByRole("button", { name: "Terbitkan" })).toBeNull();
  });

  it("drops an unsaved value of another step when the step changes", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);

    const view = render(shellAt(3));

    await screen.findByRole("button", { name: "Lanjut" });
    const later = new Date(COMPETITION.eventEndAt);
    later.setDate(later.getDate() + 3);
    fireEvent.change(await openDateField("Acara berakhir"), {
      target: { value: toLocalInput(later) },
    });

    view.rerender(shellAt(2));
    fireEvent.click(await screen.findByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=3`));
    expect(patchBodies()).toEqual([]);
  });

  it("keeps a value saved on one step when the reload after it is refused", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadFailed]);

    const view = render(shellAt(1));

    await screen.findByRole("button", { name: "Lanjut" });
    fireEvent.change(screen.getByLabelText(/Deskripsi/), { target: { value: "Deskripsi baru" } });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=2`));
    expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();

    view.rerender(shellAt(2));
    view.rerender(shellAt(1));

    expect((screen.getByLabelText(/Deskripsi/) as HTMLTextAreaElement).value).toBe(
      "Deskripsi baru",
    );
    expect(patchBodies()).toEqual([{ description: "Deskripsi baru" }]);
  });

  it("a year with five digits does not take the page down", async () => {
    stubFetchSequence([() => loadOk(READY)]);
    render(shellAt(3));
    await screen.findByRole("button", { name: "Lanjut" });
    const eventStart = new Date(COMPETITION.eventStartAt);
    eventStart.setHours(eventStart.getHours() + 2);
    fireEvent.change(await openDateField("Acara mulai"), {
      target: { value: toLocalInput(eventStart) },
    });

    fireEvent.change(await openDateField("Pendaftaran mulai"), {
      target: { value: "20266-03-10T17:00" },
    });

    const mistyped = screen.getByLabelText(/^Pendaftaran mulai/) as HTMLInputElement;
    expect(mistyped.value).toBe("20266-03-10T17:00");
    expect((await openDateField("Acara mulai")).value).toBe(toLocalInput(eventStart));
  });

  const YEAR_SENTENCE = "Periksa tahunnya. Isi tahun antara 2000 dan 2100.";
  const yearSentenceNaming = (name: string) =>
    `Periksa tahun pada ${name}. Isi tahun antara 2000 dan 2100.`;
  const fieldErrorOf = (input: HTMLInputElement) => {
    const errorId = `${input.id}-error`;
    const describedBy = input.getAttribute("aria-describedby")?.split(" ") ?? [];
    return describedBy.includes(errorId) ? document.getElementById(errorId)?.textContent : null;
  };

  it.each(["0202-03-10T17:00", "20266-03-10T17:00"])(
    "holds the save of an event start typed as %s until it is repaired",
    async (typed) => {
      stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);
      render(shellAt(3));
      await screen.findByRole("button", { name: "Lanjut" });
      const eventStart = await openDateField("Acara mulai");

      fireEvent.change(eventStart, { target: { value: typed } });
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      expect(await screen.findByText(yearSentenceNaming("Acara mulai"))).toBeTruthy();
      expect(fieldErrorOf(eventStart)).toBe(YEAR_SENTENCE);
      expect(eventStart.getAttribute("aria-invalid")).toBe("true");
      expect(eventStart.value).toBe(typed);
      expect(screen.queryByText(/Perbaiki urutan jadwal/)).toBeNull();
      expect(patchBodies()).toHaveLength(0);
      expect(mockPush).not.toHaveBeenCalled();

      const repaired = new Date(COMPETITION.eventStartAt);
      repaired.setHours(repaired.getHours() + 2);
      fireEvent.change(eventStart, { target: { value: toLocalInput(repaired) } });
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=4`));
      expect(patchBodies()).toEqual([{ eventStartAt: minuteDate(repaired.toISOString()) }]);
    },
  );

  it.each(["Pendaftaran mulai", "Acara berakhir"])(
    "shows the year sentence under %s and no order sentence",
    async (label) => {
      stubFetchSequence([() => loadOk(READY)]);
      render(shellAt(3));
      await screen.findByRole("button", { name: "Lanjut" });
      const field = await openDateField(label);

      fireEvent.change(field, { target: { value: "20266-03-10T17:00" } });

      expect(fieldErrorOf(field)).toBe(YEAR_SENTENCE);
      expect(fieldErrorOf(await openDateField("Acara mulai"))).toBeNull();
    },
  );

  const storedMistypedYear = () =>
    okJson({
      competition: { ...COMPETITION, registrationStartAt: "0202-12-01T02:00:00.000Z" },
      publishReadiness: READY,
    });

  it("names the date with a mistyped year among the reasons publishing is blocked", async () => {
    stubFetchSequence([storedMistypedYear]);

    render(shellAt(5));

    expect(await screen.findAllByText(yearSentenceNaming("Pendaftaran mulai"))).not.toHaveLength(0);
    expect(screen.queryByText(/Perbaiki urutan jadwal/)).toBeNull();
    expect(publishButton().hasAttribute("disabled")).toBe(true);
  });

  it("saves a new title of a draft that stores a mistyped year and still cannot publish it", async () => {
    stubFetchSequence([storedMistypedYear, () => patchOk, storedMistypedYear]);
    const view = render(shellAt(1));
    await screen.findByRole("button", { name: "Lanjut" });

    fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });

    await waitFor(() => expect(patchBodies()).toEqual([{ title: "Lomba Contoh Baru" }]), {
      timeout: 4000,
    });
    view.rerender(shellAt(5));
    expect(await screen.findAllByText(yearSentenceNaming("Pendaftaran mulai"))).not.toHaveLength(0);
    expect(publishButton().hasAttribute("disabled")).toBe(true);
  }, 8000);

  // A date differs from the saved one on step 1 only when the page moved there while the save of
  // its repair was still unanswered and the read after that save has not answered either.
  it("does not save on its own while a changed date has a mistyped year", async () => {
    let answerSave: (response: Response) => void = () => {};
    const unansweredSave = new Promise<Response>((resolve) => {
      answerSave = resolve;
    });
    const unansweredRead = new Promise<Response>(() => {});
    stubFetchSequence([
      storedMistypedYear,
      () => unansweredSave as unknown as Response,
      () => unansweredRead as unknown as Response,
    ]);
    const view = render(shellAt(3));
    await screen.findByRole("button", { name: "Lanjut" });
    const repaired = toLocalInput(new Date(COMPETITION.registrationStartAt));
    fireEvent.change(await openDateField("Pendaftaran mulai"), { target: { value: repaired } });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));
    await waitFor(() => expect(patchBodies()).toHaveLength(1));

    view.rerender(shellAt(1));
    answerSave(patchOk);
    await new Promise((resolve) => setTimeout(resolve, 2500));

    expect(patchBodies()).toHaveLength(1);
    // A skipped autosave says nothing, where a refused save would raise the year sentence.
    expect(screen.queryByText(yearSentenceNaming("Pendaftaran mulai"))).toBeNull();
  }, 8000);

  it("saves a title beside a stored odd year of a published competition and holds a new one", async () => {
    const competition = {
      ...COMPETITION,
      status: "published",
      eventEndAt: "2206-03-10T10:00:00.000Z",
    };
    const loadPublished = () => okJson({ competition, publishReadiness: READY });
    stubFetchSequence([loadPublished, () => patchOk, loadPublished]);
    mountWithLinimasa();
    await screen.findByRole("button", { name: "Simpan" });
    const eventEnd = await openDateField("Acara berakhir");
    const storedEventEnd = eventEnd.value;

    fireEvent.change(screen.getByLabelText(/^Judul/), { target: { value: "Lomba Contoh Baru" } });
    fireEvent.click(saveButton());

    expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
    expect(patchBodies()).toEqual([{ title: "Lomba Contoh Baru" }]);
    expect(screen.queryByText(yearSentenceNaming("Acara berakhir"))).toBeNull();
    const eventEndAfterSave = await screen.findByLabelText(/^Acara berakhir/);
    expect(eventEndAfterSave.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText(YEAR_SENTENCE)).toBeNull();

    fireEvent.change(eventEndAfterSave, {
      target: { value: storedEventEnd.replace("2206", "2207") },
    });
    fireEvent.click(saveButton());

    expect(await screen.findAllByText(yearSentenceNaming("Acara berakhir"))).not.toHaveLength(0);
    expect(fieldErrorOf(eventEndAfterSave as HTMLInputElement)).toBe(YEAR_SENTENCE);
    expect(patchBodies()).toHaveLength(1);
  });

  it("a stored year with three digits opens and can be repaired", async () => {
    const competition = { ...COMPETITION, registrationStartAt: "0202-12-01T02:00:00.000Z" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);
    render(shellAt(3));
    await screen.findByRole("button", { name: "Lanjut" });

    const registrationStart = await openDateField("Pendaftaran mulai");

    expect(registrationStart.value).toMatch(/^0202-12-01T\d{2}:\d{2}$/);
    const repaired = toLocalInput(new Date(COMPETITION.registrationStartAt));
    fireEvent.change(registrationStart, { target: { value: repaired } });
    expect(registrationStart.value).toBe(repaired);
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
      registrationStartAt: "2026-12-01T02:00:00.000Z",
      allowCancellation: true,
      cancellationCutoffDays: 3,
    };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("link", { name: "Keluar" });
    const editLabels = [
      "Edit informasi dasar",
      "Edit detail dan peserta",
      "Edit jadwal",
      "Edit pembayaran dan pembatalan",
    ];
    editLabels.forEach((label, index) => {
      const link = screen.getByRole("link", { name: label });
      expect(link.getAttribute("href")).toBe(`${EDIT_URL}?langkah=${index + 1}`);
      expect(link.getAttribute("data-variant")).toBe("outline");
      expect(link.getAttribute("data-size")).toBe("md");
    });
    expect(summaryValue("Judul")).toBe(COMPETITION.title);
    expect(summaryValue("Deskripsi")).toBe("a".repeat(250));
    expect(summaryValue("Slug")).toBe(COMPETITION.slug);
    await waitFor(() => expect(summaryTerms()).not.toContain("Cabang lomba"));
    expect(summaryValue("Pendaftaran mulai")).toBe("1 Des 2026, 09.00 WIB");
    expect(summaryValue("Pembatalan oleh peserta")).toBe("Diizinkan");
    expect(summaryValue("Batas pembatalan")).toBe("3 hari sebelum acara mulai");
    expect(summaryTerms()).toEqual([
      "Judul",
      "Deskripsi",
      "Slug",
      "Buku panduan",
      "Kontak panitia",
      "Lokasi",
      "Deskripsi",
      "Pendaftaran ditutup",
      "Batas pengumpulan karya",
      "Pengumuman hasil",
      "Individu atau tim",
      "Audiens",
      "Topik",
      "Minimum peserta",
      "Biaya pendaftaran",
      "Tautan grup",
      "Pendaftaran mulai",
      "Acara mulai",
      "Acara berakhir",
      "Pembatalan oleh peserta",
      "Batas pembatalan",
    ]);
  });

  it("sums up the city of an offline draft and the guidebook link on step 5", async () => {
    const competition = {
      ...COMPETITION,
      location: "offline",
      locationCity: "Bandung",
      guidebookUrl: "https://example.com/panduan.pdf",
    };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("link", { name: "Keluar" });
    await waitFor(() => expect(summaryTerms()).not.toContain("Cabang lomba"));
    expect(summaryValue("Kota")).toBe("Bandung");
    expect(summaryValue("Buku panduan")).toBe("https://example.com/panduan.pdf");
    expect(summaryTerms().indexOf("Kota")).toBe(summaryTerms().indexOf("Lokasi") + 1);
  });

  it("shows the whole description in its row", async () => {
    const competition = { ...COMPETITION, description: "Baris satu\nBaris dua" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("button", { name: "Terbitkan" });
    expect(summaryValue("Deskripsi")).toBe("Baris satu\nBaris dua");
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
      expect(more.getAttribute("data-variant")).toBe("link");
      expect(more.querySelector("span")?.lastElementChild?.classList.contains("ui-icon")).toBe(
        true,
      );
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

  it("marks an empty description as not filled and not required", async () => {
    const competition = { ...COMPETITION, description: "" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("link", { name: "Keluar" });
    expect(summaryValue("Deskripsi")).toBe("Belum diisi");
    const [descriptionTerm] = stepSummaryTerms().filter((term) => term.textContent === "Deskripsi");
    const descriptionValue = descriptionTerm?.nextElementSibling?.querySelector(".summary-missing");
    expect(descriptionValue?.hasAttribute("data-required")).toBe(false);
    expect(screen.queryByRole("button", { name: "Lihat selengkapnya" })).toBeNull();
  });

  it("marks Deskripsi optional on the edit form", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(1));

    const textarea = (await screen.findByLabelText(/Deskripsi/)) as HTMLTextAreaElement;
    expect(textarea.required).toBe(false);
    expect(textarea.closest("label")?.textContent).toContain("(opsional)");
  });

  it("an empty description leaves step 1 without a missing dot and out of the publish note", async () => {
    const competition = { ...COMPETITION, description: "" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    render(shellAt(5));

    await screen.findByRole("button", { name: "Terbitkan" });
    expect(screen.queryByLabelText("ada isian wajib yang kosong")).toBeNull();
    expect(screen.queryByText(/Lengkapi.*Deskripsi/)).toBeNull();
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

    expect(transitionMessage("Membuka bagian lomba…")).toBe(true);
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
      fireEvent.click(screen.getByRole("button", { name: /^Kembali ke / }));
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

  it("holds the event start of a draft to the registration start", async () => {
    stubFetchSequence([() => okJson({ competition: COMPETITION, publishReadiness: READY })]);

    render(shellAt(3));

    await screen.findByRole("button", { name: "Lanjut" });
    const registrationStart = (await openDateField("Pendaftaran mulai")).value;
    const eventStartFloor = (await openDateField("Acara mulai")).min;

    expect(eventStartFloor).toBe(registrationStart);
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
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Izinkan peserta membatalkan pendaftaran sendiri" }),
    );
    fireEvent.submit(document.querySelector("form")!);

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=5`));
    expect(patchBodies()).toHaveLength(1);
  });

  it("publishes from step 5 and opens the management page", async () => {
    const calls = stubFetchSequence([() => loadOk(READY), () => okJson({})]);

    render(shellAt(5));

    fireEvent.click(await openedPublishButton());

    expect(await screen.findByText("Lomba diterbitkan.")).toBeTruthy();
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

  it("keeps only the competition-wide fields in the form", async () => {
    stubFetchSequence([() => loadOk(READY), () => patchOk, () => loadOk(READY)]);
    const labelsOf = (labels: readonly string[]) =>
      labels.map((label) => screen.queryByLabelText(new RegExp(`^${label}`)));

    const view = render(shellAt(2));

    await screen.findByRole("button", { name: "Lanjut" });
    expect(sectionHeadings()).toContain("Lokasi");
    expect(
      labelsOf(["Mode", "Min\\. anggota tim", "Maks\\. anggota tim", "Minimum pendaftaran"]),
    ).toEqual([null, null, null, null]);

    view.rerender(shellAt(3));

    await screen.findByRole("button", { name: "Lanjut" });
    expect(labelsOf(["Pendaftaran berakhir", "Pengumuman hasil"])).toEqual([null, null]);
    expect(screen.getByRole("heading", { level: 2, name: "Linimasa" })).toBeTruthy();
    const later = new Date(COMPETITION.eventEndAt);
    later.setDate(later.getDate() + 3);
    fireEvent.change(await openDateField("Acara berakhir"), {
      target: { value: toLocalInput(later) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

    await waitFor(() => expect(patchBodies()).toHaveLength(1));
    expect(Object.keys(patchBodies()[0] ?? {})).toEqual(["eventEndAt"]);
  });

  it("publishes a free draft with the consent flag false", async () => {
    stubFetchSequence([() => loadOk(READY), () => okJson({})]);

    render(shellAt(5));

    fireEvent.click(await openedPublishButton());

    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    const publishes = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");
    const [url, init] = publishes[0] ?? [];
    const headers = new Headers(init?.headers);
    expect({
      count: publishes.length,
      url,
      expectedUser: headers.get("X-Expected-User-Id"),
      contentType: headers.get("content-type"),
      body: init?.body,
    }).toEqual({
      count: 1,
      url: "/api/v1/institutions/institusi-contoh/competitions/comp_1/publish",
      expectedUser: "org_1",
      contentType: "application/json",
      body: '{"feeDisclosureAcknowledged":false,"seenLastEditedAt":null}',
    });
  });

  it("sums up the cabang on step 5", async () => {
    const [firstCabang] = CATEGORIES_FREE.categories;
    stubFetchSequence([() => loadOk(READY)], {
      categories: [
        { ...firstCabang, id: "cat_2", position: 1, title: "Fisika" },
        { ...firstCabang, id: "cat_1", position: 0, title: "Biologi" },
      ],
      locked: false,
    });

    render(shellAt(5));

    await screen.findByRole("link", { name: "Keluar" });
    await waitFor(() => expect(summaryValue("Cabang lomba")).toBe("Biologi, Fisika"));
    expect(summaryTerms()).not.toContain("Mode");
    expect(summaryTerms()).not.toContain("Minimum pendaftaran");
  });

  const cabangBlocks = () => [...document.querySelectorAll<HTMLElement>(".cabang-summary")];
  const cabangRows = (block: HTMLElement | undefined) =>
    [...(block?.querySelectorAll("dt") ?? [])].map((term) => [
      term.textContent,
      term.nextElementSibling?.textContent?.replace(/\u00a0/g, " "),
    ]);

  it("shows every value of the only cabang on step 5", async () => {
    const [firstCabang] = CATEGORIES_FREE.categories;
    stubFetchSequence([() => loadOk(READY)], {
      categories: [
        {
          ...firstCabang,
          title: "Biologi",
          mode: "team",
          minTeamSize: 2,
          maxTeamSize: 5,
          audience: ["mahasiswa"],
          feeState: "stated",
          feeWaves: [
            { amount: 50000, endsOn: "2027-02-01" },
            { amount: 75000, endsOn: null },
          ],
          description: "Uraian cabang",
          minimumParticipantEntries: 12,
          groupLinks: [{ url: "https://chat.whatsapp.com/A", description: "Grup WhatsApp" }],
        },
      ],
      locked: false,
    });

    render(shellAt(5));

    await waitFor(() => expect(cabangBlocks()).toHaveLength(1));
    const [block] = cabangBlocks();
    expect(block?.querySelector("h3")?.textContent).toBe("Biologi");
    expect(cabangRows(block)).toEqual([
      ["Deskripsi", "Uraian cabang"],
      ["Pendaftaran ditutup", "10 Mar 2027, 23.59 WIB"],
      ["Batas pengumpulan karya", "24 Mar 2027, 23.59 WIB"],
      ["Pengumuman hasil", "27 Mar 2027, 23.59 WIB"],
      ["Individu atau tim", "Tim"],
      ["Anggota tim minimum", "2"],
      ["Anggota tim maksimum", "5"],
      ["Audiens", "Mahasiswa"],
      ["Topik", "Hackathon"],
      ["Minimum peserta", "12"],
      [
        "Biaya pendaftaran",
        "Rp 50.000 sampai 1 Februari 2027\nRp 75.000 sampai pendaftaran ditutup",
      ],
      ["Tautan grup", "Grup WhatsApp: https://chat.whatsapp.com/A"],
    ]);
  });

  it.each([
    { date: "202-12-02", shown: /^202-12-02$/ },
    { date: "0202-12-02", shown: / WIB$/ },
  ])("step 5 opens with a cabang date of the year 202", async ({ date, shown }) => {
    const [firstCabang] = CATEGORIES_FREE.categories;
    stubFetchSequence([() => loadOk(READY)], {
      categories: [{ ...firstCabang, resultAnnouncement: { date, time: null } }],
      locked: false,
    });

    render(shellAt(5));

    await waitFor(() => expect(cabangBlocks()).toHaveLength(1));
    const results = cabangRows(cabangBlocks()[0]).find(([term]) => term === "Pengumuman hasil");
    expect(results?.[1]).toMatch(shown);
  });

  it("shows two cabang on step 5 in the order of their positions", async () => {
    const [firstCabang] = CATEGORIES_FREE.categories;
    stubFetchSequence([() => loadOk(READY)], {
      categories: [
        { ...firstCabang, id: "cat_2", position: 1, title: "" },
        { ...firstCabang, id: "cat_1", position: 0, title: "Biologi" },
      ],
      locked: false,
    });

    render(shellAt(5));

    await waitFor(() => expect(cabangBlocks()).toHaveLength(2));
    const headings = cabangBlocks().map((block) => block.querySelector("h3")?.textContent);
    expect(headings).toEqual(["Biologi", "Cabang 2"]);
  });

  it("links the parts step 5 does not show to where they are edited", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    render(shellAt(5));

    const heading = await screen.findByRole("heading", {
      level: 2,
      name: "Bagian lain yang ikut tayang",
    });
    const section = heading.closest("section") as HTMLElement;
    expect(
      within(section).getByText("Buka setiap bagian untuk memeriksa isinya sebelum menerbitkan."),
    ).toBeTruthy();
    const links = within(section)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]);
    expect(links).toEqual([
      ["Poster lomba", `${EDIT_URL}?langkah=1#dokumen-kompetisi`],
      ["Hadiah", `${EDIT_URL}?langkah=2#cabang-lomba`],
      ["Kelayakan", `${EDIT_URL}?langkah=2#kelayakan`],
      ["Dokumen peserta", `${EDIT_URL}?langkah=2#dokumen-peserta`],
      ["Linimasa", `${EDIT_URL}?langkah=3#tahapan`],
      ["Biaya pendaftaran", `${EDIT_URL}?langkah=4#biaya-pendaftaran`],
    ]);
  });

  describe("with the real parts", () => {
    const COMPETITION_URL = "/api/v1/competitions/comp_1";
    const PUBLISHED = { ...COMPETITION, status: "published" };
    const ARCHIVED = { ...COMPETITION, status: "archived" };
    const FIRST_TOPIC = "Hackathon";
    const FEE_RULE = {
      id: "rule_1",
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
    const PAID_CABANG = {
      categories: [
        {
          ...CATEGORIES_FREE.categories[0],
          feeState: "stated",
          feeWaves: [{ amount: 150_000, endsOn: null }],
        },
      ],
      locked: false,
    };
    const PRIZE_TITLE_REASON =
      "Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki judul.";
    const PRIZE_SERVER_REASON = "Periksa data hadiah lalu coba lagi.";
    const ROUND_TITLE_REASON =
      "Periksa data tahapan lalu coba lagi. Setiap tahapan wajib memiliki judul.";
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
      [`GET ${COMPETITION_URL}/prizes?categoryId=cat_1`]: [
        () =>
          okJson({ prizes: [], locked: (competition as { status: string }).status !== "draft" }),
      ],
      [`GET ${COMPETITION_URL}/fee`]: [() => okJson(PAID_FEE)],
      [`GET ${COMPETITION_URL}/categories`]: [() => okJson(PAID_CABANG)],
      [`PUT ${COMPETITION_URL}/topics`]: [() => okJson({})],
      [`PUT ${COMPETITION_URL}/eligibility`]: [() => okJson({})],
      [`PUT ${COMPETITION_URL}/rounds`]: [() => okJson({})],
      [`PUT ${COMPETITION_URL}/prizes`]: [() => okJson({})],
      [`PATCH ${COMPETITION_URL}/fee`]: [() => okJson({ ok: true })],
    });

    // The prize list of a cabang is read through the cabang it belongs to.
    const readPathOf = (key: string): string =>
      key === "prizes" ? "prizes?categoryId=cat_1" : key;

    const refusedWith = (code: string): Response =>
      new Response(JSON.stringify({ error: { code } }), { status: 400 });

    const writeKeys = (calls: RecordedCall[]) =>
      calls.filter(({ key }) => !key.startsWith("GET ")).map(({ key }) => key);

    const realParts = () => ({
      1: <CompetitionTopicsEditor competitionId="comp_1" expectedUserId="org_1" />,
      2: <CompetitionEligibilityEditor competitionId="comp_1" expectedUserId="org_1" />,
      3: <CompetitionRoundsEditor competitionId="comp_1" expectedUserId="org_1" />,
      4: (
        <>
          <CompetitionPrizesEditor
            competitionId="comp_1"
            expectedUserId="org_1"
            categoryId="cat_1"
            categoryTitle="Biologi"
          />
          <CompetitionFeeSection competitionId="comp_1" expectedUserId="org_1" />
        </>
      ),
    });

    const shellWithPartsAt = (step: 1 | 2 | 3 | 4 | 5) => (
      <UIPrimitivesProvider>
        <PageTransitionProvider>
          <InstitutionCompetitionEditShell
            institutionSlug="institusi-contoh"
            competitionId="comp_1"
            expectedUserId="org_1"
            initialPublishReadiness={{ canPublish: true, blockers: [] }}
            step={step}
            stepChildren={realParts()}
          />
        </PageTransitionProvider>
      </UIPrimitivesProvider>
    );

    const inputValue = (label: string) =>
      (screen.getByLabelText((content) => withoutMarker(content) === label) as HTMLInputElement)
        .value;

    const allowCancellation = () => {
      fireEvent.click(
        screen.getByRole("checkbox", { name: "Izinkan peserta membatalkan pendaftaran sendiri" }),
      );
    };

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

    const changeFeeWindow = async () => {
      fireEvent.change(
        await screen.findByLabelText(/^Batas waktu pembayaran(?: \* \(wajib\)| \(opsional\))?$/),
        {
          target: { value: "5" },
        },
      );
    };

    const expectStepBarIdle = () => {
      for (const name of ["Lanjut", "Keluar"]) {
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
      allowCancellation();
      await addPrizeTitled("Medali");
      await changeFeeWindow();
      fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=5`));
      expect(writeKeys(calls)).toEqual([
        `PATCH ${COMPETITION_URL}`,
        `PUT ${COMPETITION_URL}/prizes`,
        `PATCH ${COMPETITION_URL}/fee`,
      ]);
      for (const call of calls.filter(({ key }) => !key.startsWith("GET "))) {
        expect(call.expectedUserId, call.key).toBe("org_1");
      }
      expect(calls.find(({ key }) => key === `PUT ${COMPETITION_URL}/prizes`)?.body).toEqual({
        categoryId: "cat_1",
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
      expect(calls.find(({ key }) => key === `PATCH ${COMPETITION_URL}/fee`)?.body).toEqual({
        paymentWindowDays: 5,
      });
      expect(screen.getAllByText("Perubahan tersimpan.")).toHaveLength(1);
      for (const message of REMOVED_PART_SUCCESS_MESSAGES) {
        expect(screen.queryByText(message), message).toBeNull();
      }
    });

    it.each(["Lanjut", "Keluar"])(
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
        allowCancellation();
        await addPrizeTitled("Medali");
        await changeFeeWindow();
        fireEvent.click(screen.getByRole("button", { name: action }));

        expect(
          await screen.findByText(`Hadiah cabang Biologi belum tersimpan. ${PRIZE_SERVER_REASON}`),
        ).toBeTruthy();
        await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
        expect(writeKeys(calls)).not.toContain(`PATCH ${COMPETITION_URL}/fee`);
        expect(mockPush).not.toHaveBeenCalled();
        expect(screen.queryByText("Perubahan tersimpan.")).toBeNull();
        expect(inputValue("Nama hadiah")).toBe("Medali");
        expect(inputValue("Batas waktu pembayaran")).toBe("5");
        expectStepBarIdle();
        const patchIndex = calls.findIndex(({ key }) => key === `PATCH ${COMPETITION_URL}`);
        expect(patchIndex).toBeGreaterThanOrEqual(0);
        const readsAfterPatch = calls
          .slice(patchIndex + 1)
          .filter(
            ({ key }) =>
              key === `GET ${COMPETITION_URL}` ||
              key === `GET ${COMPETITION_URL}/prizes?categoryId=cat_1`,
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
      allowCancellation();
      await addPrizeTitled("Medali");
      await changeFeeWindow();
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

    it.each(["Lanjut", "Keluar"])(
      "sends the payment window corrected while it saved, when %s is pressed during that save",
      async (action) => {
        let releaseFirstSave: (response: Response) => void = () => {};
        const firstSave = new Promise<Response>((resolve) => {
          releaseFirstSave = resolve;
        });
        const calls = stubFetchRoutes({
          ...partRoutes(),
          [`GET ${COMPETITION_URL}/fee`]: [
            () => okJson({ ...PAID_FEE, pricing: { ...PAID_FEE.pricing, paymentWindowDays: 7 } }),
          ],
          [`PATCH ${COMPETITION_URL}/fee`]: [() => firstSave, () => okJson({ ok: true })],
        });
        const windowsSent = () =>
          calls.filter(({ key }) => key === `PATCH ${COMPETITION_URL}/fee`).map(({ body }) => body);
        let windowsSentBeforeMoving: unknown[] = [];
        mockPush.mockImplementationOnce(() => {
          windowsSentBeforeMoving = windowsSent();
        });

        render(shellWithPartsAt(4));
        const windowInput = await screen.findByLabelText(
          /^Batas waktu pembayaran(?: \* \(wajib\)| \(opsional\))?$/,
        );
        fireEvent.change(windowInput, { target: { value: "8" } });
        fireEvent.blur(windowInput);
        await waitFor(() => expect(windowsSent()).toHaveLength(1));
        fireEvent.change(windowInput, { target: { value: "7" } });
        fireEvent.click(screen.getByRole("button", { name: action }));
        releaseFirstSave(okJson({ ok: true }));

        await waitFor(() => expect(mockPush).toHaveBeenCalled());
        expect(windowsSentBeforeMoving).toEqual([
          { paymentWindowDays: 8 },
          { paymentWindowDays: 7 },
        ]);
      },
    );

    it("sends only the payment window for a staff member", async () => {
      const calls = stubFetchRoutes({
        ...partRoutes(),
        [`PATCH ${COMPETITION_URL}/fee`]: [() => okJson({ ok: true })],
      });

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Lanjut" });
      const windowInput = await screen.findByLabelText(
        /^Batas waktu pembayaran(?: \* \(wajib\)| \(opsional\))?$/,
      );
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
        [`GET ${COMPETITION_URL}/categories`]: [() => okJson(CATEGORIES_FREE)],
      });

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Lanjut" });
      expect(
        await screen.findByText(
          "Lomba ini gratis. Biaya pendaftaran diatur di bagian Detail dan peserta.",
        ),
      ).toBeTruthy();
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

      fireEvent.click(await addStageButton());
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

      await addStageButton();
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

        fireEvent.click(await openedPublishButton());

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
          "Hadiah cabang Biologi belum tersimpan. Gagal menyimpan hadiah karena gangguan koneksi.",
        ),
      ).toBeTruthy();
      await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
      expect(mockPush).not.toHaveBeenCalled();
      expect(inputValue("Nama hadiah")).toBe("Medali");
    });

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
              stepChildren={realParts()}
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
        refusal: `Hadiah cabang Biologi belum tersimpan. ${PRIZE_TITLE_REASON}`,
        partWrite: `PUT ${COMPETITION_URL}/prizes`,
        blankBody: { categoryId: "cat_1", prizes: [] },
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
        refusal: `Hadiah cabang Biologi belum tersimpan. ${PRIZE_TITLE_REASON}`,
        partWrite: `PUT ${COMPETITION_URL}/prizes`,
        blankBody: { categoryId: "cat_1", prizes: [] },
      },
      {
        row: "a round with only a description",
        step: 3 as const,
        addRow: ADD_STAGE_NAME,
        // A suggested stage comes with its name, so the name is cleared first.
        type: () => {
          fireEvent.change(
            screen.getByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/),
            { target: { value: "" } },
          );
          fireEvent.change(screen.getByLabelText(/^Deskripsi(?: \* \(wajib\)| \(opsional\))?$/), {
            target: { value: "Babak awal" },
          });
        },
        typedIsKept: () => inputValue("Deskripsi") === "Babak awal",
        // A stage added in a gap starts halfway between its neighbours, so its start is cleared too.
        clear: () => {
          fireEvent.change(screen.getByLabelText(/^Deskripsi(?: \* \(wajib\)| \(opsional\))?$/), {
            target: { value: "" },
          });
          fireEvent.change(screen.getByLabelText(/^Mulai$/), { target: { value: "" } });
        },
        refusal: `Tahapan & linimasa belum tersimpan. ${ROUND_TITLE_REASON}`,
        partWrite: `PUT ${COMPETITION_URL}/rounds`,
        blankBody: { rounds: [] },
      },
    ])(
      "refuses a typed round or prize with no title and sends nothing ($row)",
      async ({ step, addRow, type, typedIsKept, clear, refusal, partWrite, blankBody }) => {
        const calls = stubFetchRoutes(partRoutes());

        render(shellWithPartsAt(step));

        const [addControl] = await screen.findAllByRole("button", { name: addRow });
        fireEvent.click(addControl!);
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
          "Hadiah cabang Biologi belum tersimpan. Periksa data hadiah lalu coba lagi. Setiap hadiah wajib memiliki nominal tunai atau sertifikat.",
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
        [`PATCH ${COMPETITION_URL}/fee`]: [() => heldFee],
      });

      render(shellWithPartsAt(4));

      await screen.findByRole("button", { name: "Simpan" });
      await changeFeeWindow();
      fireEvent.click(saveButton());

      await waitFor(() => expect(writeKeys(calls)).toContain(`PATCH ${COMPETITION_URL}/fee`));
      fireEvent.submit(document.querySelector(".competition-edit-form")!);
      fireEvent.click(saveButton());

      releaseFee(okJson({}));

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
      const writes = writeKeys(calls);
      expect(writes.filter((key) => key === `PATCH ${COMPETITION_URL}`).length).toBeLessThan(2);
      expect(writes.filter((key) => key === `PATCH ${COMPETITION_URL}/fee`)).toHaveLength(1);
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
      fireEvent.click(screen.getByRole("button", { name: /^Kembali ke / }));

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
      fireEvent.click(screen.getByRole("button", { name: /^Kembali ke / }));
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

      expect(await screen.findByText(/^Hadiah cabang Biologi belum tersimpan\./)).toBeTruthy();
      await waitFor(() => expect(document.querySelector(".page-transition")).toBeNull());
      clickPreviousStepArrow();
      const dialog = await screen.findByRole("alertdialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Buang perubahan" }));
      expect(mockPush).toHaveBeenCalledWith(`${EDIT_URL}?langkah=3`);

      view.rerender(shellWithPartsAt(3));
      view.rerender(shellWithPartsAt(4));

      const cancellation = screen.getByRole("checkbox", {
        name: "Izinkan peserta membatalkan pendaftaran sendiri",
      }) as HTMLInputElement;
      expect(cancellation.checked).toBe(true);
      expect(patchWrites()).toHaveLength(1);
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

      // A stage added in a gap starts halfway between its neighbours, so its start is cleared to
      // leave it blank.
      fireEvent.click(await addStageButton());
      fireEvent.change(screen.getByLabelText(/^Mulai$/), { target: { value: "" } });
      await openStage("Penyisihan");
      fireEvent.change(screen.getByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/), {
        target: { value: "Penyisihan Daring" },
      });
      fireEvent.click(saveButton());

      expect(await screen.findByText("Perubahan tersimpan.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Tahapan baru/ })).toBeNull();
      await openStage("Penyisihan Daring");
      expect(
        (
          screen.getAllByLabelText(
            /^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/,
          ) as HTMLInputElement[]
        ).map((input) => input.value),
      ).toEqual(["Penyisihan Daring"]);
      await waitFor(() => expect(unloadIsPrevented()).toBe(false));
      fireEvent.click(screen.getByRole("button", { name: /^Kembali ke / }));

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
        [`GET ${COMPETITION_URL}/prizes?categoryId=cat_1`]: [
          () => okJson({ prizes: [storedPrize], locked: false }),
          () => new Response(null, { status: 500 }),
        ],
        [`PATCH ${COMPETITION_URL}/fee`]: [() => refusedWith("competition_invalid_value")],
      });

      render(shellWithPartsAt(4));

      const [storedTitle] = await screen.findAllByLabelText(
        /^Nama hadiah(?: \* \(wajib\)| \(opsional\))?$/,
      );
      fireEvent.click(screen.getByRole("button", { name: "Tambah hadiah" }));
      fireEvent.change(storedTitle!, { target: { value: "Medali Emas" } });
      await changeFeeWindow();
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
        [`GET ${COMPETITION_URL}/prizes?categoryId=cat_1`]: [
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

      // The lock reason itself sits in the ⓘ beside Hadiah, which this bare editor has no row for.
      await screen.findByText("Medali");
      expect(screen.getByText("Medali")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Tambah hadiah" })).toBeNull();
      expect(screen.queryByLabelText(/^Nama hadiah/)).toBeNull();
      fireEvent.click(saveButton());
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(writeKeys(calls)).not.toContain(`PUT ${COMPETITION_URL}/prizes`);
    });

    it("keeps Simpan off while a prize amount is under its floor and sends nothing", async () => {
      const storedPrize = {
        id: "prize_1",
        rankLabel: "Juara 1",
        title: "Medali",
        cashAmount: "100000.00",
        isCertificate: false,
        description: null,
        sortOrder: 0,
      };
      const calls = stubFetchRoutes({
        ...partRoutes(PUBLISHED),
        [`GET ${COMPETITION_URL}/prizes?categoryId=cat_1`]: [
          () => okJson({ prizes: [storedPrize], locked: true, correctionsOnly: true }),
        ],
        [`PUT ${COMPETITION_URL}/prizes`]: [
          () => okJson({ prizes: [{ ...storedPrize, cashAmount: "150000.00" }] }),
        ],
      });
      const prizePuts = () => calls.filter(({ key }) => key === `PUT ${COMPETITION_URL}/prizes`);
      const floorSentence =
        `Nominal hadiah tidak bisa lebih kecil dari ${formatRupiah(100_000, "IDR")}.`.replace(
          /\s/g,
          " ",
        );

      render(shellWithPartsAt(4));
      const amount = await screen.findByLabelText(/^Nominal tunai \(Rp\)/);
      fireEvent.change(amount, { target: { value: "50000" } });

      expect(await screen.findByText(floorSentence)).toBeTruthy();
      expect(saveButton().hasAttribute("disabled")).toBe(true);
      fireEvent.click(saveButton());
      fireEvent.submit(document.querySelector("form")!);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(writeKeys(calls)).not.toContain(`PUT ${COMPETITION_URL}/prizes`);

      fireEvent.change(amount, { target: { value: "150000" } });
      await waitFor(() => expect(saveButton().hasAttribute("disabled")).toBe(false));
      fireEvent.click(saveButton());

      await waitFor(() => expect(prizePuts()).toHaveLength(1));
      expect(prizePuts()[0]!.body).toEqual({
        categoryId: "cat_1",
        prizes: [
          {
            id: "prize_1",
            rankLabel: "Juara 1",
            title: "Medali",
            cashAmount: 150000,
            isCertificate: false,
            description: null,
          },
        ],
      });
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
          [`GET ${COMPETITION_URL}/${readPathOf(key)}`]: [
            () => new Response(null, { status: 500 }),
          ],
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
          const eventEnd = new Date(PUBLISHED.eventEndAt);
          eventEnd.setDate(eventEnd.getDate() + 1);
          eventEnd.setSeconds(0, 0);
          const localEventEnd = new Date(eventEnd);
          localEventEnd.setMinutes(localEventEnd.getMinutes() - localEventEnd.getTimezoneOffset());
          fireEvent.change(await openDateField("Acara berakhir"), {
            target: { value: localEventEnd.toISOString().slice(0, 16) },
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
          [`GET ${COMPETITION_URL}/${readPathOf(key)}`]: [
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

      await openStage("Penyisihan");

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

      await openStage("Penyisihan");

      fireEvent.change(
        await screen.findByLabelText(/^Nama tahapan(?: \* \(wajib\)| \(opsional\))?$/),
        { target: { value: "Penyisihan Daring" } },
      );
      fireEvent.click(saveButton());

      expect(
        await screen.findByText(
          "Tahapan & linimasa belum tersimpan. Status tepercaya akun Anda dicabut staf, jadi isi lomba yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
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
            await openStage("Penyisihan");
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
          refusedKey: `PATCH ${COMPETITION_URL}/fee`,
          change: changeFeeWindow,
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
      editDescription("Deskripsi baru");
      fireEvent.click(saveButton());

      await waitFor(() => expect(publishButton().hasAttribute("disabled")).toBe(false));
      expect(screen.queryByText(UNVERIFIED_REASON)).toBeNull();
      expect(await screen.findByText(LOAD_FAILED_MESSAGE)).toBeTruthy();
      expect(screen.queryByText(SERVER_LOAD_FAILED_MESSAGE)).toBeNull();
    });

    describe("the fee consent and the cabang", () => {
      const PUBLISH_KEY = "POST /api/v1/institutions/institusi-contoh/competitions/comp_1/publish";
      const CONSENT_LABEL = "Saya menyetujui rincian biaya layanan di atas.";
      const CONSENT_REQUIRED_REASON =
        "Setujui rincian biaya layanan Lombakita sebelum menerbitkan lomba berbayar.";
      const FISIKA_CABANG = {
        categories: [
          {
            ...CATEGORIES_FREE.categories[0],
            id: "cat_2",
            title: "Fisika",
            feeState: "stated",
            feeWaves: [{ amount: 50_000, endsOn: null }],
          },
        ],
        locked: false,
      };
      const paidDraftRoutes = (readiness: unknown = READY): RouteResponses => ({
        ...partRoutes(),
        [`GET ${COMPETITION_URL}`]: [
          () => okJson({ competition: COMPETITION, publishReadiness: readiness }),
        ],
        [`GET ${COMPETITION_URL}/categories`]: [() => okJson(FISIKA_CABANG)],
        [`GET ${COMPETITION_URL}/contacts`]: [() => okJson(SAVED_CONTACTS_ANSWER)],
        [PUBLISH_KEY]: [() => okJson({})],
      });
      const publishCalls = (calls: RecordedCall[]) =>
        calls.filter(({ key }) => key === PUBLISH_KEY);
      const singlePageShell = () => (
        <UIPrimitivesProvider>
          <PageTransitionProvider>
            <InstitutionCompetitionEditShell
              institutionSlug="institusi-contoh"
              competitionId="comp_1"
              expectedUserId="org_1"
              initialPublishReadiness={{ canPublish: true, blockers: [] }}
            />
          </PageTransitionProvider>
        </UIPrimitivesProvider>
      );

      it("asks the owner to agree to the breakdown before a paid publish", async () => {
        const calls = stubFetchRoutes(paidDraftRoutes());

        render(singlePageShell());

        await screen.findByRole("checkbox", { name: CONSENT_LABEL });
        const singlePagePublish = screen.getByRole("button", { name: "Terbitkan" });
        expect(singlePagePublish.hasAttribute("disabled")).toBe(true);
        fireEvent.click(singlePagePublish);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(publishCalls(calls)).toEqual([]);
        cleanup();

        render(shellWithPartsAt(5));

        expect(await screen.findByText(CONSENT_REQUIRED_REASON)).toBeTruthy();
        await summaryReadsAreShown();
        expect(screen.getByRole("button", { name: "Terbitkan" }).hasAttribute("disabled")).toBe(
          true,
        );
        expect(publishCalls(calls)).toEqual([]);

        fireEvent.click(await screen.findByRole("checkbox", { name: CONSENT_LABEL }));
        fireEvent.click(await openedPublishButton());

        await waitFor(() => expect(publishCalls(calls)).toHaveLength(1));
        expect(publishCalls(calls)[0]?.body).toEqual({
          seenLastEditedAt: null,
          feeDisclosureAcknowledged: true,
          feeRuleId: "rule_1",
          shownWaves: [{ categoryId: "cat_2", wavePosition: 0, amount: 50_000, endsOn: null }],
          shownLanguage: "id",
        });
      });

      it("saves the cabang list before the prizes of a cabang and names a failing prize list", async () => {
        const biologi = {
          ...CATEGORIES_FREE.categories[0],
          title: "Biologi",
          mode: "team",
          minTeamSize: 2,
          maxTeamSize: 3,
          minimumParticipantEntries: 5,
        };
        const cabangList = { categories: [biologi], locked: false };
        const calls = stubFetchRoutes({
          ...partRoutes(),
          [`GET ${COMPETITION_URL}/categories`]: [() => okJson(cabangList)],
          [`PUT ${COMPETITION_URL}/categories`]: [() => okJson(cabangList)],
          [`PUT ${COMPETITION_URL}/prizes`]: [
            () => refusedWith("competition_prizes_invalid_value"),
          ],
        });

        render(
          <UIPrimitivesProvider>
            <PageTransitionProvider>
              <InstitutionCompetitionEditShell
                institutionSlug="institusi-contoh"
                competitionId="comp_1"
                expectedUserId="org_1"
                initialPublishReadiness={{ canPublish: true, blockers: [] }}
                step={2}
                stepChildren={{
                  2: <CompetitionCabangEditor competitionId="comp_1" expectedUserId="org_1" />,
                }}
              />
            </PageTransitionProvider>
          </UIPrimitivesProvider>,
        );

        fireEvent.change(await screen.findByLabelText(/^Minimum peserta/), {
          target: { value: "3" },
        });
        await addPrizeTitled("Medali");
        fireEvent.click(screen.getByRole("button", { name: "Lanjut" }));

        expect(
          await screen.findByText("Hadiah belum tersimpan. Periksa data hadiah lalu coba lagi."),
        ).toBeTruthy();
        expect(writeKeys(calls)).toEqual([
          `PUT ${COMPETITION_URL}/categories`,
          `PUT ${COMPETITION_URL}/prizes`,
        ]);
        expect(mockPush).not.toHaveBeenCalled();
      });
    });
  });
});

describe("InstitutionCompetitionEditShell host check on the whole-page editor", () => {
  const NEEDED_SENTENCE =
    "Lomba pertama Anda diperiksa staf sebelum tayang. Perkiraan 1x24 jam pada hari kerja.";
  const PENDING_SENTENCE =
    "Staf Lombakita sedang memeriksa lomba ini. Perkiraan 1x24 jam pada hari kerja.";
  const OTHER_DRAFT_SENTENCE =
    'Lomba "Lomba Poster Digital" masih diperiksa staf. Tunggu hasilnya sebelum mengirim lomba lain.';
  const TURNED_DOWN_SENTENCE =
    "Belum dapat tayang. Pedoman: Penyelenggara mencantumkan kontak yang benar-benar bisa dihubungi peserta. Catatan staf: Nomor kontak tidak aktif. Perbaiki draf, lalu kirim lagi di langkah Tinjau dan terbitkan.";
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
        "Lengkapi nama dan nomor ponsel di profil Anda sebelum mengirim lomba.",
      ),
    ).toBeTruthy();
    expect(calls).toEqual([GET_COMPETITION, POST_PUBLISH]);
  });
});

describe("the Pedoman lomba panel", () => {
  it("shows the Pedoman lomba panel on the whole-page editor of a draft", async () => {
    stubFetchSequence([() => loadOk(READY)]);

    mount();

    const heading = await screen.findByRole("heading", { level: 2, name: "Pedoman lomba" });
    const panel = heading.closest("section") as HTMLElement;
    expect(
      within(panel).getByRole("link", { name: "Baca panduan lengkap" }).getAttribute("href"),
    ).toBe("/panduan#pedoman");
  });

  it("shows no Pedoman lomba panel on a published competition", async () => {
    const competition = { ...COMPETITION, status: "published" };
    stubFetchSequence([() => okJson({ competition, publishReadiness: READY })]);

    mount();

    await screen.findByRole("button", { name: "Simpan" });
    expect(screen.queryByRole("heading", { name: "Pedoman lomba" })).toBeNull();
  });
});
