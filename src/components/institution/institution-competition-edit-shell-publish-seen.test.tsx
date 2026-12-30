// @vitest-environment jsdom
//
// The last step publishes only content it has just loaded, and the press says which.

import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { PageTransitionProvider } from "@/components/ui/page-transition";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import type { CompetitionStep } from "./competition-steps";
import { InstitutionCompetitionEditShell } from "./institution-competition-edit-shell";

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: mockPush, replace: vi.fn() }),
  usePathname: () => "/institution/institusi-contoh/competitions/lomba-contoh-2026/edit",
  useSearchParams: () => new URLSearchParams(),
}));

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const editedAt = (second: number) => `2026-12-01T00:00:0${second}.000Z`;

const DRAFT = {
  id: "comp_1",
  slug: "lomba-contoh-2026",
  title: "Lomba Contoh 2026",
  description: "Deskripsi lomba untuk pengujian.",
  mode: "individual",
  location: "online",
  status: "draft",
  allowCancellation: false,
  cancellationCutoffDays: null,
  registrationStartAt: inDays(7),
  eventStartAt: inDays(30),
  eventEndAt: inDays(31),
};

const CABANG: HostedCategoryResponse = {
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
};

const FEE_RULE = {
  id: "rule_1",
  basisPoints: 250,
  flatAmount: 0,
  minimumFeeAmount: null,
  maximumFeeAmount: null,
  currency: "IDR",
};

const COMPETITION_GET = "GET competition";
const CABANG_GET = "GET categories";
const CONTACTS_GET = "GET contacts";
const PATCH = "PATCH competition";
const PUBLISH = "POST publish";

type Route = typeof COMPETITION_GET | typeof CABANG_GET | typeof CONTACTS_GET | typeof PATCH;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

// A server that stores what is saved, stamps each change and can hold or fail one kind of request.
// A held read answers with what was stored when it was asked.
const fakeServer = () => {
  const stored = {
    competition: { ...DRAFT } as Record<string, unknown>,
    lastEditedAt: null as string | null,
    cabang: [CABANG] as HostedCategoryResponse[],
  };
  const requests: string[] = [];
  const publishBodies: unknown[] = [];
  const publishAnswers: Array<() => Response> = [];
  const patchAnswers: Array<() => Response> = [];
  const loadAnswers: Array<() => Response> = [];
  const failing = new Set<Route>();
  const holds = new Map<Route, Promise<void>>();
  let changeCount = 0;

  const change = (changes: Record<string, unknown>) => {
    Object.assign(stored.competition, changes);
    changeCount += 1;
    stored.lastEditedAt = editedAt(changeCount);
  };

  // Holds every later request of one kind until the returned function is called.
  const hold = (route: Route) => {
    let open = () => {};
    holds.set(
      route,
      new Promise<void>((resolve) => {
        open = resolve;
      }),
    );
    return async () => {
      holds.delete(route);
      await act(async () => open());
    };
  };

  const answerOf = (route: Route): Response => {
    if (failing.has(route)) return jsonResponse(500, {});
    if (route === CABANG_GET) {
      return jsonResponse(200, { editedAt: null, categories: stored.cabang });
    }
    if (route === CONTACTS_GET) return jsonResponse(200, { contacts: [] });
    return jsonResponse(200, {
      competition: stored.competition,
      publishReadiness: { canPublish: true, blockers: [] },
      editedAt: null,
      lastEditedAt: stored.lastEditedAt,
    });
  };

  const routeOf = (url: string, method: string): Route | null => {
    if (method === "PATCH") return PATCH;
    if (url.endsWith("/categories")) return CABANG_GET;
    if (url.endsWith("/contacts")) return CONTACTS_GET;
    if (url === "/api/v1/competitions/comp_1") return COMPETITION_GET;
    return null;
  };

  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "POST") {
      requests.push(PUBLISH);
      publishBodies.push(JSON.parse(String(init?.body)));
      return publishAnswers.shift()?.() ?? jsonResponse(200, {});
    }
    const route = routeOf(url, method);
    if (route === null) return jsonResponse(200, { feeRule: FEE_RULE, scheduledFeeRule: null });
    requests.push(route);
    const held = holds.get(route);
    if (route === PATCH) {
      await held;
      const refusal = patchAnswers.shift();
      if (refusal) return refusal();
      change(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return jsonResponse(200, { competition: stored.competition });
    }
    const planned = route === COMPETITION_GET ? loadAnswers.shift() : undefined;
    const storedAnswer = answerOf(route);
    await held;
    return planned ? planned() : storedAnswer;
  };

  vi.stubGlobal("fetch", vi.fn(answer));
  const answers = { publishAnswers, patchAnswers, loadAnswers };
  return { stored, requests, publishBodies, ...answers, failing, change, hold };
};

