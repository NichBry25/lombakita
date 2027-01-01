// @vitest-environment jsdom

// The staff Penurunan queue on an English page, inside the real language provider and the real
// pop-up provider. fetch is the only stub.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { CabangCorrectionContent } from "./repost-cabang-corrections";
import {
  RepostTakedownQueue,
  type RepostTakedownQueueSection,
  type TakedownQueueItems,
  type TakedownQueueRepost,
  type TakedownQueueRequest,
} from "./repost-takedown-queue";

const requestFixture = (overrides: Partial<TakedownQueueRequest> = {}): TakedownQueueRequest => ({
  id: "req_1",
  competitionId: "comp_1",
  title: "Lomba Seluruh",
  publicPath: "/competitions/lombakita/lomba-seluruh",
  channel: "staff_repost",
  scope: "whole_listing",
  requesterEmail: "penyelenggara@contoh.test",
  reason: "Alasan yang diketik pemohon",
  createdAt: "2027-01-04T03:00:00.000Z",
  contact: null,
  contactChoices: [],
  repostContent: null,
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

const contactRequest = (overrides: Partial<TakedownQueueRequest> = {}): TakedownQueueRequest =>
  requestFixture({
    id: "req_2",
    competitionId: "comp_2",
    title: "Lomba Kontak",
    channel: "manual_repost",
    scope: "own_contact_only",
    contact: { id: "contact_1", name: "Sari Panitia", roleLabel: "Humas" },
    repostContent: {
      images: [{ id: "image_1", position: 0, previewUrl: "https://files.test/satu.png" }],
      categories: [
        cabangFixture({
          id: "category_1",
          title: "Cabang Esai",
          description: "Deskripsi esai.",
          prizes: [{ title: "Juara 1", description: "Rp 1.000.000" }],
        }),
        cabangFixture({ id: "category_2", title: "Cabang Poster" }),
      ],
      guidebooks: [{ name: "Panduan esai", url: "https://lomba.test/panduan", file: null }],
      stages: [],
    },
    ...overrides,
  });

const repostFixture = (overrides: Partial<TakedownQueueRepost> = {}): TakedownQueueRepost => ({
  competitionId: "comp_down",
  title: "Repost Turun",
  channel: "staff_repost",
  takenDownKind: "staff",
  takenDownAt: "2027-01-06T03:00:00.000Z",
  linksReleasedAt: null,
  takenDownByClaim: false,
  ...overrides,
});

const sent: { url: string; method: string }[] = [];
let queue: TakedownQueueItems = { requests: [], takenDown: [] };
let queueAnswer: () => Response | Promise<Response>;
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
  return method === "GET" ? queueAnswer() : decisionAnswer();
});

const resetAnswers = () => {
  cleanup();
  sent.length = 0;
  queue = { requests: [], takenDown: [] };
  queueAnswer = () => json({ queue, total: 1 });
  decisionAnswer = () => json({});
};

resetAnswers();
afterEach(resetAnswers);

// jsdom does no layout, so it has no scrollIntoView, which focusFirstInvalidField calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

const queueIn = (language: AppLanguage, section?: RepostTakedownQueueSection) => (
  <LanguageProvider language={language}>
    <UIPrimitivesProvider>
      <RepostTakedownQueue section={section} />
    </UIPrimitivesProvider>
  </LanguageProvider>
);

const HEADING = { en: "Takedown requests", id: "Permintaan penurunan" } as const;

