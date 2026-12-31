// @vitest-environment jsdom

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatRupiah } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { HostCheckQueue, type HostCheckQueueItem } from "./host-check-queue";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const TITLE = "Lomba Esai Nasional";

const threeDaysAgo = (): string =>
  new Date(Date.now() - 3 * MILLISECONDS_PER_DAY - 1000).toISOString();

const itemFixture = (overrides: Partial<HostCheckQueueItem> = {}): HostCheckQueueItem => ({
  id: "check_1",
  submittedAt: threeDaysAgo(),
  overdue: false,
  host: {
    userId: "user_host",
    fullName: "Rina Pratama",
    mobileNumber: "0812345678",
    email: "rina@acme.example",
    trustRemovedAt: null,
    trustRemovalReason: null,
  },
  draft: {
    competitionId: "comp_1",
    title: TITLE,
    slug: "lomba-esai-nasional",
    description: "Deskripsi lomba untuk pengujian.",
    cabang: [
      {
        title: "Esai Umum",
        mode: "individual",
        topics: ["essay", "law"],
        description: null,
        feeWaves: [],
      },
    ],
    images: [],
    contacts: [
      { id: "contact_1", name: "Budi Santoso", phone: "6281234567890", roleLabel: "Ketua" },
    ],
    prizes: [],
    requiredDocuments: [],
    stages: [],
    location: "online",
    locationCity: null,
    eligibilityNote: null,
    guidebookUrl: null,
    registrationStartAt: "2026-12-01T05:00:00.000Z",
    registrationEndAt: "2026-12-10T05:00:00.000Z",
    eventStartAt: "2026-12-12T05:00:00.000Z",
    eventEndAt: "2026-12-13T05:00:00.000Z",
    resultAnnouncementAt: "2026-12-20T05:00:00.000Z",
    institutionName: "Universitas Contoh",
  },
  earlierTurnDowns: [],
  removedHostMatch: null,
  ...overrides,
});

const everythingFixture = (): HostCheckQueueItem => {
  const base = itemFixture();
  return itemFixture({
    overdue: true,
    host: {
      ...base.host,
      trustRemovedAt: "2026-11-01T05:00:00.000Z",
      trustRemovalReason: "Data tidak benar.",
    },
    draft: {
      ...base.draft,
      cabang: [
        ...base.draft.cabang,
        {
          title: "Debat Tim",
          mode: "team",
          topics: ["debate"],
          description: null,
          feeWaves: [{ amount: 150000, endsOn: null }],
        },
      ],
      images: [{ id: "image_1", position: 0, previewUrl: "https://files.example/poster.png" }],
      prizes: [
        {
          cabangTitle: "Esai Umum",
          rankLabel: "Juara 1",
          title: "Piala",
          cashAmount: 2500000,
          isCertificate: true,
          description: "Untuk pemenang",
        },
      ],
      requiredDocuments: [
        { title: "Kartu pelajar", note: "PDF", scope: "each_member" },
        { title: "Surat", note: null, scope: "once_per_team" },
      ],
    },
    earlierTurnDowns: [
      {
        reviewedAt: "2026-10-20T05:00:00.000Z",
        guidelineItem: "kontak-nyata",
        note: "Nomor tidak aktif.",
      },
      { reviewedAt: "2026-10-19T05:00:00.000Z", guidelineItem: "pedoman-lama", note: null },
    ],
    removedHostMatch: { matchedBy: ["email", "phone"], removedAt: "2026-11-01T05:00:00.000Z" },
  });
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let items: HostCheckQueueItem[] = [];
let total: number | undefined;
let queueAnswer: () => Response | Promise<Response>;
let decisionAnswer: () => Response | Promise<Response>;

vi.stubGlobal(
  "fetch",
  vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === "POST" ? decisionAnswer() : queueAnswer(),
  ),
);

const resetAnswers = () => {
  items = [];
  total = undefined;
  queueAnswer = () => json({ hostChecks: items, total });
  decisionAnswer = () => json({});
};

