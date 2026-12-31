// @vitest-environment jsdom

// The staff Klaim queue on an English page, inside the real language provider and the real pop-up
// provider. fetch and window.open are the only stubs.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { CabangCorrectionContent } from "./repost-cabang-corrections";
import {
  RepostClaimQueue,
  type ClaimQueueItem,
  type RepostClaimQueueSection,
} from "./repost-claim-queue";

const claimFixture = (overrides: Partial<ClaimQueueItem> = {}): ClaimQueueItem => ({
  id: "claim_1",
  status: "pending",
  method: "staff_check",
  claimAction: "move",
  proofValue: null,
  emailDomainMatchesWebsite: true,
  createdAt: "2027-01-04T03:00:00.000Z",
  documentCount: 0,
  claimantName: "Rani Penyelenggara",
  claimantEmail: "rani@contoh.test",
  target: { displayName: "Himpunan Resmi", publicPath: "/institution/himpunan-resmi" },
  competition: {
    id: "comp_1",
    title: "Lomba Dasar",
    publicPath: "/competitions/lombakita/lomba-dasar",
    channel: "staff_repost",
    sourcePlatform: "other",
    sourceAccount: "@himpunanuji",
    originalPostUrl: "https://instagram.com/p/abc",
    organizerWebsiteUrl: "https://himpunan.test",
  },
  manualRepostMark: null,
  sourceChangedAfterPublishAt: null,
  staffCheck: "Pemeriksaan dasar uji.",
  approvedClaim: null,
  overturnContent: null,
  ...overrides,
});

const cabangFixture = (
  overrides: Partial<CabangCorrectionContent> = {},
): CabangCorrectionContent => ({
  id: "category_1",
  title: "Cabang Esai",
  description: null,
  registrationUrl: null,
  registrationInstructions: null,
  prizes: [],
  locationCity: null,
  feeWaveNames: [],
  ...overrides,
});

const disputedClaim = (overrides: Partial<ClaimQueueItem> = {}): ClaimQueueItem =>
  claimFixture({
    id: "claim_2",
    status: "disputed",
    competition: { ...claimFixture().competition, id: "comp_2", title: "Lomba Sengketa" },
    approvedClaim: { id: "claim_first", claimantName: "Budi Pertama", claimAction: "move" },
    overturnContent: {
      images: [{ id: "image_1", position: 0, previewUrl: "https://files.test/satu.png" }],
      categories: [
        cabangFixture({
          id: "category_1",
          title: "Cabang Esai",
          description: "Deskripsi esai.",
          registrationUrl: "https://lomba.test/daftar",
          prizes: [{ title: "Juara 1", description: "Rp 1.000.000" }],
        }),
        cabangFixture({ id: "category_2", title: "Cabang Poster" }),
      ],
      guidebooks: [],
    },
    ...overrides,
  });

const sent: { url: string; method: string }[] = [];
let claims: ClaimQueueItem[] = [];
let queueAnswer: () => Response | Promise<Response>;
let documentAnswer: () => Response | Promise<Response>;
let decisionAnswer: () => Response | Promise<Response>;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  sent.push({ url, method });
  if (url.includes("/documents/")) return documentAnswer();
  return method === "GET" ? queueAnswer() : decisionAnswer();
});

const openedTab = () => ({ close: vi.fn(), opener: {}, location: { href: "" } });

const stubWindowOpen = (tab: object | null) =>
  vi.spyOn(window, "open").mockReturnValue(tab as Window | null);

const resetAnswers = () => {
  cleanup();
  vi.restoreAllMocks();
  sent.length = 0;
  claims = [];
  queueAnswer = () => json({ claims, total: 1 });
  documentAnswer = () => json({ url: "https://r2.test/dokumen" });
  decisionAnswer = () => json({});
};

resetAnswers();
afterEach(resetAnswers);

// jsdom does no layout, so it has no scrollIntoView, which focusFirstInvalidField calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

const queueIn = (language: AppLanguage, section?: RepostClaimQueueSection) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <RepostClaimQueue section={section} />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const HEADING = { en: "Pending claims", id: "Klaim yang menunggu" } as const;