const pageOf = (step: CompetitionStep, language: AppLanguage, contactEditor?: ReactNode) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <PageTransitionProvider>
        <InstitutionCompetitionEditShell
          institutionSlug="institusi-contoh"
          competitionId="comp_1"
          expectedUserId="org_1"
          initialPublishReadiness={{ canPublish: true, blockers: [] }}
          step={step}
          contactEditor={contactEditor}
        />
      </PageTransitionProvider>
    </UIPrimitivesProvider>
  </LanguageProvider>
);

// The router is a mock, so a step change is the page drawn again with the next step.
const open = async (step: CompetitionStep, language: AppLanguage = "id") => {
  const view = render(pageOf(step, language));
  await waitFor(() => expect(document.querySelector("h1")).not.toBeNull());
  return (nextStep: CompetitionStep) => view.rerender(pageOf(nextStep, language));
};

const button = (name: string) => screen.getByRole("button", { name });
const publishButton = () => button("Terbitkan");
const isShut = (element: HTMLElement) => element.hasAttribute("disabled");
const whenOpen = async (name = "Terbitkan") => {
  await waitFor(() => expect(isShut(button(name))).toBe(false));
  return button(name);
};
const press = async (name = "Terbitkan") => fireEvent.click(await whenOpen(name));

const READS_RUNNING = "Isi lomba sedang dimuat. Anda dapat menerbitkannya setelah semuanya tampil.";
const READS_FAILED =
  "Sebagian isi lomba gagal dimuat, jadi lomba belum dapat diterbitkan. Muat lagi untuk memeriksanya.";

const summaryValue = (term: string) =>
  [...document.querySelectorAll(".edit-summary-rows dt")].find(
    (element) => element.textContent === term,
  )?.nextElementSibling?.textContent;

const typeTitle = (title: string) => {
  const field = screen.getByLabelText(/^Judul/);
  fireEvent.change(field, { target: { value: title } });
  return field;
};

const countOf = (requests: string[], route: string) =>
  requests.filter((request) => request === route).length;

const skeleton = () => screen.queryByLabelText("Memuat formulir lomba");

describe("a press that goes through the first time", () => {
  it("publishes after an own save in step 2 and Lanjut", async () => {
    const server = fakeServer();
    const goTo = await open(2);

    fireEvent.click(screen.getByRole("combobox", { name: /^Lokasi/ }));
    fireEvent.click(screen.getByRole("option", { name: "Hybrid" }));
    fireEvent.click(button("Lanjut"));
    await waitFor(() => expect(mockPush).toHaveBeenCalled());
    goTo(3);
    goTo(4);
    goTo(5);
    await press();

    await waitFor(() => expect(server.publishBodies).toHaveLength(1));
    expect(server.publishBodies[0]).toEqual({
      feeDisclosureAcknowledged: false,
      seenLastEditedAt: editedAt(1),
    });
  });

  it("publishes after typing in step 1 and a section link to step 5 while the autosave runs", async () => {
    const server = fakeServer();
    const goTo = await open(1);
    const releaseSave = server.hold(PATCH);

    fireEvent.blur(typeTitle("Lomba Contoh Baru"));
    await waitFor(() => expect(server.requests).toContain(PATCH));
    const sectionLink = document.querySelector<HTMLAnchorElement>(
      '.competition-edit-nav-step[href$="langkah=5"]',
    );
    fireEvent.click(sectionLink as HTMLAnchorElement);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Buang perubahan" }));
    goTo(5);
    await releaseSave();
    await press();

    await waitFor(() => expect(server.publishBodies).toHaveLength(1));
    expect(server.publishBodies[0]).toEqual({
      feeDisclosureAcknowledged: false,
      seenLastEditedAt: editedAt(1),
    });
    expect(summaryValue("Judul")).toBe("Lomba Contoh Baru");
  });

  it("publishes after the paid consent is ticked", async () => {
    const server = fakeServer();
    server.stored.cabang = [
      { ...CABANG, feeState: "stated", feeWaves: [{ amount: 50_000, endsOn: null }] },
    ];
    server.change({});
    await open(5);

    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Saya menyetujui rincian biaya layanan di atas.",
      }),
    );
    await press();

    await waitFor(() => expect(server.publishBodies).toHaveLength(1));
    expect(server.publishBodies[0]).toEqual({
      feeDisclosureAcknowledged: true,
      feeRuleId: "rule_1",
      shownLanguage: "id",
      shownWaves: [{ categoryId: "cat_1", wavePosition: 0, amount: 50_000, endsOn: null }],
      seenLastEditedAt: editedAt(1),
    });
  });
});

