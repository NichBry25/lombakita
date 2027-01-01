import { describe, expect, it } from "vitest";
import {
  COMPETITION_UNDER_REVIEW_BODY,
  COMPETITION_UNDER_REVIEW_TITLE,
  REGISTRATION_PAUSED_NOTE,
} from "@/lib/competitions/competition-freeze-copy";
import { COMPETITION_HOST_CANNOT_JOIN_MESSAGE } from "@/lib/errors/error-copy";
import { REPOST_PUBLIC_NOTICE } from "@/lib/reposts/repost-notice";
import { COMPETITION_PAGE_WORDS } from "./competition-page-words";
import { COMPETITION_PARTICIPATION_WORDS } from "./competition-participation-words";
import { COMPETITION_REPOST_WORDS } from "./competition-repost-words";
import { COMPETITION_TIMELINE_WORDS } from "./competition-timeline-words";

const page = COMPETITION_PAGE_WORDS.id;
const repost = COMPETITION_REPOST_WORDS.id;
const timeline = COMPETITION_TIMELINE_WORDS.id;
const participation = COMPETITION_PARTICIPATION_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    [
      "the sentence after the sign-in link of the reviews",
      page.afterSignInToReview,
      " sebagai kandidat untuk memberi ulasan.",
    ],
    [
      "the sentence after the sign-in link beside the register button",
      page.afterSignInToRegisterAndSave,
      " sebagai kandidat untuk mendaftar dan menyimpan lomba ini.",
    ],
    [
      "the sentence after the sign-in link of a repost",
      repost.afterSignInToSave,
      " untuk menyimpan lomba ini.",
    ],
    [
      "the source line of a repost",
      repost.sourceLine("Instagram", "@akun", "1 Desember 2026"),
      "Info dari Instagram @akun, diambil 1 Desember 2026",
    ],
    [
      "the blurred poster name",
      repost.blurredPosterName("Lomba Uji"),
      "Poster Lomba Uji, disamarkan sampai Anda masuk",
    ],
    ["the registered count", page.participantCount(1200), "1.200 peserta"],
    ["the link to all reviews", page.seeAllReviews(12), "Lihat semua ulasan (12)"],
    ["the organizer rail heading", page.moreFrom("Acme"), "Lainnya dari Acme"],
    ["the team size maximum", page.teamSize.atMost(5), "Maks. 5 orang"],
    ["the unverified mark", page.organizerUnverified, "· Belum terverifikasi"],
    ["the days left", timeline.daysLeft(5), "5 hari lagi"],
    ["the event dates row", page.eventDates, "Pelaksanaan"],
    ["the join of a date range", page.dateRangeJoin, " sampai "],
    ["the places a list does not name", page.otherPlaces(3), "3 tempat lain"],
    [
      "the source line of a repost with no account",
      repost.sourceLineWithoutAccount("Instagram", "3 Januari 2027"),
      "Info dari Instagram, diambil 3 Januari 2027",
    ],
    [
      "the upload date of a guidebook",
      page.uploadedOn("5 Desember 2026"),
      "diunggah 5 Desember 2026",
    ],
    ["the link to the cabang", repost.chooseCabang, "Pilih cabang"],
    ["the submission deadline node", timeline.submissionDeadline, "Batas karya"],
    [
      "the fraud reason",
      participation.cancellationReason.fraud,
      "Dibatalkan oleh Lombakita karena melanggar pedoman lomba.",
    ],
    ["the deciding state", participation.state.decision_due, "Menunggu keputusan"],
    ["the under-review title", page.underReviewTitle, COMPETITION_UNDER_REVIEW_TITLE],
    ["the under-review body", page.underReviewBody, COMPETITION_UNDER_REVIEW_BODY],
    ["the paused registration note", page.registrationPausedNote, REGISTRATION_PAUSED_NOTE],
    ["the note to a host", page.hostCannotJoin, COMPETITION_HOST_CANNOT_JOIN_MESSAGE],
    ["the repost notice", repost.publicNotice, REPOST_PUBLIC_NOTICE],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});

describe("the body of a competition under check", () => {
  it.each([
    [
      "id",
      "Staf Lombakita sedang memeriksa lomba ini. Pendaftaran baru ditutup sementara. Disarankan untuk tidak transfer terlebih dahulu sampai pemeriksaan selesai.",
    ],
    [
      "en",
      "Lombakita staff are checking this competition. New registrations are closed for now. We recommend that you do not transfer until the check is finished.",
    ],
  ] as const)("recommends not to transfer in %s", (language, sentence) => {
    expect(COMPETITION_PAGE_WORDS[language].underReviewBody).toBe(sentence);
  });
});

describe("the English side", () => {
  it("keeps the source line of a repost with no account", () => {
    const words = COMPETITION_REPOST_WORDS.en;

    expect(words.sourceLineWithoutAccount("Instagram", "3 January 2027")).toBe(
      "Info from Instagram, retrieved on 3 January 2027",
    );
  });
});