const showQueue = async (language: AppLanguage, items: ClaimQueueItem[]) => {
  claims = items;
  const view = render(queueIn(language));
  await screen.findByRole("heading", { level: 2, name: HEADING[language] });
  return view;
};

const textsOf = (selector: string, root: ParentNode = document): (string | null)[] =>
  Array.from(root.querySelectorAll(selector)).map((element) => element.textContent);

const cardOf = (title: string): HTMLElement =>
  screen.getByRole("heading", { level: 3, name: title }).closest("li") as HTMLElement;

const toastsOf = (type: "error" | "success"): (string | null)[] =>
  textsOf(`[data-toast-type="${type}"] .toast-message`);

const valueOf = (card: HTMLElement, label: string): string | null | undefined =>
  Array.from(card.querySelectorAll("dt")).find((term) => term.textContent === label)
    ?.nextElementSibling?.textContent;

type ControlName = "approve" | "refuse" | "keep" | "overturn";

const CONTROLS: Record<
  ControlName,
  {
    items: () => ClaimQueueItem[];
    card: string;
    button: Record<AppLanguage, string>;
    title: string;
    sentence: string;
    done: string;
    fallback: Record<AppLanguage, string>;
    needsNote: boolean;
  }
> = {
  approve: {
    items: () => [claimFixture()],
    card: "Lomba Dasar",
    button: { en: "Approve", id: "Setujui" },
    title: "Approve this claim?",
    sentence:
      "This claim is checked again, then approved: the repost is moved or taken down as the claimant chose. If another claim has already been approved, this claim is stored as a dispute.",
    done: "Claim approved.",
    fallback: {
      en: "Could not approve the claim. Try again.",
      id: "Klaim gagal disetujui. Coba lagi.",
    },
    needsNote: false,
  },
  refuse: {
    items: () => [claimFixture()],
    card: "Lomba Dasar",
    button: { en: "Reject", id: "Tolak" },
    title: "Reject this claim?",
    sentence: "This claim is rejected. The repost does not change.",
    done: "Claim rejected.",
    fallback: {
      en: "Could not reject the claim. Try again.",
      id: "Klaim gagal ditolak. Coba lagi.",
    },
    needsNote: false,
  },
  keep: {
    items: () => [disputedClaim()],
    card: "Lomba Sengketa",
    button: { en: "Keep the first claim", id: "Pertahankan klaim pertama" },
    title: "Keep the first claim?",
    sentence:
      "The first claim stays in effect. The second claim is rejected and the repost does not change.",
    done: "First claim kept.",
    fallback: {
      en: "Could not keep the first claim. Try again.",
      id: "Klaim pertama gagal dipertahankan. Coba lagi.",
    },
    needsNote: false,
  },
  overturn: {
    items: () => [disputedClaim()],
    card: "Lomba Sengketa",
    button: { en: "Cancel the first claim", id: "Batalkan klaim pertama" },
    title: "Cancel the first claim?",
    sentence:
      "The first claim is canceled. The repost is moved again or taken down as the second claim asks, and all of its contacts are deleted.",
    done: "First claim canceled.",
    fallback: {
      en: "Could not cancel the first claim. Try again.",
      id: "Klaim pertama gagal dibatalkan. Coba lagi.",
    },
    needsNote: true,
  },
};

const openControl = (language: AppLanguage, name: ControlName): HTMLElement => {
  const control = CONTROLS[name];
  const card = cardOf(control.card);
  fireEvent.click(within(card).getByRole("button", { name: control.button[language] }));
  return screen.getByRole("dialog");
};

const send = (language: AppLanguage, dialog: HTMLElement, name: ControlName) => {
  const control = CONTROLS[name];
  if (control.needsNote) {
    const noteLabel = language === "en" ? /^Note/ : /^Catatan/;
    fireEvent.change(within(dialog).getByLabelText(noteLabel), {
      target: { value: "Alasan uji" },
    });
  }
  fireEvent.click(within(dialog).getByRole("button", { name: control.button[language] }));
};

