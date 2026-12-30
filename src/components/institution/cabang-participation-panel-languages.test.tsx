// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CabangParticipationPanel } from "./cabang-participation-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/institution/seed-academy/competitions/lomba/participants",
}));

const SUMMARY = {
  minimumParticipantEntries: 5,
  participantEntryCount: 2,
  state: "decision_due" as const,
  canCancel: true,
  canConfirmProceed: true,
};

const BUTTONS = {
  id: { proceed: "Tetap jalankan", cancel: "Batalkan" },
  en: { proceed: "Go ahead", cancel: "Cancel branch" },
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

type Panel = { isOnlyCabang?: boolean; isFrozen?: boolean; language?: AppLanguage };

const show = ({ isOnlyCabang = false, isFrozen = false, language = "en" }: Panel = {}) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CabangParticipationPanel
          institutionSlug="seed-academy"
          competitionId="comp_1"
          categoryId="cat_1"
          categoryTitle="Biologi"
          summary={SUMMARY}
          isFrozen={isFrozen}
          isOnlyCabang={isOnlyCabang}
          expectedUserId="org_1"
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const answerWith = (answer: () => Promise<Response>) => {
  vi.stubGlobal("fetch", vi.fn(answer));
};

const ask = async (button: string, role: "alertdialog" | "dialog") => {
  fireEvent.click(screen.getByRole("button", { name: button }));
  return screen.findByRole(role);
};

const decide = async (button: string, role: "alertdialog" | "dialog") => {
  const dialog = await ask(button, role);
  fireEvent.click(within(dialog).getByRole("button", { name: button }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the participation decision of a branch in English", () => {
  it("names the state and the count", () => {
    show();

    expect(screen.getByRole("heading", { name: "Awaiting decision" })).toBeTruthy();
    expect(screen.getByText("2", { selector: ".data-text" }).parentElement?.textContent).toBe(
      "2 of 5 registrations",
    );
    expect(
      screen.getByText("One individual participant or one team counts as one registration."),
    ).toBeTruthy();
  });

  it("says why a frozen competition takes no decision", () => {
    show({ isFrozen: true });

    expect(
      screen.getByText(
        "Staff are checking this competition. Changes can be made after the check is finished.",
      ),
    ).toBeTruthy();
  });

  it.each([
    [
      false,
      "Go ahead with this branch?",
      "You confirm that the branch Biologi goes ahead although the minimum number of participants has not been reached. After that, this branch cannot be canceled for having too few participants.",
    ],
    [
      true,
      "Go ahead with this competition?",
      "You confirm that this competition goes ahead although the minimum number of participants has not been reached. After that, it cannot be canceled for having too few participants.",
    ],
  ])("asks before it goes ahead (only branch %s)", async (isOnlyCabang, title, body) => {
    show({ isOnlyCabang });

    const dialog = await ask("Go ahead", "dialog");

    expect(within(dialog).getByText(title)).toBeTruthy();
    expect(within(dialog).getByText(body)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
  });

  it.each([
    [
      false,
      "Cancel branch",
      "Cancel this branch?",
      "The minimum number of participants of the branch Biologi has not been reached. All active registrations in this branch are canceled, any teams are disbanded and the participants are notified. If participants have already transferred a registration fee, that money is with the organizer and is not returned automatically. Other branches are not affected. If no other branch is left, the whole competition is canceled. This cannot be undone.",
    ],
    [
      true,
      "Cancel competition",
      "Cancel this competition?",
      "The minimum number of participants of this competition has not been reached. All active registrations are canceled, any teams are disbanded and the participants are notified. If participants have already transferred a registration fee, that money is with the organizer and is not returned automatically. This cannot be undone.",
    ],
  ])("asks before it cancels (only branch %s)", async (isOnlyCabang, button, title, body) => {
    show({ isOnlyCabang });

    const dialog = await ask(button, "alertdialog");

    expect(within(dialog).getByText(title)).toBeTruthy();
    expect(within(dialog).getByText(body)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
  });

  it.each([
    ["Go ahead", "dialog", false, false, "Branch confirmed to go ahead."],
    ["Go ahead", "dialog", true, false, "Competition confirmed to go ahead."],
    ["Cancel branch", "alertdialog", false, false, "Branch canceled."],
    [
      "Cancel branch",
      "alertdialog",
      false,
      true,
      "Branch canceled. All branches are canceled, so the competition is canceled too.",
    ],
    ["Cancel competition", "alertdialog", true, true, "Competition canceled."],
  ] as const)(
    "%s (%s, only branch %s, competition canceled %s)",
    async (button, role, isOnlyCabang, competitionCancelled, sentence) => {
      answerWith(async () => jsonResponse(200, { competitionCancelled }));
      show({ isOnlyCabang });

      await decide(button, role);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it("says a lost connection", async () => {
    answerWith(async () => {
      throw new Error("offline");
    });
    show();

    await decide("Cancel branch", "alertdialog");

    expect(
      await screen.findByText("Could not send the request because of a connection problem."),
    ).toBeTruthy();
  });
});

describe("every refusal in both languages", () => {
  const REFUSALS: [string, string, string][] = [
    ["competition_not_found", "Lomba tidak ditemukan.", "Competition not found."],
    [
      "forbidden",
      "Hanya pemilik dan staf institusi yang dapat memutuskan kelanjutan lomba.",
      "Only an owner or staff member of the institution can decide whether the competition goes ahead.",
    ],
    [
      "competition_already_cancelled",
      "Lomba ini sudah dibatalkan.",
      "This competition is already canceled.",
    ],
    [
      "competition_frozen",
      "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.",
      "Staff are checking this competition. Changes can be made after the check is finished.",
    ],
    [
      "competition_participation_decision_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat memutuskan kelanjutan lomba ini. Jika ada pemilik atau staf lain di institusi ini, mereka dapat memutuskannya.",
      "Staff removed the trusted status of your account, so you cannot decide whether this competition goes ahead. If this institution has another owner or staff member, they can decide it.",
    ],
    [
      "competition_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "competition_participation_decision_unavailable",
      "Keputusan kelanjutan belum tersedia atau sudah diambil. Muat ulang halaman lalu coba lagi.",
      "The decision about going ahead is not available yet or has already been made. Reload the page, then try again.",
    ],
    [
      "competition_participation_not_configured",
      "Lomba ini tidak memiliki syarat minimum peserta, jadi tidak perlu keputusan kelanjutan.",
      "This competition has no minimum participant requirement, so no decision about going ahead is needed.",
    ],
    [
      "a_code_without_a_sentence",
      "Keputusan gagal disimpan. Coba lagi.",
      "Could not save the decision. Try again.",
    ],
  ];

  const CASES = REFUSALS.flatMap(([code, indonesian, english]) => [
    { code, language: "id" as const, sentence: indonesian },
    { code, language: "en" as const, sentence: english },
  ]);

  it.each(CASES)("$code in $language", async ({ code, language, sentence }) => {
    answerWith(async () => jsonResponse(409, { error: { code, message: "x" } }));
    show({ language });

    await decide(BUTTONS[language].cancel, "alertdialog");

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

const BRANCH_DECISION_WORDING = [
  {
    language: "id",
    proceed: "Tetap jalankan",
    dismiss: "Batal",
    cancelOfOne: "Batalkan",
    cancelOfTwo: "Batalkan",
    cancelBranchBody:
      "Minimum peserta cabang Biologi belum tercapai. Semua pendaftaran aktif di cabang ini dibatalkan, tim yang ada dibubarkan, dan peserta diberi tahu. Jika ada peserta yang sudah mentransfer biaya pendaftaran, uangnya ada pada penyelenggara dan tidak dikembalikan otomatis. Cabang lain tidak terpengaruh. Jika tidak ada cabang lain yang tersisa, seluruh lomba dibatalkan. Tindakan ini tidak dapat dibatalkan.",
  },
  {
    language: "en",
    proceed: "Go ahead",
    dismiss: "Go back",
    cancelOfOne: "Cancel competition",
    cancelOfTwo: "Cancel branch",
    cancelBranchBody:
      "The minimum number of participants of the branch Biologi has not been reached. All active registrations in this branch are canceled, any teams are disbanded and the participants are notified. If participants have already transferred a registration fee, that money is with the organizer and is not returned automatically. Other branches are not affected. If no other branch is left, the whole competition is canceled. This cannot be undone.",
  },
] as const;

describe("the words of a branch decision in both languages", () => {
  it.each(BRANCH_DECISION_WORDING)(
    "holds the whole sentence of the pop-up that cancels a branch in $language",
    async ({ language, cancelOfTwo, cancelBranchBody }) => {
      show({ language });

      const dialog = await ask(cancelOfTwo, "alertdialog");

      expect(within(dialog).getByText(cancelBranchBody)).toBeTruthy();
    },
  );

  it.each(BRANCH_DECISION_WORDING)(
    "dismisses the pop-up for going ahead in $language",
    async ({ language, proceed, dismiss }) => {
      show({ language });

      const dialog = await ask(proceed, "dialog");

      expect(within(dialog).getByRole("button", { name: dismiss })).toBeTruthy();
    },
  );

  it.each(
    BRANCH_DECISION_WORDING.flatMap(({ language, cancelOfOne, cancelOfTwo }) => [
      { language, branches: 1, isOnlyCabang: true, text: cancelOfOne },
      { language, branches: 2, isOnlyCabang: false, text: cancelOfTwo },
    ]),
  )(
    "names the cancel button of a competition with $branches branches in $language",
    ({ language, isOnlyCabang, text }) => {
      show({ language, isOnlyCabang });

      expect(screen.getByRole("button", { name: text })).toBeTruthy();
    },
  );
});

describe("a sentence any route can send, on a branch decision in English", () => {
  it("reads in English", async () => {
    answerWith(async () => jsonResponse(401, { error: { code: "unauthenticated" } }));
    show();

    await decide(BUTTONS.en.cancel, "alertdialog");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