const showQueue = async (language: AppLanguage, items: Partial<TakedownQueueItems>) => {
  queue = { requests: [], takenDown: [], ...items };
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

type ControlName = "takeDown" | "removeContact" | "dismiss" | "release" | "restore";

const CONTROLS: Record<
  ControlName,
  {
    items: () => Partial<TakedownQueueItems>;
    card: string;
    cardButton: Record<AppLanguage, string>;
    primary: Record<AppLanguage, string>;
    title: string;
    sentence: string;
    done: string;
    fallback: Record<AppLanguage, string>;
    needsNote: boolean;
  }
> = {
  takeDown: {
    items: () => ({ requests: [requestFixture()] }),
    card: "Lomba Seluruh",
    cardButton: { en: "Take down repost", id: "Turunkan repost" },
    primary: { en: "Take down repost", id: "Turunkan repost" },
    title: "Take down this repost?",
    sentence:
      "The repost leaves the lists, its page and the search. All of its contacts are deleted and all requests that are still open for this repost are closed.",
    done: "Repost taken down.",
    fallback: {
      en: "Could not take down the repost. Try again.",
      id: "Repost gagal diturunkan. Coba lagi.",
    },
    needsNote: true,
  },
  removeContact: {
    items: () => ({ requests: [contactRequest()] }),
    card: "Lomba Kontak",
    cardButton: { en: "Delete contact", id: "Hapus kontak" },
    primary: { en: "Delete contact", id: "Hapus kontak" },
    title: "Delete this contact?",
    sentence:
      "Only the requested contact is deleted. You can correct the images, descriptions, registration steps and terms, competition documents, prizes, venue, price names and other dates here. From now on an uploader who is not staff can no longer change the contacts, images, descriptions, registration steps and terms, competition documents, prizes, venue, price names or other dates.",
    done: "Contact deleted.",
    fallback: {
      en: "Could not delete the contact. Try again.",
      id: "Kontak gagal dihapus. Coba lagi.",
    },
    needsNote: false,
  },
  dismiss: {
    items: () => ({ requests: [requestFixture()] }),
    card: "Lomba Seluruh",
    cardButton: { en: "Reject", id: "Tolak" },
    primary: { en: "Reject", id: "Tolak" },
    title: "Reject this request?",
    sentence: "This request is closed without changing the repost.",
    done: "Request rejected.",
    fallback: {
      en: "Could not reject the request. Try again.",
      id: "Permintaan gagal ditolak. Coba lagi.",
    },
    needsNote: false,
  },
  release: {
    items: () => ({ takenDown: [repostFixture()] }),
    card: "Repost Turun",
    cardButton: { en: "Release links", id: "Bebaskan tautan" },
    primary: { en: "Release links", id: "Bebaskan tautan" },
    title: "Release the links of this repost?",
    sentence:
      "The links of this repost can be used again by another repost. This does not bring the repost back.",
    done: "Links released.",
    fallback: {
      en: "Could not release the links. Try again.",
      id: "Tautan gagal dibebaskan. Coba lagi.",
    },
    needsNote: false,
  },
  restore: {
    items: () => ({ takenDown: [repostFixture()] }),
    card: "Repost Turun",
    cardButton: { en: "Restore", id: "Pulihkan" },
    primary: { en: "Restore", id: "Pulihkan" },
    title: "Restore this repost?",
    sentence:
      "The repost is live again in the lists and the search. Its contacts have been deleted and do not come back.",
    done: "Repost restored.",
    fallback: {
      en: "Could not restore the repost. Try again.",
      id: "Repost gagal dipulihkan. Coba lagi.",
    },
    needsNote: false,
  },
};

const openControl = (language: AppLanguage, name: ControlName): HTMLElement => {
  const control = CONTROLS[name];
  const card = cardOf(control.card);
  fireEvent.click(within(card).getByRole("button", { name: control.cardButton[language] }));
  return screen.getByRole("dialog");
};

const send = (language: AppLanguage, dialog: HTMLElement, name: ControlName) => {
  const control = CONTROLS[name];
  if (control.needsNote) {
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Alasan uji" } });
  }
  fireEvent.click(within(dialog).getByRole("button", { name: control.primary[language] }));
};

describe("the takedown queue while it loads or fails, on an English page", () => {
  it("names the loading state", () => {
    queueAnswer = () => new Promise<Response>(() => {});
    render(queueIn("en"));

    expect(screen.getByRole("status").getAttribute("aria-label")).toBe(
      "Loading the takedown queue",
    );
  });

  it.each([
    ["a failed answer", () => json({}, 500), "Could not load the takedown queue."],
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
    await showQueue("en", {});

    expect(textsOf("section > h2")).toEqual(["Takedown requests", "Reposts taken down"]);
    expect(screen.getAllByText("The queue is empty")).toHaveLength(2);
    expect(screen.getByText("No takedown requests are waiting.")).toBeTruthy();
    expect(screen.getByText("No reposts have been taken down yet.")).toBeTruthy();
  });

  it("names the pages of one list", async () => {
    queueAnswer = () => json({ queue: { requests: [], takenDown: [] }, total: 21 });
    render(queueIn("en", "takenDown"));

    expect(await screen.findByRole("navigation", { name: "Takedown queue pages" })).toBeTruthy();
  });
});

describe("the entries of the takedown queue on an English page", () => {
  it("names everything a request shows", async () => {
    await showQueue("en", { requests: [requestFixture()] });

    const card = cardOf("Lomba Seluruh");
    expect(textsOf(".muted-copy", card)).toEqual(["Staff repost"]);
    expect(textsOf("dt", card)).toEqual(["Requested", "Requester's email", "Reason", "Sent"]);
    expect(textsOf("dd", card).slice(0, 3)).toEqual([
      "The whole repost",
      "penyelenggara@contoh.test",
      "Alasan yang diketik pemohon",
    ]);
    for (const name of ["Take down repost", "Reject"]) {
      expect(within(card).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(card).getByRole("link", { name: "Open repost" }).getAttribute("href")).toBe(
      "/admin/reposts/comp_1",
    );
    expect(within(card).getByRole("link", { name: "Lomba Seluruh" }).getAttribute("href")).toBe(
      "/en/competitions/lombakita/lomba-seluruh",
    );
  });

  it("names the contact of a request and says when it has changed", async () => {
    await showQueue("en", {
      requests: [
        contactRequest(),
        contactRequest({ id: "req_3", title: "Lomba Berubah", contact: null }),
      ],
    });

    const card = cardOf("Lomba Kontak");
    expect(textsOf(".muted-copy", card)).toEqual(["Uploader's repost"]);
    expect(textsOf("dt", card)).toContain("Contact");
    expect(textsOf("dd", card)).toContain("One contact");
    expect(within(card).getByRole("button", { name: "Delete contact" })).toBeTruthy();
    expect(within(cardOf("Lomba Berubah")).getByText("The contact has changed")).toBeTruthy();
  });

  it.each([
    ["staff", "By staff"],
    ["organizer_request", "At the request of the organizer"],
    ["poster", "By the uploader"],
  ] as const)("says who took a repost down: %s", async (takenDownKind, line) => {
    await showQueue("en", { takenDown: [repostFixture({ takenDownKind })] });

    const card = cardOf("Repost Turun");
    expect(textsOf("dt", card)).toEqual(["Taken down", "Date"]);
    expect(textsOf("dd", card)[0]).toBe(line);
  });

  it("names a released link and the buttons of a repost that is down", async () => {
    await showQueue("en", {
      takenDown: [
        repostFixture({ channel: "hosted" }),
        repostFixture({
          competitionId: "comp_released",
          title: "Repost Bebas",
          linksReleasedAt: "2027-01-08T03:00:00.000Z",
        }),
      ],
    });

    const card = cardOf("Repost Turun");
    expect(textsOf(".muted-copy", card)).toEqual(["Managed on Lombakita"]);
    for (const name of ["Release links", "Restore"]) {
      expect(within(card).getByRole("button", { name })).toBeTruthy();
    }
    expect(textsOf("dt", cardOf("Repost Bebas"))).toContain("Links released");
  });
});

describe("the actions of the takedown queue on an English page", () => {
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

  it("names the take down form", async () => {
    await showQueue("en", { requests: [requestFixture()] });

    const dialog = openControl("en", "takeDown");

    expect(within(dialog).getByLabelText(/^Note/)).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Release links" })).toBeTruthy();
    expect(
      within(dialog).getByText(
        "The registration link and the source post can be used again, for example by an organizer who wants to post this competition themselves.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Take down repost" }));
    expect(await within(dialog).findByText("Write a note, up to 1,000 characters.")).toBeTruthy();
  });

  it("names the contact removal form", async () => {
    await showQueue("en", { requests: [contactRequest()] });

    const dialog = openControl("en", "removeContact");

    expect(within(dialog).getByRole("img", { name: "Image 1" })).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Delete image 1" })).toBeTruthy();
    expect(within(dialog).getByRole("checkbox", { name: "Delete link Panduan esai" })).toBeTruthy();
    const guidebooks = within(dialog).getByRole("group", { name: "Competition documents" });
    expect(within(guidebooks).getByLabelText("Competition document name 1")).toBeTruthy();
    expect(within(dialog).getByLabelText("Registration link: Cabang Esai")).toBeTruthy();
    expect(within(dialog).getByLabelText("Prize name 1: Cabang Esai")).toBeTruthy();
    expect(within(dialog).getByLabelText("Branch description: Cabang Poster")).toBeTruthy();
    expect(within(dialog).getByLabelText("Note")).toBeTruthy();
  });

  it("names the pick of a contact that has changed", async () => {
    await showQueue("en", {
      requests: [
        contactRequest({
          contact: null,
          contactChoices: [{ id: "contact_9", name: "Budi Panitia", roleLabel: "Ketua" }],
          repostContent: {
            images: [],
            categories: [cabangFixture()],
            guidebooks: [],
            stages: [],
          },
        }),
      ],
    });

    const dialog = openControl("en", "removeContact");

    expect(
      within(dialog).getByText(
        "The requested contact has changed since the request was sent. Choose the contact that has to be deleted.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("combobox", { name: /Contact to remove/ })).toBeTruthy();
    expect(within(dialog).getByLabelText("Short description")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete contact" }));
    expect(await within(dialog).findByText("Choose the contact to delete.")).toBeTruthy();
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
    await showQueue("en", { takenDown: [repostFixture()] });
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
    const dialog = openControl("en", "restore");

    send("en", dialog, "restore");

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "This link is already used by competition info that its organizer has claimed.",
      ),
    );
  });

  it.each([
    [
      "repost_invalid_value",
      { fields: ["categories.0.prizes.0.description"], reason: "prize_holds_contact" },
      "A prize row cannot hold a link, an account name or a phone number.",
    ],
    [
      "repost_cabang_link_required",
      {},
      "A branch needs a registration link or registration steps and terms.",
    ],
  ])("words a refused correction of a branch, %s", async (code, details, sentence) => {
    await showQueue("en", CONTROLS.removeContact.items());
    decisionAnswer = () => json({ error: { code, message: "Kalimat dari server.", details } }, 409);
    const dialog = openControl("en", "removeContact");

    send("en", dialog, "removeContact");

    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toContain(sentence));
    expect(screen.queryByText("Kalimat dari server.")).toBeNull();
  });
});

const RELOAD_ID = "Muat ulang halaman untuk melihat antrean terbaru.";
const RELOAD_EN = "Reload the page to see the latest queue.";

const REFUSALS: [string, ControlName, string, string][] = [
  [
    "repost_not_found",
    "takeDown",
    `Repost atau permintaan tidak ditemukan. ${RELOAD_ID}`,
    `Repost or request not found. ${RELOAD_EN}`,
  ],
  [
    "repost_invalid_value",
    "takeDown",
    "Isi catatan, maksimal 1000 karakter.",
    "Write a note, up to 1,000 characters.",
  ],
  [
    "repost_request_not_open",
    "dismiss",
    `Permintaan ini sudah diputuskan. ${RELOAD_ID}`,
    `This request has already been decided. ${RELOAD_EN}`,
  ],
  [
    "repost_already_taken_down",
    "takeDown",
    `Repost ini sudah diturunkan. ${RELOAD_ID}`,
    `This repost has already been taken down. ${RELOAD_EN}`,
  ],
  [
    "repost_contact_changed",
    "removeContact",
    `Kontak sudah berubah. ${RELOAD_ID}`,
    `The contact has changed. ${RELOAD_EN}`,
  ],
  [
    "repost_image_not_found",
    "removeContact",
    `Gambar tidak ditemukan. ${RELOAD_ID}`,
    `Image not found. ${RELOAD_EN}`,
  ],
  [
    "repost_not_taken_down",
    "release",
    `Repost ini belum diturunkan. ${RELOAD_ID}`,
    `This repost has not been taken down. ${RELOAD_EN}`,
  ],
  [
    "repost_not_restorable",
    "restore",
    "Repost ini tidak bisa dipulihkan.",
    "This repost cannot be restored.",
  ],
  [
    "repost_link_exists",
    "restore",
    "Tautan repost ini sudah dipakai repost lain, jadi repost tidak bisa tayang lagi.",
    "A link of this repost is already used by another repost, so the repost cannot go live again.",
  ],
  [
    "operator_actor_conflicted",
    "takeDown",
    "Anda tidak bisa memutuskan repost ini karena Anda terkait dengan institusinya. Panggil staf lain.",
    "You cannot decide on this repost because you are connected to its institution. Ask another staff member.",
  ],
  [
    "operator_actor_is_target",
    "dismiss",
    "Akun ini tidak bisa memutuskan repost yang diunggahnya sendiri.",
    "You cannot decide on a repost that you uploaded.",
  ],
  [
    "operator_actor_not_found",
    "release",
    "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
    "Your account was not found. Sign in again to continue.",
  ],
  [
    "operator_actor_not_platform_ops",
    "restore",
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
    "Your account no longer has the role that this action needs.",
  ],
  [
    "operator_actor_suspended",
    "removeContact",
    "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
    "Your account is suspended by Lombakita staff.",
  ],
  ...(Object.keys(CONTROLS) as ControlName[]).map((name): [string, ControlName, string, string] => [
    "a_code_without_a_sentence",
    name,
    CONTROLS[name].fallback.id,
    CONTROLS[name].fallback.en,
  ]),
];

describe("every refusal in both languages", () => {
  it.each(REFUSALS)("%s on %s", async (code, name, indonesian, english) => {
    for (const [language, sentence] of [
      ["id", indonesian],
      ["en", english],
    ] as const) {
      cleanup();
      await showQueue(language, CONTROLS[name].items());
      decisionAnswer = () => json({ error: { code, message: "raw server text" } }, 409);
      const dialog = openControl(language, name);

      send(language, dialog, name);

      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toContain(sentence),
      );
      expect(screen.queryByText("raw server text")).toBeNull();
    }
  });
});