describe("the claim queue while it loads or fails, on an English page", () => {
  it("names the loading state", () => {
    queueAnswer = () => new Promise<Response>(() => {});
    render(queueIn("en"));

    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Loading the claim queue");
  });

  it.each([
    ["a failed answer", () => json({}, 500), "Could not load the claim queue."],
    [
      "a broken connection",
      () => {
        throw new TypeError("network down");
      },
      "Could not load the queue because of a connection problem.",
    ],
  ])("says what went wrong after %s", async (_name, answer, toast) => {
    queueAnswer = answer;
    render(queueIn("en"));

    expect(await screen.findByText("The queue cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("Reload to try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    expect(toastsOf("error")).toEqual([toast]);
  });

  it("says what waits when both lists are empty", async () => {
    await showQueue("en", []);

    expect(textsOf("section > h2")).toEqual(["Pending claims", "Disputed claims"]);
    expect(screen.getAllByText("The queue is empty")).toHaveLength(2);
    expect(screen.getByText("No claims are waiting for a decision.")).toBeTruthy();
    expect(screen.getByText("No claims are disputed.")).toBeTruthy();
  });

  it("names the pages of one list", async () => {
    queueAnswer = () => json({ claims: [], total: 21 });
    render(queueIn("en", "disputed"));

    expect(await screen.findByRole("navigation", { name: "Claim queue pages" })).toBeTruthy();
  });
});

describe("the entries of the claim queue on an English page", () => {
  it("names everything a pending claim shows", async () => {
    await showQueue("en", [
      claimFixture({ sourceChangedAfterPublishAt: "2027-01-05T03:00:00.000Z" }),
    ]);

    const card = cardOf("Lomba Dasar");
    expect(textsOf(".muted-copy", card)).toEqual(["Staff repost"]);
    expect(textsOf(".status-badge", card)).toEqual(["Waiting"]);
    expect(textsOf("dt", card)).toEqual([
      "Claimant",
      "Type of proof",
      "Action",
      "Sent",
      "Source",
      "Source post link",
      "Organizer website",
      "Changed after going live",
    ]);
    expect(valueOf(card, "Type of proof")).toBe("Staff check");
    expect(valueOf(card, "Action")).toBe("Move to Himpunan Resmi");
    expect(valueOf(card, "Source")).toBe("Other · @himpunanuji");
    for (const name of ["Approve", "Reject"]) {
      expect(within(card).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(card).getByRole("link", { name: "Open repost" }).getAttribute("href")).toBe(
      "/admin/reposts/comp_1",
    );
    expect(within(card).getByRole("link", { name: "Lomba Dasar" }).getAttribute("href")).toBe(
      "/en/competitions/lombakita/lomba-dasar",
    );
    expect(within(card).getByRole("link", { name: "Himpunan Resmi" }).getAttribute("href")).toBe(
      "/en/institution/himpunan-resmi",
    );
  });

  it("keeps the server's own lines as they were written", async () => {
    await showQueue("en", [
      claimFixture({
        manualRepostMark: "Tanda dari server",
        staffCheck: "Pemeriksaan dari server.",
      }),
    ]);

    const card = cardOf("Lomba Dasar");
    expect(within(card).getByText("Tanda dari server")).toBeTruthy();
    expect(within(card).getByText("Pemeriksaan dari server.")).toBeTruthy();
  });

  it.each([
    ["organization_email", "Organization email", "Matching domain"],
    ["instagram_bio", "Instagram bio", "Instagram account"],
  ] as const)("names the proof of a %s claim", async (method, methodLine, proofLabel) => {
    await showQueue("en", [claimFixture({ method, proofValue: "bukti" })]);

    const card = cardOf("Lomba Dasar");
    expect(valueOf(card, "Type of proof")).toBe(methodLine);
    expect(valueOf(card, proofLabel)).toBe("bukti");
  });

  it.each([
    [{ claimAction: "take_down" as const, target: null }, "Take down now"],
    [{ target: null }, "Move to an institution that no longer exists"],
  ])("names the action %o", async (overrides, line) => {
    await showQueue("en", [claimFixture(overrides)]);

    expect(valueOf(cardOf("Lomba Dasar"), "Action")).toBe(line);
  });

  it.each([
    ["move", "Budi Pertama", "Budi Pertama, moved the repost"],
    ["take_down", null, "No name, took down the repost"],
  ] as const)(
    "names the first claim of a dispute that chose to %s",
    async (claimAction, claimantName, line) => {
      await showQueue("en", [
        disputedClaim({ approvedClaim: { id: "claim_first", claimantName, claimAction } }),
      ]);

      const card = cardOf("Lomba Sengketa");
      expect(textsOf(".status-badge", card)).toEqual(["Disputed"]);
      expect(valueOf(card, "First claim")).toBe(line);
      for (const name of ["Keep the first claim", "Cancel the first claim"]) {
        expect(within(card).getByRole("button", { name })).toBeTruthy();
      }
    },
  );

  it("names one document and several", async () => {
    await showQueue("en", [claimFixture({ documentCount: 1 })]);
    const only = within(cardOf("Lomba Dasar")).getByRole("button", { name: "View document" });
    expect(only.textContent).toBe("View");

    cleanup();
    await showQueue("en", [claimFixture({ documentCount: 2 })]);
    const second = within(cardOf("Lomba Dasar")).getByRole("button", {
      name: "View 2, claim document",
    });
    expect(second.textContent).toBe("View 2");
  });
});

describe("the actions of the claim queue on an English page", () => {
  it.each(Object.keys(CONTROLS) as ControlName[])(
    "shows the %s pop-up and says what happened",
    async (name) => {
      const control = CONTROLS[name];
      await showQueue("en", control.items());

      const dialog = openControl("en", name);

      expect(within(dialog).getByText(control.title)).toBeTruthy();
      expect(within(dialog).getByText(control.sentence)).toBeTruthy();
      expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();

      send("en", dialog, name);

      await waitFor(() => expect(toastsOf("success")).toEqual([control.done]));
    },
  );

  it("says an approval was stored as a dispute", async () => {
    await showQueue("en", [claimFixture()]);
    decisionAnswer = () => json({ claim: { outcome: "disputed" } });

    send("en", openControl("en", "approve"), "approve");

    await waitFor(() =>
      expect(toastsOf("success")).toEqual([
        "The repost has already been claimed, so this claim is stored as a dispute.",
      ]),
    );
  });

  it("names the form that cancels the first claim", async () => {
    await showQueue("en", [disputedClaim()]);

    const dialog = openControl("en", "overturn");

    expect(within(dialog).getByText("The new holder needs to check every entry.")).toBeTruthy();
    expect(within(dialog).getByLabelText("Registration link: Cabang Esai")).toBeTruthy();
    expect(within(dialog).getByRole("img", { name: "Image 1" })).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Delete image 1" })).toBeTruthy();
    expect(within(dialog).getByLabelText("Prize name 1: Cabang Esai")).toBeTruthy();
    expect(within(dialog).getByLabelText("Branch description: Cabang Poster")).toBeTruthy();
    send("en", dialog, "overturn");
    await waitFor(() => expect(toastsOf("success")).toEqual(["First claim canceled."]));
  });

  it("asks for the note that cancels the first claim, and names one branch as short", async () => {
    const overturnContent = disputedClaim().overturnContent!;
    await showQueue("en", [
      disputedClaim({
        overturnContent: {
          ...overturnContent,
          categories: [overturnContent.categories[0]!],
        },
      }),
    ]);

    const dialog = openControl("en", "overturn");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel the first claim" }));

    expect(await within(dialog).findByText("Write a note, up to 1,000 characters.")).toBeTruthy();
    expect(within(dialog).getByLabelText("Short description")).toBeTruthy();
  });

  it.each(Object.keys(CONTROLS) as ControlName[])(
    "says the connection broke inside the %s pop-up",
    async (name) => {
      await showQueue("en", CONTROLS[name].items());
      decisionAnswer = () => {
        throw new TypeError("network down");
      };
      const dialog = openControl("en", name);

      send("en", dialog, name);

      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toContain(
          "Could not send the request because of a connection problem.",
        ),
      );
    },
  );

  it("shows the sentence of the reason for a removed link", async () => {
    await showQueue("en", [disputedClaim()]);
    decisionAnswer = () =>
      json(
        {
          error: {
            code: "repost_link_removed",
            message: "Kalimat dari server.",
            details: { reason: "claimed" },
          },
        },
        409,
      );
    const dialog = openControl("en", "overturn");

    send("en", dialog, "overturn");

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "This link is already used by competition info that its organizer has claimed.",
      ),
    );
  });
});