describe("the time a press sends", () => {
  it("sends null for a lomba that was never edited", async () => {
    const server = fakeServer();
    await open(5);

    await press();

    await waitFor(() => expect(server.publishBodies).toHaveLength(1));
    expect(server.publishBodies[0]).toEqual({
      feeDisclosureAcknowledged: false,
      seenLastEditedAt: null,
    });
  });

  it("sends the time of the last load of step 5", async () => {
    const server = fakeServer();
    server.change({});
    server.patchAnswers.push(() =>
      jsonResponse(409, {
        error: {
          code: "competition_changed_by_other",
          details: { part: "main_fields", editedAt: editedAt(1), editorName: "Sari" },
        },
      }),
    );
    const goTo = await open(1);

    fireEvent.blur(typeTitle("Lomba Contoh Baru"));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Simpan versi saya" }));
    await waitFor(() => expect(countOf(server.requests, COMPETITION_GET)).toBe(2));
    expect(server.stored.lastEditedAt).toBe(editedAt(2));
    // Saved by someone else after the read that followed the save.
    server.change({ title: "Judul terbaru" });
    goTo(5);
    await press();

    expect(summaryValue("Judul")).toBe("Judul terbaru");
    await waitFor(() => expect(server.publishBodies).toHaveLength(1));
    expect(server.publishBodies[0]).toEqual({
      feeDisclosureAcknowledged: false,
      seenLastEditedAt: editedAt(3),
    });
  });
});

describe("the publish button of step 5 and its reads", () => {
  it("stays closed while the contacts are read", async () => {
    const server = fakeServer();
    const releaseContacts = server.hold(CONTACTS_GET);
    await open(5);
    await waitFor(() => expect(server.requests).toContain(CONTACTS_GET));
    await waitFor(() => expect(summaryValue("Biaya pendaftaran")).toBe("Gratis"));

    expect(isShut(publishButton())).toBe(true);
    expect(screen.getByText(READS_RUNNING).getAttribute("role")).toBe("status");

    await releaseContacts();

    await whenOpen();
    expect(screen.queryByText(READS_RUNNING)).toBeNull();
  });

  const expectFailureThatOpensOnLoadAgain = async (mend: () => void) => {
    const sentence = await screen.findByText(READS_FAILED);
    expect(sentence.closest(".feedback")?.getAttribute("data-tone")).toBe("error");
    expect(isShut(publishButton())).toBe(true);
    const again = button("Coba lagi");
    expect(again.getAttribute("aria-describedby")).toBe(sentence.id);

    mend();
    fireEvent.click(again);

    await waitFor(() => expect(screen.queryByText(READS_FAILED)).toBeNull());
    await whenOpen();
  };

  it("stays closed after a failed cabang read and opens after Coba lagi", async () => {
    const server = fakeServer();
    server.failing.add(CABANG_GET);
    await open(5);

    await expectFailureThatOpensOnLoadAgain(() => server.failing.clear());
  });

  it("stays closed after a failed contact read and opens after Coba lagi", async () => {
    const server = fakeServer();
    server.failing.add(CONTACTS_GET);
    await open(5);

    await expectFailureThatOpensOnLoadAgain(() => server.failing.clear());
  });

  it("stays closed after a failed load and opens after Coba lagi", async () => {
    const server = fakeServer();
    const goTo = await open(4);
    server.failing.add(COMPETITION_GET);
    goTo(5);

    await expectFailureThatOpensOnLoadAgain(() => server.failing.clear());
  });

  it("stays closed while the reads belong to an older load", async () => {
    const server = fakeServer();
    const goTo = await open(5);
    await whenOpen();
    goTo(4);
    const releaseCabang = server.hold(CABANG_GET);
    const releaseContacts = server.hold(CONTACTS_GET);

    goTo(5);
    await waitFor(() => expect(skeleton()).toBeNull());

    expect(isShut(publishButton())).toBe(true);
    expect(screen.getByText(READS_RUNNING)).toBeTruthy();

    await releaseCabang();
    await releaseContacts();

    await whenOpen();
  });
});