resetAnswers();
afterEach(resetAnswers);

// jsdom does no layout, so it has no scrollIntoView, which focusFirstInvalidField calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

const queueIn = (language: AppLanguage) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <HostCheckQueue />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const showQueue = async (language: AppLanguage, shown: HostCheckQueueItem[]) => {
  items = shown;
  const view = render(queueIn(language));
  await screen.findByRole("heading", { level: 2, name: TITLE });
  return view;
};

const textsOf = (selector: string): (string | null)[] =>
  Array.from(document.querySelectorAll(selector)).map((element) => element.textContent);

const factNames = () => textsOf("dt");

const factOf = (label: string): Element =>
  screen.getByText(label, { selector: "dt" }).nextElementSibling as Element;

const linesOf = (label: string) =>
  Array.from(factOf(label).querySelectorAll("li")).map((line) => line.textContent);

const metaLine = () =>
  screen.getByRole("heading", { level: 2, name: TITLE }).nextElementSibling?.textContent;

const failureOf = (dialog: HTMLElement) => dialog.querySelector(".modal-failure")?.textContent;

const openApproval = (language: AppLanguage) => {
  const name = language === "en" ? "Approve and publish" : "Setujui dan tayangkan";
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("alertdialog");
};

const confirmApproval = (dialog: HTMLElement, language: AppLanguage) => {
  const name = language === "en" ? "Approve" : "Setujui";
  fireEvent.click(within(dialog).getByRole("button", { name }));
};

const openTurnDown = (language: AppLanguage) => {
  const name = language === "en" ? "Reject" : "Tolak";
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("dialog");
};

const fillTurnDown = (dialog: HTMLElement) => {
  fireEvent.click(within(dialog).getByRole("combobox"));
  fireEvent.click(within(dialog).getAllByRole("option")[0]!);
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Catatan uji" } });
};

const submitTurnDown = (dialog: HTMLElement, language: AppLanguage) => {
  const name = language === "en" ? "Reject" : "Tolak";
  fireEvent.click(within(dialog).getByRole("button", { name }));
};

describe("an organizer check on an English page", () => {
  it("shows everything a draft can hold", async () => {
    total = 40;
    await showQueue("en", [everythingFixture()]);

    expect(metaLine()).toBe("Universitas Contoh · 2 branches");
    expect(factNames()).toEqual([
      "Name",
      "Phone number",
      "Account email",
      "Committee contacts",
      "Location",
      "Competition branches",
      "Slug",
      "Eligibility",
      "Guidebook",
      "Stages & timeline",
      "Prizes",
      "Participant documents",
      "Poster",
    ]);
    expect(factOf("Slug").textContent).toBe("lomba-esai-nasional");
    expect(linesOf("Competition branches")).toEqual([
      "Esai Umum · Individual · Essay, Law · Free",
      `Debat Tim · Team · Debate · ${formatRupiah(150000, "IDR", "en")}`,
    ]);
    expect(linesOf("Prizes")).toEqual([
      `Esai Umum · Juara 1 · Piala · ${formatRupiah(2500000, "IDR", "en")} and Certificate · Untuk pemenang`,
    ]);
    expect(linesOf("Participant documents")).toEqual([
      "Kartu pelajar · Every team member · PDF",
      "Surat · Once per team",
    ]);
    expect(screen.getByRole("img").getAttribute("alt")).toBe(`Poster ${TITLE} 1`);
    expect(textsOf(".schedule-timeline-label")).toEqual([
      "Registration opens",
      "Registration closes",
      "Event starts",
      "Event ends",
      "Results announcement",
    ]);
    expect(screen.getAllByText("Overdue, waiting 3 days")).toHaveLength(2);
    expect(screen.getAllByText(/^Sent/)[0]!.textContent).toMatch(/^Sent \d{1,2} \w{3} \d{4}/);
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve and publish" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Organizer check pages" })).toBeTruthy();
  });

  it("warns of a removed trusted status and of a shared email and number", async () => {
    await showQueue("en", [everythingFixture()]);

    const paragraphs = textsOf("p");
    expect(paragraphs).toContain(
      "Staff removed the trusted status of this account on 1 November 2026. Approving this check makes the account trusted again.",
    );
    expect(paragraphs).toContain("Reason for removal: Data tidak benar.");
    expect(paragraphs).toContain(
      "The email and phone number of this account are the same as those of an account whose trusted status was removed on 1 November 2026.",
    );
  });

  it.each([
    ["email", "The email of this account is the same as that of an account"],
    ["phone", "The phone number of this account is the same as that of an account"],
  ] as const)("says that only the %s is shared", async (shared, start) => {
    const removedAt = "2026-11-01T05:00:00.000Z";
    await showQueue("en", [itemFixture({ removedHostMatch: { matchedBy: [shared], removedAt } })]);

    expect(textsOf("p")).toContain(`${start} whose trusted status was removed on 1 November 2026.`);
  });

  it("lists the earlier rejections with the English guideline", async () => {
    await showQueue("en", [everythingFixture()]);

    const heading = screen.getByRole("heading", { level: 3, name: "Earlier rejections" });
    const lines = Array.from(heading.parentElement!.querySelectorAll("li")).map(
      (line) => line.textContent,
    );
    expect(lines).toEqual([
      "Rejected 20 October 2026: The organizer lists contact details that participants can really reach. Nomor tidak aktif.",
      "Rejected 19 October 2026: pedoman-lama ",
    ]);
  });

  it("writes the single branch of a draft in the header line", async () => {
    await showQueue("en", [itemFixture()]);

    expect(metaLine()).toBe("Universitas Contoh · Essay, Law · Individual · Free");
  });
});

