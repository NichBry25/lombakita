// @vitest-environment jsdom

// The refusal of a removed link on the three surfaces that can receive it, in both languages: a
// restore on the takedown queue, an overturn on the claim queue and the repost form. The queues run
// inside the real language provider and pop-up provider, and fetch is the only stub.

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { toRefusal } from "@/components/reposts/repost-form-refusal";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { RepostClaimQueue, type ClaimQueueItem } from "./repost-claim-queue";
import { RepostTakedownQueue, type TakedownQueueRepost } from "./repost-takedown-queue";

const takenDownRepost: TakedownQueueRepost = {
  competitionId: "comp_down",
  title: "Repost Turun",
  channel: "staff_repost",
  takenDownKind: "staff",
  takenDownAt: "2027-01-06T03:00:00.000Z",
  linksReleasedAt: null,
  takenDownByClaim: false,
};

const disputedClaim: ClaimQueueItem = {
  id: "claim_2",
  status: "disputed",
  method: "staff_check",
  claimAction: "move",
  proofValue: null,
  emailDomainMatchesWebsite: false,
  createdAt: "2027-01-04T03:00:00.000Z",
  documentCount: 0,
  claimantName: "Rani Penyelenggara",
  claimantEmail: "rani@contoh.test",
  target: { displayName: "Himpunan Resmi", publicPath: "/institution/himpunan-resmi" },
  competition: {
    id: "comp_2",
    title: "Lomba Sengketa",
    publicPath: "/competitions/lombakita/lomba-sengketa",
    channel: "staff_repost",
    sourcePlatform: "other",
    sourceAccount: "@himpunanuji",
    originalPostUrl: "https://instagram.com/p/abc",
    organizerWebsiteUrl: "https://himpunan.test",
  },
  manualRepostMark: null,
  sourceChangedAfterPublishAt: null,
  staffCheck: "Pemeriksaan dasar uji.",
  approvedClaim: { id: "claim_first", claimantName: "Budi Pertama", claimAction: "move" },
  overturnContent: { images: [], categories: [], guidebooks: [] },
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let refusalBody: unknown = {};

vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  if ((init?.method ?? "GET") !== "GET") return json(refusalBody, 409);
  if (String(input).includes("claim")) {
    return json({ claims: [disputedClaim], total: 1 });
  }
  return json({ queue: { requests: [], takenDown: [takenDownRepost] }, total: 1 });
});

afterEach(cleanup);

// jsdom does no layout, so it has no scrollIntoView, which focusFirstInvalidField calls.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {};
});

const SERVER_SENTENCE = "Kalimat dari server.";

const removedLink = (details?: { reason: string; fields?: string[] }) => ({
  error: {
    code: "repost_link_removed",
    message: SERVER_SENTENCE,
    ...(details ? { details } : {}),
  },
});

type Surface = "takedownQueue" | "claimQueue" | "repostForm";

const FALLBACKS: Record<Surface, Record<AppLanguage, string>> = {
  takedownQueue: {
    id: "Repost gagal dipulihkan. Coba lagi.",
    en: "Could not restore the repost. Try again.",
  },
  claimQueue: {
    id: "Klaim pertama gagal dibatalkan. Coba lagi.",
    en: "Could not cancel the first claim. Try again.",
  },
  repostForm: { id: "Repost gagal disimpan.", en: "Could not save the repost." },
};

const sentenceOnQueue = async (
  queue: React.ReactNode,
  language: AppLanguage,
  button: Record<AppLanguage, string>,
): Promise<string> => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{queue}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
  const opener = await screen.findByRole("button", { name: button[language] });
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog");
  for (const textbox of within(dialog).queryAllByRole("textbox")) {
    if ((textbox as HTMLTextAreaElement).value === "") {
      fireEvent.change(textbox, { target: { value: "Alasan uji" } });
    }
  }
  fireEvent.click(within(dialog).getByRole("button", { name: button[language] }));
  const alert = await waitFor(() => within(dialog).getByRole("alert"));
  return alert.textContent ?? "";
};

const SURFACES: Record<Surface, (language: AppLanguage) => Promise<string>> = {
  takedownQueue: (language) =>
    sentenceOnQueue(<RepostTakedownQueue />, language, { id: "Pulihkan", en: "Restore" }),
  claimQueue: (language) =>
    sentenceOnQueue(<RepostClaimQueue />, language, {
      id: "Batalkan klaim pertama",
      en: "Cancel the first claim",
    }),
  repostForm: async (language) => {
    const response = json(refusalBody, 409);
    const refusal = await toRefusal(response, FALLBACKS.repostForm[language], language, {
      cabangCount: 1,
    });
    return refusal.message;
  },
};

const REASONS: [reason: string, indonesian: string, english: string][] = [
  [
    "organizer_request",
    "Tautan ini pernah diturunkan atas permintaan penyelenggara.",
    "This link was taken down before at the organizer's request.",
  ],
  [
    "open_request",
    "Tautan ini sudah dipakai info lomba yang sedang diminta penyelenggaranya untuk diturunkan.",
    "This link is already used by competition info with a takedown request that waits for a decision.",
  ],
  [
    "claimed",
    "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
    "This link is already used by competition info that its organizer has claimed.",
  ],
  [
    "staff",
    "Tautan ini sudah dipakai info lomba yang diturunkan tim Lombakita.",
    "This link is already used by competition info that Lombakita staff took down.",
  ],
];

const SURFACE_NAMES = Object.keys(SURFACES) as Surface[];

describe("every refusal in both languages", () => {
  const sentenceOn = async (surface: Surface, language: AppLanguage, body: unknown) => {
    cleanup();
    refusalBody = body;
    return SURFACES[surface](language);
  };

  describe.each(SURFACE_NAMES)("on the %s", (surface) => {
    it.each(REASONS)("words the reason %s", async (reason, indonesian, english) => {
      expect(await sentenceOn(surface, "id", removedLink({ reason }))).toContain(indonesian);
      expect(await sentenceOn(surface, "en", removedLink({ reason }))).toContain(english);
    });

    it("names the branch of the refused field", async () => {
      const details = { reason: "claimed", fields: ["categories.1.registrationUrl"] };

      expect(await sentenceOn(surface, "id", removedLink(details))).toContain(SERVER_SENTENCE);
      expect(await sentenceOn(surface, "en", removedLink(details))).toContain(
        "Branch 2: This link is already used by competition info that its organizer has claimed.",
      );
    });

    it.each([
      ["no reason", undefined],
      ["a reason without a sentence", { reason: "unlisted_reason" }],
    ])("answers %s with the server's words or the fallback", async (_name, details) => {
      expect(await sentenceOn(surface, "id", removedLink(details))).toContain(SERVER_SENTENCE);
      expect(await sentenceOn(surface, "en", removedLink(details))).toContain(
        FALLBACKS[surface].en,
      );
    });
  });
});