describe("the load of step 5", () => {
  it("waits for the autosave before it loads step 5", async () => {
    const server = fakeServer();
    const goTo = await open(1);
    const releaseSave = server.hold(PATCH);
    fireEvent.blur(typeTitle("Lomba Contoh Baru"));
    await waitFor(() => expect(server.requests).toContain(PATCH));

    goTo(5);

    expect(skeleton()).not.toBeNull();
    await act(async () => {});
    expect(countOf(server.requests, COMPETITION_GET)).toBe(1);

    await releaseSave();

    await waitFor(() => expect(skeleton()).toBeNull());
    expect(countOf(server.requests, COMPETITION_GET)).toBe(2);
    expect(summaryValue("Judul")).toBe("Lomba Contoh Baru");
  });

  it("drops an answer that began before the load of step 5", async () => {
    const server = fakeServer();
    server.patchAnswers.push(() =>
      jsonResponse(409, {
        error: {
          code: "competition_changed_by_other",
          details: { part: "main_fields", editedAt: editedAt(1), editorName: "Sari" },
        },
      }),
    );
    const goTo = await open(1);
    fireEvent.blur(typeTitle("Judul saya"));
    const dialog = await screen.findByRole("alertdialog");
    const releaseReadInPlace = server.hold(COMPETITION_GET);
    fireEvent.click(within(dialog).getByRole("button", { name: "Pakai versi terbaru" }));
    await waitFor(() => expect(countOf(server.requests, COMPETITION_GET)).toBe(2));

    // Only the read in place stays held: the load of step 5 is answered with what is stored now.
    server.change({ title: "Judul terbaru" });
    const releaseLater = server.hold(COMPETITION_GET);
    await releaseLater();
    goTo(5);
    await whenOpen();
    await releaseReadInPlace();
    await press();

    expect(summaryValue("Judul")).toBe("Judul terbaru");
    await waitFor(() => expect(server.publishBodies).toHaveLength(1));
    expect(server.publishBodies[0]).toEqual({
      feeDisclosureAcknowledged: false,
      seenLastEditedAt: editedAt(1),
    });
  });

  it("keeps the newer of two loads", async () => {
    const server = fakeServer();
    const goTo = await open(4);
    const releaseFirstLoad = server.hold(COMPETITION_GET);
    goTo(5);
    await waitFor(() => expect(countOf(server.requests, COMPETITION_GET)).toBe(2));

    // Only the first load stays held: the second is answered with what is stored now.
    server.change({ title: "Judul terbaru" });
    const releaseLater = server.hold(COMPETITION_GET);
    await releaseLater();
    goTo(4);
    goTo(5);
    await whenOpen();
    await releaseFirstLoad();
    await press();

    expect(summaryValue("Judul")).toBe("Judul terbaru");
    await waitFor(() => expect(server.publishBodies).toHaveLength(1));
    expect(server.publishBodies[0]).toEqual({
      feeDisclosureAcknowledged: false,
      seenLastEditedAt: editedAt(1),
    });
  });

  it.each([
    {
      language: "id",
      publish: "Terbitkan",
      title: "Judul",
      sentence:
        "Data lomba, Cabang lomba, dan Hadiah berubah setelah Anda membuka halaman ini. Lomba masih berupa draf. Periksa isi terbaru di halaman ini dan di “Bagian lain yang ikut tayang”, lalu tekan tombolnya lagi.",
    },
    {
      language: "en",
      publish: "Publish",
      title: "Title",
      sentence:
        "Main competition data, Competition branches and Prizes changed after you opened this page. The competition is still a draft. Check the latest content on this page and under “Other parts that go live too”, then press the button again.",
    },
  ] as const)(
    "shows the new content and names the changed parts after a refusal in $language",
    async ({ language, publish, title, sentence }) => {
      const server = fakeServer();
      server.stored.cabang = [CABANG, { ...CABANG, id: "cat_2", position: 1, title: "Cabang 2" }];
      server.publishAnswers.push(() => {
        server.change({ title: "Judul terbaru" });
        return jsonResponse(409, {
          error: {
            code: "competition_changed_since_seen",
            details: { changedParts: ["main_fields", "cabang", "prizes"] },
          },
        });
      });
      await open(5, language);

      await press(publish);

      expect(await screen.findByText(sentence)).toBeTruthy();
      await waitFor(() => expect(summaryValue(title)).toBe("Judul terbaru"));
      await press(publish);
      await waitFor(() => expect(server.publishBodies).toHaveLength(2));
      expect(server.publishBodies[1]).toEqual({
        feeDisclosureAcknowledged: false,
        seenLastEditedAt: editedAt(1),
      });
    },
  );
});

