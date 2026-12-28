// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/competitions/acme/lomba-1",
  useRouter: () => router,
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({ data: null, status: "unauthenticated" }),
}));

import { AppProviders } from "@/app/providers";
import { LanguageSwitch } from "@/components/language/language-switch";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionReviewForm } from "./competition-review-form";

const PAGE_WORDS = {
  id: {
    otherOption: "English",
    addressInOther: "/en/competitions/acme/lomba-1",
    pageAddress: "/competitions/acme/lomba-1",
    title: "Ganti bahasa sekarang?",
    body: "Halaman ini akan dimuat ulang. Isian ulasan yang belum terkirim akan hilang.",
    cancel: "Batal",
    change: "Ganti bahasa",
    reviewField: /^Ulasan/,
    send: "Kirim",
    sent: "Ulasan terkirim. Terima kasih!",
  },
  en: {
    otherOption: "Indonesian",
    addressInOther: "/competitions/acme/lomba-1",
    pageAddress: "/en/competitions/acme/lomba-1",
    title: "Change the language now?",
    body: "This page will load again. Anything in your review that you have not sent will be lost.",
    cancel: "Cancel",
    change: "Change the language",
    reviewField: /^Review/,
    send: "Send",
    sent: "Review sent. Thank you!",
  },
} as const;

const PAGE_LANGUAGES = ["id", "en"] as const;

type StoredReview = { stars: number; body: string | null } | null;

const send = vi.fn();
const loadAddress = vi.fn();
const spyOnCookieWrites = () => vi.spyOn(document, "cookie", "set");
let writtenCookie: ReturnType<typeof spyOnCookieWrites>;

const popUp = () => screen.queryByRole("alertdialog");
const titleOfPopUp = () => popUp()?.querySelector(".modal-title")?.textContent;
const bodyOfPopUp = () => popUp()?.querySelector(".modal-body")?.textContent;
const popUpButtonNames = () =>
  Array.from(popUp()!.querySelectorAll("button"), (button) => button.textContent);

beforeEach(() => {
  send.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", send);
  writtenCookie = spyOnCookieWrites();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const competitionPage = (language: AppLanguage, storedReview: StoredReview) => (
  <AppProviders language={language}>
    <LanguageSwitch />
    <CompetitionReviewForm
      competitionId="comp_1"
      expectedUserId="user_1"
      initialReview={storedReview}
    />
  </AppProviders>
);

function openCompetitionPage(language: AppLanguage, storedReview: StoredReview = null) {
  vi.stubGlobal("location", {
    pathname: PAGE_WORDS[language].pageAddress,
    search: "",
    hash: "",
    assign: loadAddress,
    reload: vi.fn(),
  });
  return render(competitionPage(language, storedReview));
}

const reviewField = (language: AppLanguage) =>
  screen.getByRole("textbox", { name: PAGE_WORDS[language].reviewField });

const typeReview = (language: AppLanguage, text: string) =>
  fireEvent.change(reviewField(language), { target: { value: text } });

const giveHalfAStarLess = () => fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowLeft" });

const giveHalfAStarMore = () =>
  fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });

const pressTheOtherLanguage = (language: AppLanguage) =>
  fireEvent.click(screen.getByRole("radio", { name: PAGE_WORDS[language].otherOption }));

function expectTheQuestion(language: AppLanguage) {
  const words = PAGE_WORDS[language];
  expect(titleOfPopUp()).toBe(words.title);
  expect(bodyOfPopUp()).toBe(words.body);
  expect(popUpButtonNames()).toEqual([words.cancel, words.change]);
  expect(writtenCookie).not.toHaveBeenCalled();
  expect(loadAddress).not.toHaveBeenCalled();
}

function expectChangedWithoutAsking(language: AppLanguage) {
  expect(popUp()).toBeNull();
  expect(loadAddress.mock.calls).toEqual([[PAGE_WORDS[language].addressInOther]]);
}

describe.each(PAGE_LANGUAGES)("the review form of a competition page in %s", (language) => {
  const words = PAGE_WORDS[language];
  const stored = { stars: 4, body: "Panitia sigap" };

  it.each([
    ["no review is stored", null],
    ["a review is stored", stored],
  ])("asks nothing at the start when %s", (_case, storedReview) => {
    openCompetitionPage(language, storedReview);

    pressTheOtherLanguage(language);

    expectChangedWithoutAsking(language);
  });

  it("asks after the text changed", () => {
    openCompetitionPage(language);
    typeReview(language, "Panitia sigap");

    pressTheOtherLanguage(language);

    expectTheQuestion(language);
  });

  it("asks after the stars changed", () => {
    openCompetitionPage(language, stored);
    giveHalfAStarLess();

    pressTheOtherLanguage(language);

    expectTheQuestion(language);
  });

  it("asks nothing once the text and the stars are as stored again", () => {
    openCompetitionPage(language, stored);
    typeReview(language, "Panitia lambat");
    giveHalfAStarLess();
    typeReview(language, `${stored.body}  `);
    giveHalfAStarMore();

    pressTheOtherLanguage(language);

    expectChangedWithoutAsking(language);
  });

  it("asks nothing after the review was saved", async () => {
    const view = openCompetitionPage(language);
    typeReview(language, "  Panitia sigap  ");
    fireEvent.click(screen.getByRole("button", { name: words.send }));
    await screen.findByText(words.sent);
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    // The rebuilt page hands the form the review as the server stored it.
    view.rerender(competitionPage(language, { stars: 5, body: "Panitia sigap" }));

    pressTheOtherLanguage(language);

    expectChangedWithoutAsking(language);
  });
});