const openDocumentIn = (language: AppLanguage) => {
  const name = language === "en" ? "View document" : "Lihat dokumen";
  fireEvent.click(within(cardOf("Lomba Dasar")).getByRole("button", { name }));
};

describe("a document of a claim", () => {
  it("says the browser blocked the tab", async () => {
    stubWindowOpen(null);
    await showQueue("en", [claimFixture({ documentCount: 1 })]);

    openDocumentIn("en");

    await waitFor(() =>
      expect(toastsOf("error")).toEqual([
        "The browser blocked the new tab. Allow pop-ups, then try again.",
      ]),
    );
  });

  it("says the connection broke", async () => {
    stubWindowOpen(openedTab());
    documentAnswer = () => {
      throw new TypeError("network down");
    };
    await showQueue("en", [claimFixture({ documentCount: 1 })]);

    openDocumentIn("en");

    await waitFor(() =>
      expect(toastsOf("error")).toEqual([
        "Could not send the request because of a connection problem.",
      ]),
    );
  });
});

const RELOAD_ID = "Muat ulang halaman untuk melihat antrean terbaru.";
const RELOAD_EN = "Reload the page to see the latest queue.";

// A refusal is received by a pop-up, or by the document button.
type Receiver = ControlName | "document";

const REFUSALS: [string, Receiver, string, string][] = [
  [
    "repost_invalid_value",
    "overturn",
    "Isian tidak valid. Periksa catatan dan tautan pendaftaran, yang harus diawali http:// atau https://.",
    "The entries are not valid. Check the note and the registration link, which must start with http:// or https://.",
  ],
  [
    "repost_publish_incomplete",
    "overturn",
    "Tautan pendaftaran repost yang tayang tidak boleh dikosongkan.",
    "The registration link of a live repost cannot be left empty.",
  ],
  [
    "repost_claim_not_open",
    "approve",
    `Klaim ini sudah diputuskan. ${RELOAD_ID}`,
    `This claim has already been decided. ${RELOAD_EN}`,
  ],
  [
    "repost_claim_not_disputed",
    "keep",
    `Klaim ini tidak sedang disengketakan. ${RELOAD_ID}`,
    `This claim is not disputed. ${RELOAD_EN}`,
  ],
  [
    "repost_claim_target_invalid",
    "approve",
    "Pemohon tidak lagi menjalankan institusi tujuan, jadi klaim ini tidak bisa disetujui.",
    "This claim cannot be approved, because the claimant no longer runs the destination institution or that institution is suspended.",
  ],
  [
    "repost_claim_restore_first",
    "overturn",
    "Pulihkan repost ini dulu sebelum membatalkan klaim pertama.",
    "Restore this repost before you cancel the first claim.",
  ],
  [
    "repost_claim_takedown_final",
    "overturn",
    "Repost ini diturunkan atas permintaan. Klaim pertama hanya bisa dipertahankan atau ditolak.",
    "The takedown of this repost cannot be undone, so the first claim cannot be canceled. You can only keep it.",
  ],
  [
    "host_trust_removed",
    "approve",
    "Kepercayaan penyelenggara pemohon sudah dicabut, jadi klaim ini tidak bisa disetujui.",
    "The claimant's trusted organizer status has been removed, so this claim cannot be approved.",
  ],
  [
    "repost_claim_document_not_found",
    "document",
    `Dokumen tidak ditemukan. ${RELOAD_ID}`,
    `Document not found. ${RELOAD_EN}`,
  ],
  [
    "repost_storage_unavailable",
    "document",
    "Penyimpanan dokumen sedang tidak tersedia. Coba lagi nanti.",
    "Document storage is not available right now. Try again later.",
  ],
  [
    "operator_actor_conflicted",
    "refuse",
    "Anda tidak bisa memutuskan repost ini karena Anda terkait dengan institusinya. Panggil staf lain.",
    "You cannot decide on this repost because you are connected to its institution. Ask another staff member.",
  ],
  [
    "operator_actor_suspended",
    "keep",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  [
    "repost_not_found",
    "approve",
    `Repost atau permintaan tidak ditemukan. ${RELOAD_ID}`,
    `Repost or request not found. ${RELOAD_EN}`,
  ],
  [
    "repost_already_taken_down",
    "approve",
    `Repost ini sudah diturunkan. ${RELOAD_ID}`,
    `This repost has already been taken down. ${RELOAD_EN}`,
  ],
  [
    "repost_link_exists",
    "overturn",
    "Tautan repost ini sudah dipakai repost lain, jadi repost tidak bisa tayang lagi.",
    "A link of this repost is already used by another repost, so the repost cannot go live again.",
  ],
  [
    "operator_actor_is_target",
    "approve",
    "Akun ini tidak bisa memutuskan repost yang diunggahnya sendiri.",
    "You cannot decide on a repost that you uploaded.",
  ],
  [
    "operator_actor_not_found",
    "refuse",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    "overturn",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "repost_image_not_found",
    "overturn",
    `Gambar tidak ditemukan. ${RELOAD_ID}`,
    `Image not found. ${RELOAD_EN}`,
  ],
  [
    "a_code_without_a_sentence",
    "document",
    "Dokumen gagal dibuka. Coba lagi.",
    "Could not open the document. Try again.",
  ],
  ...(Object.keys(CONTROLS) as ControlName[]).map((name): [string, Receiver, string, string] => [
    "a_code_without_a_sentence",
    name,
    CONTROLS[name].fallback.id,
    CONTROLS[name].fallback.en,
  ]),
];

describe("every refusal in both languages", () => {
  it.each(REFUSALS)("%s on %s", async (code, receiver, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      cleanup();
      const refusal = () => json({ error: { code, message: "raw server text" } }, 409);

      if (receiver === "document") {
        stubWindowOpen(openedTab());
        documentAnswer = refusal;
        await showQueue(language, [claimFixture({ documentCount: 1 })]);
        openDocumentIn(language);
        await waitFor(() => expect(toastsOf("error")).toEqual([sentence]));
      } else {
        await showQueue(language, CONTROLS[receiver].items());
        decisionAnswer = refusal;
        const dialog = openControl(language, receiver);
        send(language, dialog, receiver);
        await waitFor(() =>
          expect(within(dialog).getByRole("alert").textContent).toContain(sentence),
        );
      }
      expect(screen.queryByText("raw server text")).toBeNull();
    }
  });
});