const LOAD_FAILED = "Data lomba gagal dimuat. Muat ulang halaman lalu coba lagi.";

const cutOff = (): Response => {
  throw new TypeError("Failed to fetch");
};

const FAILED_LOADS = [
  { how: "answers 500", failedLoad: () => jsonResponse(500, {}) },
  { how: "is cut off", failedLoad: cutOff },
];

const errorToasts = () =>
  [...document.querySelectorAll('.toast-item[data-toast-type="error"] .toast-message')].map(
    (toast) => toast.textContent,
  );

describe("a first load of step 5 that fails", () => {
  const expectRetryPageThatLoadsAgain = async (mend: () => void) => {
    const again = await screen.findByRole("button", { name: "Coba lagi" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Terjadi kesalahan");
    const sentence = document.getElementById(again.getAttribute("aria-describedby") ?? "");
    expect(sentence?.textContent).toBe(LOAD_FAILED);
    expect(sentence?.closest(".feedback")?.getAttribute("data-tone")).toBe("error");
    expect(screen.queryByText("Lomba tidak ditemukan")).toBeNull();

    mend();
    fireEvent.click(again);

    await whenOpen();
    expect(summaryValue("Judul")).toBe("Lomba Contoh 2026");
  };

  it("a first load that is cut off can be tried again", async () => {
    const server = fakeServer();
    server.loadAnswers.push(() => {
      throw new TypeError("Failed to fetch");
    });
    render(pageOf(5, "id"));

    await expectRetryPageThatLoadsAgain(() => undefined);
  });

  it("a first load that answers 500 can be tried again", async () => {
    const server = fakeServer();
    server.failing.add(COMPETITION_GET);
    render(pageOf(5, "id"));

    await expectRetryPageThatLoadsAgain(() => server.failing.clear());
  });

  it("a lomba that does not exist stays not found", async () => {
    const server = fakeServer();
    server.loadAnswers.push(() => jsonResponse(404, { error: { code: "competition_not_found" } }));
    render(pageOf(5, "id"));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Lomba tidak ditemukan" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Coba lagi" })).toBeNull();
  });

  it("a lomba this account may not read is not found", async () => {
    const server = fakeServer();
    server.loadAnswers.push(() => jsonResponse(403, { error: { code: "forbidden" } }));
    render(pageOf(5, "id"));

    expect(
      await screen.findByRole("heading", { level: 1, name: "Lomba tidak ditemukan" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Coba lagi" })).toBeNull();
  });

  it("a retry keeps the page and the focus", async () => {
    const server = fakeServer();
    server.loadAnswers.push(() => jsonResponse(500, {}));
    render(pageOf(5, "id"));
    const again = await screen.findByRole("button", { name: "Coba lagi" });
    again.focus();
    const releaseSecondLoad = server.hold(COMPETITION_GET);

    fireEvent.click(again);
    await waitFor(() => expect(countOf(server.requests, COMPETITION_GET)).toBe(2));

    expect(again.isConnected).toBe(true);
    expect(document.activeElement).toBe(again);
    expect(again.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(again);
    await act(async () => {});
    expect(countOf(server.requests, COMPETITION_GET)).toBe(2);

    await releaseSecondLoad();

    await whenOpen();
  });

  it.each(FAILED_LOADS)("a first load that fails is said once", async ({ failedLoad }) => {
    const server = fakeServer();
    server.loadAnswers.push(failedLoad);
    render(pageOf(5, "id"));

    await screen.findByRole("button", { name: "Coba lagi" });

    expect(screen.getAllByText(LOAD_FAILED)).toHaveLength(1);
    expect(errorToasts()).toEqual([]);
  });

  it.each(FAILED_LOADS)("a retry that fails is said by a toast", async ({ failedLoad }) => {
    const server = fakeServer();
    server.loadAnswers.push(failedLoad, failedLoad);
    render(pageOf(5, "id"));
    const again = await screen.findByRole("button", { name: "Coba lagi" });

    fireEvent.click(again);

    await waitFor(() => expect(errorToasts()).toEqual([LOAD_FAILED]));
    expect(screen.getByRole("button", { name: "Coba lagi" })).toBe(again);
    expect(again.getAttribute("aria-busy")).toBeNull();
  });

  const SESSION_ENDED = "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.";
  const sessionEnded = () => jsonResponse(401, { error: { code: "unauthenticated" } });
  const serverError = () => jsonResponse(500, {});

  it.each([
    {
      order: "401, 500, cut off",
      failures: [
        { answer: sessionEnded, sentence: SESSION_ENDED },
        { answer: serverError, sentence: LOAD_FAILED },
        { answer: cutOff, sentence: LOAD_FAILED },
      ],
    },
    {
      order: "500, 401",
      failures: [
        { answer: serverError, sentence: LOAD_FAILED },
        { answer: sessionEnded, sentence: SESSION_ENDED },
      ],
    },
  ])("the page gives the reason of the newest failure", async ({ failures }) => {
    const server = fakeServer();
    server.loadAnswers.push(...failures.map((failure) => failure.answer));
    render(pageOf(5, "id"));
    const again = await screen.findByRole("button", { name: "Coba lagi" });
    const shownReason = () =>
      document.getElementById(again.getAttribute("aria-describedby") ?? "")?.textContent;

    for (const [index, { sentence }] of failures.entries()) {
      if (index > 0) fireEvent.click(again);
      await waitFor(() => expect(countOf(server.requests, COMPETITION_GET)).toBe(index + 1));
      await waitFor(() => expect(again.getAttribute("aria-busy")).toBeNull());
      expect(shownReason()).toBe(sentence);
    }
  });

  it("a retry shows the card named in the address", async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
    window.location.hash = "#kontak-peserta";
    const server = fakeServer();
    server.loadAnswers.push(() => jsonResponse(500, {}));
    render(pageOf(1, "id", <p>Kontak panitia uji</p>));
    const again = await screen.findByRole("button", { name: "Coba lagi" });

    fireEvent.click(again);

    const contactCard = (await screen.findByText("Kontak panitia uji")).parentElement;
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(scrollIntoView.mock.contexts[0]).toBe(contactCard);
    window.location.hash = "";
    scrollIntoView.mockRestore();
  });

  it.each([
    { how: "answers 500", lateAnswer: () => jsonResponse(500, {}) },
    { how: "rejects", lateAnswer: cutOff },
  ])("an old load that fails changes nothing", async ({ lateAnswer }) => {
    const server = fakeServer();
    const goTo = await open(4);
    const releaseFirstLoad = server.hold(COMPETITION_GET);
    const answerFirstLoad = vi.fn(lateAnswer);
    server.loadAnswers.push(answerFirstLoad);
    goTo(5);
    await waitFor(() => expect(countOf(server.requests, COMPETITION_GET)).toBe(2));

    // Only the first load stays held: the second is answered at once.
    const releaseLater = server.hold(COMPETITION_GET);
    await releaseLater();
    goTo(4);
    goTo(5);
    await whenOpen();
    await releaseFirstLoad();
    await act(async () => {});

    expect(answerFirstLoad).toHaveBeenCalledTimes(1);
    expect(isShut(publishButton())).toBe(false);
    expect(screen.queryByText(READS_FAILED)).toBeNull();
    expect(errorToasts()).toEqual([]);
  });
});