describe("the values that go public, on an organizer check", () => {
  const stagedFixture = (): HostCheckQueueItem => {
    const base = itemFixture();
    const stage = {
      title: "Penyisihan",
      description: null,
      startsAt: "2026-12-11T05:00:00.000Z",
      endsAt: "2026-12-12T05:00:00.000Z",
      platformLabel: null,
    };
    return itemFixture({ draft: { ...base.draft, stages: [stage] } });
  };

  it.each([
    ["id", ["Kelayakan", "Buku panduan", "Tahapan & linimasa"], " sampai "],
    ["en", ["Eligibility", "Guidebook", "Stages & timeline"], " to "],
  ] as const)("names them and joins a date range in %s", async (language, labels, joiner) => {
    await showQueue(language, [stagedFixture()]);

    expect(factNames()).toEqual(expect.arrayContaining([...labels]));
    const [stageLine] = linesOf(labels[2]);
    const [start, end] = factOf(labels[2]).querySelectorAll("time");
    expect(stageLine).toBe(`Penyisihan · ${start!.textContent}${joiner}${end!.textContent}`);
    expect([start!.getAttribute("datetime"), end!.getAttribute("datetime")]).toEqual([
      "2026-12-11T05:00:00.000Z",
      "2026-12-12T05:00:00.000Z",
    ]);
  });
});