describe("a change of the language on the takedown queue", () => {
  it("reads nothing again, keeps the pop-up open and shows the new language", async () => {
    const view = await showQueue("id", { requests: [requestFixture()] });
    openControl("id", "takeDown");
    const readsBefore = sent.length;

    view.rerender(queueIn("en"));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("checkbox", { name: "Release links" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Takedown requests" })).toBeTruthy();
    expect(sent).toHaveLength(readsBefore);
  });

  it.each([
    ["a refused read", () => json({}, 500), "Could not load the takedown queue."],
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
    const view = await showQueue("id", { requests: [requestFixture()] });
    decisionAnswer = () => json({ error: { code: "repost_not_restorable" } }, 409);
    openControl("id", "takeDown");
    view.rerender(queueIn("en"));

    const dialog = screen.getByRole("dialog");
    // The buttons of a pop-up keep the words they opened with.
    send("id", dialog, "takeDown");

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "This repost cannot be restored.",
      ),
    );
  });
});

describe("a refusal that any route can send, on a decision", () => {
  it("is said in English", async () => {
    const [, name] = REFUSALS[0]!;
    await showQueue("en", CONTROLS[name].items());
    decisionAnswer = () => json({ error: { code: "unauthenticated" } }, 401);
    const dialog = openControl("en", name);

    send("en", dialog, name);

    await waitFor(() =>
      expect(within(dialog).getByRole("alert").textContent).toContain(
        "Your session has ended. Sign in again, then try again.",
      ),
    );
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

const openTakeDownOf = async (
  language: AppLanguage,
  channel: TakedownQueueRequest["channel"],
): Promise<HTMLElement> => {
  await showQueue(language, { requests: [requestFixture({ channel })] });
  return openControl(language, "takeDown");
};

// Two cabang with one prize each, so the second cabang is checked as the first is.
const openRemovalOfTwoBranches = async (language: AppLanguage): Promise<HTMLElement> => {
  const prizes = [{ title: "Juara 1", description: "Piala" }];
  const categories = [
    cabangFixture({ id: "category_1", title: "Cabang Esai", prizes }),
    cabangFixture({ id: "category_2", title: "Cabang Poster", prizes }),
  ];
  const repostContent = { images: [], categories, guidebooks: [], stages: [] };
  const request = contactRequest({ repostContent });
  await showQueue(language, { requests: [request] });
  return openControl(language, "removeContact");
};

describe("the note on which language to write in, on the takedown queue", () => {
  it("describes the note of a manual repost takedown on an English page", async () => {
    const dialog = await openTakeDownOf("en", "manual_repost");

    const description = `${LANGUAGE_NOTE} 0 / 1000`;
    expect(within(dialog).getByRole("textbox", { description })).toBeTruthy();
  });

  it.each([
    ["id", "manual_repost"],
    ["en", "staff_repost"],
    ["id", "staff_repost"],
  ] as const)("has no note on a takedown, %s page, %s", async (language, channel) => {
    const dialog = await openTakeDownOf(language, channel);

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });

  it("stands once and describes every field with typed text of a cabang", async () => {
    const dialog = await openRemovalOfTwoBranches("en");

    const note = within(dialog).getByText(LANGUAGE_NOTE);
    for (const label of [
      "Prize name 1: Cabang Esai",
      "Prize 1: Cabang Esai",
      "Branch description: Cabang Esai",
      "Registration steps and terms: Cabang Esai",
      "Prize name 1: Cabang Poster",
      "Prize 1: Cabang Poster",
      "Branch description: Cabang Poster",
      "Registration steps and terms: Cabang Poster",
    ]) {
      const field = within(dialog).getByLabelText(label);
      expect(field.getAttribute("aria-describedby")?.split(" "), label).toContain(note.id);
      expect(missingDescriptionsOf(field), label).toEqual([]);
    }
    const address = within(dialog).getByLabelText("Registration link: Cabang Esai");
    expect(address.getAttribute("aria-describedby")).toBeNull();
  });

  it("leaves a correction without it on an Indonesian page", async () => {
    const dialog = await openRemovalOfTwoBranches("id");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    for (const label of [
      "Nama hadiah 1: Cabang Esai",
      "Hadiah 1: Cabang Esai",
      "Deskripsi cabang: Cabang Poster",
      "Cara/ketentuan mendaftar: Cabang Poster",
    ]) {
      const field = within(dialog).getByLabelText(label);
      expect(missingDescriptionsOf(field), label).toEqual([]);
    }
  });

  it("is not on the pop-up that rejects a request", async () => {
    const dialog = await openNoteOf("en", "dismiss");

    expect(within(dialog).queryByText(LANGUAGE_NOTE)).toBeNull();
    expect(within(dialog).getByRole("textbox", { description: "0 / 1000" })).toBeTruthy();
    expect(missingDescriptionsOf(within(dialog).getByRole("textbox"))).toEqual([]);
  });
});
