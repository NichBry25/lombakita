// @vitest-environment node

import { describe, expect, it } from "vitest";
import { formatWib } from "@/lib/dates/date-format";
import {
  wordNextStepAfterClosedProof,
  wordNoticeStepAfterClosedProof,
  type ClosedProofFacts,
} from "./next-step-after-closed-proof";

const NOW = new Date("2027-01-10T03:00:00.000Z");
const AHEAD = "2027-01-11T03:00:00.000Z";
const BEHIND = "2027-01-09T03:00:00.000Z";

const time = {
  id: formatWib(AHEAD, "longDateTime", "id"),
  en: formatWib(AHEAD, "longDateTime", "en"),
};

const DO_NOT_TRANSFER_AGAIN = {
  id: "Jika jumlah yang benar sudah ditransfer ke penyelenggara, jangan mentransfer lagi. Cukup unggah bukti yang baru.",
  en: "If the correct amount has already been transferred to the organizer, do not transfer it again. Just upload a new proof.",
};

const CASES = [
  {
    name: "a time ahead and a new proof allowed",
    facts: { mayResubmit: true, deadline: AHEAD, competitionFrozen: false },
    id: `Kirim bukti transfer baru sebelum ${time.id} WIB. Biayanya tetap sama. Jika terlewat, pendaftaran dibatalkan secara otomatis.`,
    en: `Send a new proof of transfer before ${time.en} WIB. The fee stays the same. If this time passes, the registration is canceled automatically.`,
    noticeWarns: true,
  },
  {
    name: "a time ahead and no new proof",
    facts: { mayResubmit: false, deadline: AHEAD, competitionFrozen: false },
    id: `Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak sebelum ${time.id} WIB. Jika terlewat, pendaftaran dibatalkan secara otomatis.`,
    en: `You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page before ${time.en} WIB. If this time passes, the registration is canceled automatically.`,
    noticeWarns: false,
  },
  {
    name: "a frozen competition and a new proof allowed",
    facts: { mayResubmit: true, deadline: AHEAD, competitionFrozen: true },
    id: "Lomba ini sedang diperiksa staf Lombakita, sehingga bukti baru belum dapat dikirim. Jangan transfer dulu. Biayanya tetap sama. Setelah pemeriksaan selesai, lihat batas waktunya di halaman pendaftaran Anda.",
    en: "Lombakita staff are checking this competition, so no new proof can be sent yet. Do not transfer money for now. The fee stays the same. When the check is finished, see the deadline on your registration page.",
    noticeWarns: false,
  },
  {
    name: "a frozen competition and no new proof",
    facts: { mayResubmit: false, deadline: AHEAD, competitionFrozen: true },
    id: "Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak.",
    en: "You cannot send a new proof. Only Lombakita staff can give you another chance. If you already made the transfer, contact Lombakita staff through the Contact page.",
    noticeWarns: false,
  },
  {
    name: "a passed time and a new proof allowed",
    facts: { mayResubmit: true, deadline: BEHIND, competitionFrozen: false },
    id: "Batas waktu untuk mengirim bukti baru sudah lewat. Jika belum ada bukti baru, pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    en: "The time to send a new proof has passed. If no new proof has been sent, the registration is canceled automatically. If you already made the transfer, contact the organizer.",
    noticeWarns: false,
  },
  {
    name: "a passed time and no new proof",
    facts: { mayResubmit: false, deadline: BEHIND, competitionFrozen: false },
    id: "Anda tidak dapat mengirim bukti baru. Batas waktunya sudah lewat, sehingga pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    en: "You cannot send a new proof. The deadline has passed, so the registration is canceled automatically. If you already made the transfer, contact the organizer.",
    noticeWarns: false,
  },
  {
    name: "a time equal to the present time",
    facts: { mayResubmit: true, deadline: NOW.toISOString(), competitionFrozen: false },
    id: "Batas waktu untuk mengirim bukti baru sudah lewat. Jika belum ada bukti baru, pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    en: "The time to send a new proof has passed. If no new proof has been sent, the registration is canceled automatically. If you already made the transfer, contact the organizer.",
    noticeWarns: false,
  },
];

const factsOf = (facts: (typeof CASES)[number]["facts"], language: "id" | "en") =>
  ({ ...facts, now: NOW, language }) satisfies ClosedProofFacts;

// Names a deadline by its time, as a notice does.
const nameByTime = (language: "id" | "en") => (deadline: string) =>
  `${formatWib(deadline, "longDateTime", language)} WIB`;

describe.each(["id", "en"] as const)("the next step after a closed proof in %s", (language) => {
  it.each(CASES)("is worded for $name", (testCase) => {
    const step = wordNextStepAfterClosedProof(
      factsOf(testCase.facts, language),
      nameByTime(language),
    );

    expect(step).toBe(testCase[language]);
  });

  it.each(CASES)("warns a notice of a second transfer only where due, for $name", (testCase) => {
    const step = wordNoticeStepAfterClosedProof(factsOf(testCase.facts, language));

    const warning = testCase.noticeWarns ? ` ${DO_NOT_TRANSFER_AGAIN[language]}` : "";
    expect(step).toBe(`${testCase[language]}${warning}`);
  });

  it.each(CASES.slice(0, 2))("names the deadline as the caller says, for $name", (testCase) => {
    const step = wordNextStepAfterClosedProof(factsOf(testCase.facts, language), () => "NAMA");

    expect(step).toBe(testCase[language].replace(`${time[language]} WIB`, "NAMA"));
  });

  it.each([true, false])("names nothing without a deadline (new proof %s)", (mayResubmit) => {
    const facts = { mayResubmit, deadline: null, competitionFrozen: false, now: NOW, language };

    expect(wordNextStepAfterClosedProof(facts, nameByTime(language))).toBeNull();
    expect(wordNoticeStepAfterClosedProof(facts)).toBeNull();
  });
});
