// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/repost/baru",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => router,
}));
vi.mock("next-auth/react", () => ({
  SessionProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({ data: null, status: "unauthenticated" }),
}));

import { AppProviders } from "@/app/providers";
import { LanguageSwitch } from "@/components/language/language-switch";
import { RepostClaimForm } from "@/components/reposts/repost-claim-form";
import { RepostForm } from "@/components/reposts/repost-form";
import { EMPTY_REPOST_FORM_VALUES } from "@/components/reposts/repost-form-values";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";

const API_PATH = "/api/platform-ops/reposts";
const CREATED_ID = "repost-1";
const UPLOAD_URL = "https://storage.example/poster";

const PAGE_WORDS = {
  id: {
    otherOption: "English",
    title: "Ganti bahasa sekarang?",
    cancel: "Batal",
    change: "Ganti bahasa",
    aiFill: "Isian AI",
    captionField: /^Keterangan postingan/,
    oneImage: "1 dari 10 gambar",
    formBody:
      "Halaman ini akan dimuat ulang. Isian yang belum disimpan, keterangan postingan dan hasil Isian AI yang belum dipakai akan hilang.",
    claimBody:
      "Setelah bahasa diganti, konfirmasi ini tidak dapat dibuka lagi. Klaim Anda sudah tersimpan.",
    sendingTitle: "Klaim Anda sedang dikirim",
    sendingBody: "Tunggu sampai klaim terkirim, lalu ganti bahasa.",
    gotIt: "Mengerti",
    sendFailed: "Klaim gagal dikirim. Coba lagi.",
    networkError: "Gagal mengirim permintaan karena gangguan koneksi.",
    moveChoice: "Pindahkan ke institusi saya",
    takeDownChoice: "Turunkan sekarang",
    targetField: /Institusi tujuan/,
    staffCheck: "Pemeriksaan tim Lombakita dengan dokumen",
    sendClaim: "Kirim klaim",
    outcomes: {
      moved: "Lomba ini sudah dipindahkan ke institusi Anda.",
      taken_down: "Lomba ini sudah diturunkan.",
      pending: "Klaim Anda menunggu pemeriksaan tim Lombakita.",
      disputed: "Repost ini sudah diklaim. Tim Lombakita akan memeriksa klaim Anda.",
    },
  },
  en: {
    otherOption: "Indonesian",
    title: "Change the language now?",
    cancel: "Cancel",
    change: "Change the language",
    aiFill: "AI Fill",
    captionField: /^Post caption/,
    oneImage: "1 of 10 images",
    formBody:
      "This page will load again. Entries you have not saved, the post caption and an AI Fill result you have not used will be lost.",
    claimBody:
      "After the change, this confirmation cannot be opened again. Your claim is already saved.",
    sendingTitle: "Your claim is being sent",
    sendingBody: "Wait until the claim has been sent, then change the language.",
    gotIt: "Got it",
    sendFailed: "Could not send the claim. Try again.",
    networkError: "Could not send the request because of a connection problem.",
    moveChoice: "Move it to my institution",
    takeDownChoice: "Take it down",
    targetField: /Destination institution/,
    staffCheck: "Check by Lombakita staff, with documents",
    sendClaim: "Send claim",
    outcomes: {
      moved: "This competition has been moved to your institution.",
      taken_down: "This competition has been taken down.",
      pending: "Your claim is waiting for a check by Lombakita staff.",
      disputed: "This repost has already been claimed. Lombakita staff will check your claim.",
    },
  },
} as const;

const PAGE_LANGUAGES = ["id", "en"] as const;

type ClaimOutcome = keyof (typeof PAGE_WORDS)["id"]["outcomes"];

const send = vi.fn();
const spyOnCookieWrites = () => vi.spyOn(document, "cookie", "set");
let writtenCookie: ReturnType<typeof spyOnCookieWrites>;

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const popUp = () => screen.queryByRole("alertdialog");
const titleOfPopUp = () => popUp()?.querySelector(".modal-title")?.textContent;
const bodyOfPopUp = () => popUp()?.querySelector(".modal-body")?.textContent;
const popUpButtonNames = () =>
  Array.from(popUp()!.querySelectorAll("button"), (button) => button.textContent);
const popUpIsGone = () => waitFor(() => expect(popUp()).toBeNull());

const pressTheOtherLanguage = (language: AppLanguage) =>
  fireEvent.click(screen.getByRole("radio", { name: PAGE_WORDS[language].otherOption }));

function expectNothingChanged() {
  expect(writtenCookie).not.toHaveBeenCalled();
  expect(router.refresh).not.toHaveBeenCalled();
}

function expectChangedWithoutAsking() {
  expect(popUp()).toBeNull();
  expect(writtenCookie).toHaveBeenCalledTimes(1);
  expect(router.refresh).toHaveBeenCalledTimes(1);
}