describe("a change of the language on the claim queue", () => {
  it("reads nothing again, keeps the pop-up open and shows the new language", async () => {
    const view = await showQueue("id", [disputedClaim()]);
    openControl("id", "overturn");
    const readsBefore = sent.length;

    view.rerender(queueIn("en"));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Registration link: Cabang Esai")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Pending claims" })).toBeTruthy();
    expect(sent).toHaveLength(readsBefore);
  });

  it.each([
    ["a refused read", () => json({}, 500), "Could not load the claim queue."],
    [
      "a broken connection",
      () => Promise.reject(new TypeError("network down")),
      "Could not load the queue because of a connection problem.",
    ],
  ])("says %s in the language of that moment", async (_name, answer, toast) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    queueAnswer = () => held.then(answer);
    const view = render(queueIn("id"));

    view.rerender(queueIn("en"));
    await act(async () => release());

    expect(await screen.findByText(toast)).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it("shows a refusal in the language on screen when the answer arrives", async () => {
    const view = await showQueue("id", [claimFixture()]);
    decisionAnswer = () => json({ error: { code: "host_trust_removed" } }, 409);
    openControl("id", "approve");
    view.rerender(queueIn("en"));

    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Setujui" }));

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "The claimant's trusted organizer status has been removed, so this claim cannot be approved.",
      ),
    );
  });
});