describe("the decisions on an English page", () => {
  it.each([
    [
      "approved and published",
      { status: "approved", published: true },
      "Approved. This account is now trusted and its competition is live.",
    ],
    [
      "approved and not published",
      { status: "approved", published: false },
      "Approved. This account is now trusted, but its competition did not go live. The organizer has been notified.",
    ],
    [
      "closed because the draft is gone",
      { status: "rejected", published: false },
      "This draft is no longer available, so the check is closed without approval.",
    ],
  ])("says that a check was %s", async (_name, hostCheck, message) => {
    decisionAnswer = () => json({ hostCheck });
    await showQueue("en", [itemFixture()]);

    const dialog = openApproval("en");
    expect(screen.getByRole("alertdialog", { name: "Approve and publish?" })).toBeTruthy();
    expect(dialog.textContent).toContain(
      `This account becomes trusted. The draft ${TITLE} goes live, unless something keeps it from being published. In that case the organizer is notified.`,
    );
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    confirmApproval(dialog, "en");

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("asks for the guideline and the note, then rejects the check", async () => {
    decisionAnswer = () => json({ hostCheck: { status: "rejected", published: false } });
    await showQueue("en", [itemFixture()]);

    const dialog = openTurnDown("en");
    expect(screen.getByRole("dialog", { name: "Reject this check?" })).toBeTruthy();
    expect(dialog.textContent).toContain(
      `The draft ${TITLE} of Rina Pratama does not go live. The organizer reads the guideline and this note.`,
    );
    expect(within(dialog).getByText("Guideline not met")).toBeTruthy();
    expect(within(dialog).getByText("Note for the organizer")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    submitTurnDown(dialog, "en");
    expect(await within(dialog).findByText("Choose the guideline that is not met.")).toBeTruthy();
    expect(within(dialog).getByText("Write a note for the organizer.")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("combobox"));
    expect(within(dialog).getAllByRole("option")[0]!.textContent).toBe(
      "The organizer lists contact details that participants can really reach.",
    );
    fireEvent.click(within(dialog).getAllByRole("option")[0]!);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Catatan uji" } });
    submitTurnDown(dialog, "en");

    expect(await screen.findByText("Check rejected. It has left the queue.")).toBeTruthy();
  });

  it("says that the request did not reach the server", async () => {
    decisionAnswer = () => Promise.reject(new TypeError("Failed to fetch"));
    await showQueue("en", [itemFixture()]);
    const dialog = openApproval("en");

    confirmApproval(dialog, "en");

    await waitFor(() =>
      expect(failureOf(dialog)).toBe("Could not send the request because of a connection problem."),
    );
  });
});

describe("the queue without checks on an English page", () => {
  it("names the loading state", () => {
    queueAnswer = () => new Promise<Response>(() => {});
    render(queueIn("en"));

    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Loading organizer checks");
  });

  it.each([
    ["a refused read", () => json({}, 500), "Could not load the check queue."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Could not load the queue because of a connection problem.",
    ],
  ])("says so after %s", async (_name, answer, message) => {
    queueAnswer = answer;
    render(queueIn("en"));

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByText("The queue cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("Reload to try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("says that the queue is empty", async () => {
    render(queueIn("en"));

    expect(await screen.findByText("The queue is empty")).toBeTruthy();
    expect(screen.getByText("No competitions are waiting for a check.")).toBeTruthy();
  });
});

const readCount = () => vi.mocked(fetch).mock.calls.length;

describe("a change of the language on the queue of checks", () => {
  it("reads nothing again, keeps the pop-up open and shows the new language", async () => {
    const view = await showQueue("en", [itemFixture()]);
    openApproval("en");
    const readsBefore = readCount();

    view.rerender(queueIn("id"));

    expect(readCount()).toBe(readsBefore);
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Nama", { selector: "dt" })).toBeTruthy();
  });

  it.each([
    ["a refused read", () => json({}, 500), "Gagal memuat antrean pemeriksaan."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("Failed to fetch")),
      "Gagal memuat antrean karena gangguan koneksi.",
    ],
  ])("says %s in the language of the moment it fails", async (_name, answer, message) => {
    let answerQueue: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      answerQueue = resolve;
    });
    queueAnswer = async () => {
      await held;
      return answer();
    };
    const view = render(queueIn("en"));

    view.rerender(queueIn("id"));
    await act(async () => answerQueue());

    expect(await screen.findByText(message)).toBeTruthy();
  });
});

type Control = "approve" | "turnDown";

const operatorRefusals: Array<[string, Control, string, string]> = [
  [
    "invalid_payload",
    "approve",
    "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
    "The request cannot be processed. Reload the page, then try again.",
  ],
  [
    "host_check_not_found",
    "approve",
    "Pemeriksaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
    "The check was not found. Reload the page, then try again.",
  ],
  [
    "host_check_already_decided",
    "approve",
    "Pemeriksaan ini sudah diputuskan. Muat ulang halaman untuk melihat antrean terbaru.",
    "This check has already been decided. Reload the page to see the latest queue.",
  ],
  [
    "host_check_guideline_required",
    "turnDown",
    "Pilih pedoman yang tidak dipenuhi.",
    "Choose the guideline that is not met.",
  ],
  [
    "host_check_guideline_unknown",
    "turnDown",
    "Pedoman itu tidak ada dalam daftar. Muat ulang halaman lalu pilih lagi.",
    "That guideline is not in the list. Reload the page, then choose again.",
  ],
  [
    "host_check_note_required",
    "turnDown",
    "Isi catatan untuk penyelenggara, maksimal 1000 karakter.",
    "Write a note for the organizer, up to 1,000 characters.",
  ],
  [
    "host_check_target_not_host",
    "approve",
    "Akun ini tidak memegang peran penyelenggara, jadi tidak dapat disetujui. Tolak pemeriksaan ini untuk menutupnya.",
    "This account does not hold the organizer role, so it cannot be approved. Reject this check to close it.",
  ],
  [
    "account_deactivated",
    "approve",
    "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
    "The data of this account has been deleted. This action is not available.",
  ],
  [
    "operator_actor_not_found",
    "approve",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    "approve",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    "approve",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  [
    "operator_actor_is_target",
    "approve",
    "Anda tidak dapat memeriksa lomba akun Anda sendiri.",
    "You cannot check a competition of your own account.",
  ],
  [
    "a_code_with_no_sentence",
    "approve",
    "Pemeriksaan gagal disetujui. Coba lagi.",
    "Could not approve the check. Try again.",
  ],
  [
    "a_code_with_no_sentence",
    "turnDown",
    "Pemeriksaan gagal ditolak. Coba lagi.",
    "Could not reject the check. Try again.",
  ],
  // A sentence any route can send reads in the language of the page.
  [
    "rate_limited",
    "approve",
    "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
    "Too many requests. Try again in a few minutes.",
  ],
];

const refuseThrough = async (control: Control, language: AppLanguage): Promise<HTMLElement> => {
  if (control === "approve") {
    const dialog = openApproval(language);
    confirmApproval(dialog, language);
    return dialog;
  }
  const dialog = openTurnDown(language);
  fillTurnDown(dialog);
  submitTurnDown(dialog, language);
  return dialog;
};

describe("every refusal in both languages", () => {
  it.each(operatorRefusals)(
    "says the refusal %s of %s",
    async (code, control, indonesian, english) => {
      decisionAnswer = () => json({ error: { code } }, 409);
      const sentences = [
        ["id", indonesian],
        ["en", english],
      ] as const;

      for (const [language, sentence] of sentences) {
        await showQueue(language, [itemFixture()]);
        const dialog = await refuseThrough(control, language);
        await waitFor(() => expect(failureOf(dialog)).toBe(sentence));
        cleanup();
      }
    },
  );
});

describe("a deleted institution on the organizer check queue", () => {
  it.each([
    ["id", /^Institusi dihapus · /],
    ["en", /^Deleted institution · /],
  ] as const)("is named under the title in %s", async (language, metaLine) => {
    const base = itemFixture();
    const draft = { ...base.draft, institutionName: "Institusi dihapus" };

    await showQueue(language, [itemFixture({ draft })]);

    expect(screen.getByText(metaLine)).toBeTruthy();
  });
});

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

describe("the note on which language to write in, on an organizer check", () => {
  it("describes the note of a turn-down on an English page", async () => {
    await showQueue("en", [itemFixture()]);

    const dialog = openTurnDown("en");

    const description = `${LANGUAGE_NOTE} 0 / 1000`;
    expect(within(dialog).getByRole("textbox", { description })).toBeTruthy();
  });

  it("leaves the note of a turn-down without it on an Indonesian page", async () => {
    await showQueue("id", [itemFixture()]);

    const dialog = openTurnDown("id");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
  });
});