beforeEach(() => {
  vi.stubGlobal("fetch", send);
  answerStorageUploadsWithFetch();
  Element.prototype.scrollIntoView = vi.fn();
  writtenCookie = spyOnCookieWrites();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const drawRepostForm = (language: AppLanguage, competitionId: string | null) =>
  render(
    <AppProviders language={language}>
      <LanguageSwitch />
      <RepostForm
        heading="Repost"
        competitionId={competitionId}
        status={competitionId === null ? "new" : "draft"}
        initialValues={{ ...EMPTY_REPOST_FORM_VALUES, title: "Lomba Esai Nasional" }}
        apiBasePath={API_PATH}
        listHref="/admin/reposts"
        editHrefBase="/admin/reposts"
      />
    </AppProviders>,
  );

const captionField = (language: AppLanguage) =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: PAGE_WORDS[language].captionField });

const openAiFill = (language: AppLanguage) =>
  fireEvent.click(screen.getByRole("button", { name: PAGE_WORDS[language].aiFill }));

async function typeCaption(language: AppLanguage) {
  openAiFill(language);
  fireEvent.change(captionField(language), { target: { value: "Daftar sekarang" } });
  fireEvent.click(screen.getByRole("button", { name: PAGE_WORDS[language].cancel }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

function answerDraftAndPoster() {
  const answers: Record<string, () => Response> = {
    [API_PATH]: () => jsonResponse(201, { repost: { id: CREATED_ID } }),
    [`${API_PATH}/${CREATED_ID}/image-upload-url`]: () =>
      jsonResponse(200, { uploadUrl: UPLOAD_URL, fileKey: "key-1" }),
    [UPLOAD_URL]: () => new Response(null, { status: 200 }),
    [`${API_PATH}/${CREATED_ID}/images`]: () =>
      jsonResponse(201, { image: { id: "image-1", previewUrl: null } }),
  };
  send.mockImplementation(async (address: string) => answers[address]!());
}

async function uploadPoster(language: AppLanguage) {
  const input = document.getElementById("repost-image-input") as HTMLInputElement;
  const poster = new File([new Uint8Array(10)], "poster.png", { type: "image/png" });
  fireEvent.change(input, { target: { files: [poster] } });
  await screen.findByText(PAGE_WORDS[language].oneImage);
}

describe.each(PAGE_LANGUAGES)("the form of a new repost in %s", (language) => {
  const words = PAGE_WORDS[language];

  beforeEach(() => {
    window.history.replaceState(null, "", "/repost/baru");
    answerDraftAndPoster();
  });

  it("asks nothing before its draft exists", async () => {
    drawRepostForm(language, null);
    await typeCaption(language);

    pressTheOtherLanguage(language);

    expectChangedWithoutAsking();
  });

  it("asks once an upload has made the draft, and keeps the caption", async () => {
    drawRepostForm(language, null);
    await typeCaption(language);
    await uploadPoster(language);
    expect(window.location.pathname).toBe(`/admin/reposts/${CREATED_ID}`);

    pressTheOtherLanguage(language);

    expect(titleOfPopUp()).toBe(words.title);
    expect(bodyOfPopUp()).toBe(words.formBody);
    expect(popUpButtonNames()).toEqual([words.cancel, words.change]);
    expectNothingChanged();

    fireEvent.click(screen.getByRole("button", { name: words.cancel }));

    await popUpIsGone();
    openAiFill(language);
    expect(captionField(language).value).toBe("Daftar sekarang");
    expectNothingChanged();
  });

  it("asks nothing when it was opened on its draft", async () => {
    window.history.replaceState(null, "", `/admin/reposts/${CREATED_ID}`);
    drawRepostForm(language, CREATED_ID);
    await typeCaption(language);
    await uploadPoster(language);

    pressTheOtherLanguage(language);

    expectChangedWithoutAsking();
  });
});

const drawClaimForm = (language: AppLanguage) =>
  render(
    <AppProviders language={language}>
      <LanguageSwitch />
      <RepostClaimForm
        competitionId="competition-1"
        expectedUserId="claimant-1"
        targets={[
          {
            institutionId: "workspace-1",
            displayName: "Himpunan Resmi",
            workspaceUrl: "https://lombakita.test/institution/himpunan-resmi",
          },
        ]}
        repostPath="/competitions/lombakita/lomba-uji"
        repostUrl="https://lombakita.test/competitions/lombakita/lomba-uji"
        offersOrganizationEmail
        offersInstagramBio
        openClaim={null}
        documentRules={{
          maxDocuments: 3,
          maxBytes: 10 * 1024 * 1024,
          mimeTypes: ["application/pdf"],
        }}
      />
    </AppProviders>,
  );

function sendTakeDownClaim(language: AppLanguage) {
  const words = PAGE_WORDS[language];
  fireEvent.click(screen.getByRole("radio", { name: words.takeDownChoice }));
  fireEvent.click(screen.getByRole("radio", { name: words.staffCheck }));
  fireEvent.click(screen.getByRole("button", { name: words.sendClaim }));
}

function holdTheClaimAnswer() {
  let answer: (response: Response) => void = () => {};
  let loseConnection = () => {};
  send.mockImplementation(
    () =>
      new Promise<Response>((resolve, reject) => {
        answer = resolve;
        loseConnection = () => reject(new TypeError("Failed to fetch"));
      }),
  );
  return {
    answer: (response: Response) => act(async () => answer(response)),
    loseConnection: () => act(async () => loseConnection()),
  };
}

function expectTheRefusalWhileSending(language: AppLanguage) {
  const words = PAGE_WORDS[language];
  expect(titleOfPopUp()).toBe(words.sendingTitle);
  expect(bodyOfPopUp()).toBe(words.sendingBody);
  expect(popUpButtonNames()).toEqual([words.gotIt]);
  expectNothingChanged();
}

// The server alone says what a claim did, so each outcome is what it answers.
async function sendClaimWithOutcome(language: AppLanguage, outcome: ClaimOutcome) {
  const words = PAGE_WORDS[language];
  send.mockImplementation(async () => jsonResponse(201, { claimId: "claim-1", outcome }));

  if (outcome === "moved") {
    fireEvent.click(screen.getByRole("radio", { name: words.moveChoice }));
    fireEvent.click(screen.getByRole("combobox", { name: words.targetField }));
    fireEvent.click(screen.getByRole("option", { name: "Himpunan Resmi" }));
  } else {
    fireEvent.click(screen.getByRole("radio", { name: words.takeDownChoice }));
  }
  fireEvent.click(screen.getByRole("radio", { name: words.staffCheck }));
  fireEvent.click(screen.getByRole("button", { name: words.sendClaim }));

  await screen.findByText(words.outcomes[outcome]);
}

describe.each(PAGE_LANGUAGES)("the claim of a repost in %s", (language) => {
  const words = PAGE_WORDS[language];

  beforeEach(() => {
    window.history.replaceState(null, "", "/klaim/competition-1");
  });

  it.each(["moved", "taken_down"] as const)("asks after a claim that %s it", async (outcome) => {
    drawClaimForm(language);
    await sendClaimWithOutcome(language, outcome);

    pressTheOtherLanguage(language);

    expect(titleOfPopUp()).toBe(words.title);
    expect(bodyOfPopUp()).toBe(words.claimBody);
    expect(popUpButtonNames()).toEqual([words.cancel, words.change]);
    expectNothingChanged();
  });

  it("refuses the change while the claim is being sent", () => {
    holdTheClaimAnswer();
    drawClaimForm(language);
    sendTakeDownClaim(language);

    pressTheOtherLanguage(language);

    expectTheRefusalWhileSending(language);
  });

  it.each([
    [
      "a refused answer",
      words.sendFailed,
      (claim: ReturnType<typeof holdTheClaimAnswer>) => claim.answer(jsonResponse(500, {})),
    ],
    [
      "a lost answer",
      words.networkError,
      (claim: ReturnType<typeof holdTheClaimAnswer>) => claim.loseConnection(),
    ],
  ])("asks nothing after %s", async (_case, shownError, end) => {
    const claim = holdTheClaimAnswer();
    drawClaimForm(language);
    sendTakeDownClaim(language);
    await end(claim);
    expect(screen.getByText(shownError)).not.toBeNull();

    pressTheOtherLanguage(language);

    expectChangedWithoutAsking();
  });

  it("asks the present question once the claim being sent took the competition down", async () => {
    const claim = holdTheClaimAnswer();
    drawClaimForm(language);
    sendTakeDownClaim(language);
    pressTheOtherLanguage(language);
    expectTheRefusalWhileSending(language);
    fireEvent.click(screen.getByRole("button", { name: words.gotIt }));
    await popUpIsGone();

    await claim.answer(jsonResponse(201, { claimId: "claim-1", outcome: "taken_down" }));
    pressTheOtherLanguage(language);

    expect(titleOfPopUp()).toBe(words.title);
    expect(bodyOfPopUp()).toBe(words.claimBody);
    expect(popUpButtonNames()).toEqual([words.cancel, words.change]);
    expectNothingChanged();
  });

  it.each(["pending", "disputed"] as const)("asks nothing after a %s claim", async (outcome) => {
    drawClaimForm(language);
    await sendClaimWithOutcome(language, outcome);

    pressTheOtherLanguage(language);

    expectChangedWithoutAsking();
  });
});