describe("a deleted account that made the first claim", () => {
  it.each([
    ["id", "Klaim pertama", /^Akun dihapus, /],
    ["en", "First claim", /^Deleted account, /],
  ] as const)("is named on the disputed claim in %s", async (language, label, firstClaimLine) => {
    const approvedClaim = {
      id: "claim_first",
      claimantName: "Akun dihapus",
      claimAction: "move" as const,
    };

    await showQueue(language, [disputedClaim({ approvedClaim })]);

    expect(valueOf(cardOf("Lomba Sengketa"), label)).toMatch(firstClaimLine);
  });
});

const LANGUAGE_NOTE = "Write in Indonesian. The reader gets this text as you type it.";

// The ids a field is described by that no element of the page has.
const missingDescriptionsOf = (field: HTMLElement): string[] =>
  (field.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((id) => id !== "" && document.getElementById(id) === null);

const openNoteOf = async (language: AppLanguage, name: ControlName): Promise<HTMLElement> => {
  await showQueue(language, CONTROLS[name].items());
  return openControl(language, name);
};

describe("the note on which language to write in, on the claim queue", () => {
  it.each(["refuse", "keep"] as const)(
    "describes the note of the %s pop-up on an English page",
    async (name) => {
      const dialog = await openNoteOf("en", name);

      const description = `${LANGUAGE_NOTE} 0 / 1000`;
      expect(within(dialog).getByRole("textbox", { description })).toBeTruthy();
    },
  );

  it.each(["refuse", "keep"] as const)(
    "leaves the note of the %s pop-up without it on an Indonesian page",
    async (name) => {
      const dialog = await openNoteOf("id", name);

      expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
      expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
      expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
    },
  );

  it("is not on the pop-up that approves a claim", async () => {
    const dialog = await openNoteOf("en", "approve");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });
});

// Two cabang with one prize each, so the second cabang is checked as the first is.
const openOverturnOfTwoBranches = async (language: AppLanguage): Promise<HTMLElement> => {
  const overturnContent = disputedClaim().overturnContent!;
  const categories = overturnContent.categories.map((category) => ({
    ...category,
    prizes: [{ title: "Juara 1", description: "Piala" }],
  }));
  await showQueue(language, [
    disputedClaim({ overturnContent: { ...overturnContent, categories } }),
  ]);
  return openControl(language, "overturn");
};

describe("the note on which language to write in, on the corrections of an overturn", () => {
  it("stands once and describes every prize and description field on an English page", async () => {
    const dialog = await openOverturnOfTwoBranches("en");

    const note = within(dialog).getByText(LANGUAGE_NOTE);
    for (const label of [
      "Prize name 1: Cabang Esai",
      "Prize 1: Cabang Esai",
      "Branch description: Cabang Esai",
      "Prize name 1: Cabang Poster",
      "Prize 1: Cabang Poster",
      "Branch description: Cabang Poster",
    ]) {
      const field = within(dialog).getByLabelText(label);
      expect(field.getAttribute("aria-describedby")?.split(" "), label).toContain(note.id);
      expect(missingDescriptionsOf(field), label).toEqual([]);
    }
    const address = within(dialog).getByLabelText("Registration link: Cabang Esai");
    expect(address.getAttribute("aria-describedby")).toBeNull();
  });

  it("leaves the corrections without it on an Indonesian page", async () => {
    const dialog = await openOverturnOfTwoBranches("id");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    for (const label of [
      "Nama hadiah 1: Cabang Esai",
      "Hadiah 1: Cabang Esai",
      "Deskripsi cabang: Cabang Poster",
    ]) {
      const field = within(dialog).getByLabelText(label);
      expect(missingDescriptionsOf(field), label).toEqual([]);
    }
  });
});
