import { describe, expect, it } from "vitest";
import { CAPTAIN_OFFER_REFUSAL_MESSAGES } from "@/lib/teams/captain-offer-copy";
import { CAPTAIN_OFFER_WORDS } from "./captain-offer-words";
import { TEAM_CARD_WORDS } from "./team-card-words";

const card = TEAM_CARD_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the failure to send an invitation", card.failures.invite, "Gagal mengirim undangan."],
    [
      "the failure to cancel an invitation",
      card.failures.cancelInvitation,
      "Gagal membatalkan undangan.",
    ],
    [
      "the failure to hand over the captain role",
      card.failures.offerCaptain,
      "Gagal menyerahkan peran kapten.",
    ],
    ["the failure to take an offer back", card.failures.withdrawOffer, "Gagal menarik tawaran."],
    ["the failure to remove a member", card.failures.removeMember, "Gagal menghapus anggota."],
    ["the failure to disband", card.failures.disband, "Gagal membubarkan tim."],
    ["the failure to leave", card.failures.leave, "Gagal meninggalkan tim."],
    ["the failure to register", card.failures.register, "Gagal mendaftarkan tim."],
    [
      "the seats line with a maximum",
      `${card.seatsUsed(2, 4)}${card.seatRange(2, 4)}`,
      "2 / 4 kursi terpakai (rentang: 2 – 4)",
    ],
    [
      "the seats line without a limit",
      `${card.seatsUsed(1, null)}${card.seatRange(null, null)}`,
      "1 kursi terpakai (rentang: — – —)",
    ],
    [
      "the line of an open captain offer",
      card.waitingForCaptainAnswer("Sari"),
      "Menunggu Sari menerima peran kapten.",
    ],
    [
      "the spoken name of the hand over",
      card.handOverCaptainTo("Sari"),
      "Serahkan peran kapten kepada Sari",
    ],
    ["the spoken name of a removal", card.removeFromTeam("Sari"), "Keluarkan Sari dari tim"],
    [
      "the reason of a status that takes no registration",
      card.statusAlready("Terdaftar"),
      "Tim sudah berstatus 'Terdaftar'",
    ],
    [
      "the reason of too few people",
      card.belowMinimumWithInvites(3),
      "Tim membutuhkan minimal 3 orang, dihitung dari anggota dan undangan yang masih berlaku",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });

  it.each(Object.entries(CAPTAIN_OFFER_REFUSAL_MESSAGES))(
    "keeps the captain offer sentence of %s",
    (code, sentence) => {
      const words: Record<string, string> = CAPTAIN_OFFER_WORDS.id;
      expect(words[code]).toBe(sentence);
    },
  );
});

describe("the seat range", () => {
  it.each([
    ["both limits", 2, 4, " (rentang: 2 – 4)", " (range: 2 to 4)"],
    ["only the higher limit", null, 5, " (rentang: — – 5)", " (up to 5)"],
    ["only the lower limit", 2, null, " (rentang: 2 – —)", " (at least 2)"],
    ["no limit", null, null, " (rentang: — – —)", " (range: — to —)"],
  ])("writes %s", (_case, minimum, maximum, indonesian, english) => {
    expect(TEAM_CARD_WORDS.id.seatRange(minimum, maximum)).toBe(indonesian);
    expect(TEAM_CARD_WORDS.en.seatRange(minimum, maximum)).toBe(english);
  });
});

// No card shows this reason: the register button stands only on a team that is being formed.
describe("the reason of a status in English", () => {
  it("names the status", () => {
    expect(TEAM_CARD_WORDS.en.statusAlready("Registered")).toBe(
      "The team's status is already 'Registered'",
    );
  });
});

describe("a deleted account and a sent invitation", () => {
  it.each([
    [
      "the name of a deleted account",
      "deletedAccount",
      "Akun ini sudah dihapus.",
      "This account has been deleted.",
    ],
    [
      "the spoken name of its removal",
      "removeDeletedAccount",
      "Keluarkan akun yang sudah dihapus dari tim",
      "Remove the deleted account from the team",
    ],
    [
      "what a member reads of a sent invitation",
      "invitationSent",
      "Undangan terkirim",
      "Invitation sent",
    ],
    [
      "what a captain reads of the usernames the organizer sees",
      "invitedNamesShown",
      "Setelah tim terdaftar, penyelenggara melihat username orang yang Anda undang selama undangannya belum dijawab.",
      "After the team is registered, the organizer sees the username of each person you invite while the invitation is unanswered.",
    ],
  ] as const)("words %s", (_case, key, indonesian, english) => {
    expect(TEAM_CARD_WORDS.id[key]).toBe(indonesian);
    expect(TEAM_CARD_WORDS.en[key]).toBe(english);
  });
});
