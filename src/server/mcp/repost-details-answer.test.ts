// @vitest-environment node

import { describe, expect, it } from "vitest";

import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import { REGISTRATION_NOTES, toRepostDetailsAnswer } from "@/server/mcp/repost-details-answer";
import type { PublicRepostDetail, RepostCabangView } from "@/server/reposts/repost-public-read";

const NOW = new Date("2027-03-01T00:00:00.000Z");
const LATER = new Date("2027-04-01T00:00:00.000Z");

const cabangOf = (values: Partial<RepostCabangView> = {}): RepostCabangView =>
  ({
    title: "Cabang",
    description: null,
    registrationUrl: "https://lomba.example/daftar",
    registrationInstructions: null,
    registrationEndAt: LATER,
    registrationEndHasTime: false,
    cancelledAt: null,
    ...values,
  }) as RepostCabangView;

const answerFor = (...categories: RepostCabangView[]) => {
  const competition = {
    title: "Lomba",
    slug: "lomba",
    registrationEndAt: LATER,
    organizer: { slug: "ruang" },
  } as PublicCompetitionDetail;
  return toRepostDetailsAnswer(competition, { categories } as PublicRepostDetail, NOW);
};

const onlyCabangOf = (values: Partial<RepostCabangView>) => answerFor(cabangOf(values)).cabang[0]!;

describe("the registration link", () => {
  it.each([
    "https://wa.me/6281234567890",
    "https://WA.ME/abc",
    "https://wa.me./abc",
    "https://api.whatsapp.com/send",
    "https://chat.whatsapp.com/AbCdEf",
    "https://whatsapp.com/channel/abc",
    "https://wa.link/abc",
    "ftp://lomba.example/daftar",
    "bukan sebuah alamat",
    "https://lomba.example/daftar?wa=081234567890",
    "https://lomba.example/daftar?wa=%2B62%20812-3456-7890",
    "https://lomba.example/%30%38%31%32%33%34%35%36%37%38%39%30",
    "https://instagram.com/panitia.lomba",
    "https://www.instagram.com/_u/panitia",
    "https://l.instagram.com/?u=https%3A%2F%2Finstagram.com%2Fpanitia",
    "https://ig.me/m/panitia",
    "https://www.facebook.com/messages/t/1234567",
    "https://messenger.com/t/panitia",
  ])("is withheld as a contact: %s", (registrationUrl) => {
    expect(onlyCabangOf({ registrationUrl })).toMatchObject({
      registrationUrl: null,
      registrationNote: REGISTRATION_NOTES.contactOnly,
    });
  });

  it.each([
    "https://lomba.example/daftar",
    "http://lomba.example/daftar?tahun=2027",
    "https://notwhatsapp.com/abc",
    "https://wa.me.lomba.example/abc",
    "https://lomba.example/daftar?nama=%E0%A4%A",
    "https://docs.google.com/forms/d/e/1FAIpQLSdKx8abc/viewform",
    "https://instagram.com/p/abc",
  ])("is given as another person's text: %s", (registrationUrl) => {
    expect(onlyCabangOf({ registrationUrl })).toMatchObject({
      registrationUrl: { listingText: registrationUrl },
      registrationNote: null,
    });
  });

  it("says that the page holds none", () => {
    expect(onlyCabangOf({ registrationUrl: null }).registrationNote).toBe(
      REGISTRATION_NOTES.noLink,
    );
  });

  it.each([
    ["its date has passed", { registrationEndAt: new Date("2027-02-01T00:00:00.000Z") }],
    ["it was cancelled", { cancelledAt: new Date("2027-02-01T00:00:00.000Z") }],
  ])("is not given for a closed cabang, because %s", (_case, values) => {
    expect(onlyCabangOf(values)).toMatchObject({
      registrationState: "closed",
      registrationUrl: null,
      registrationNote: REGISTRATION_NOTES.closed,
    });
  });
});

describe("the words on how to register", () => {
  const LINK = "https://lomba.example/daftar";
  const WORDS = "Kirim berkas ke meja panitia.";
  const CONTACT_LINK = "https://wa.me/6281234567890";

  it("are given with the link when a cabang holds both", () => {
    expect(onlyCabangOf({ registrationInstructions: WORDS })).toMatchObject({
      registrationUrl: { listingText: LINK },
      registrationInstructions: { listingText: WORDS },
      registrationNote: null,
    });
  });

  it("are given with no note when a cabang holds no link", () => {
    const values = { registrationUrl: null, registrationInstructions: WORDS };

    expect(onlyCabangOf(values)).toMatchObject({
      registrationUrl: null,
      registrationInstructions: { listingText: WORDS },
      registrationNote: null,
    });
  });

  it.each(["\r\n", "\r", "\u2028"])("lose nothing to a line break written as %j", (lineBreak) => {
    const registrationInstructions = `Isi formulir.${lineBreak}Tunggu kabar.`;

    expect(onlyCabangOf({ registrationInstructions }).registrationNote).toBeNull();
  });

  it.each([
    ["a phone number", "Hubungi 081234567890 ya."],
    ["a chat link", "Hubungi https://wa.me/6281234567890 ya."],
    ["a profile link", "Hubungi instagram.com/panitia.lomba ya."],
    ["a contact written over two lines", "Hubungi 0812 3456\n7890 ya."],
  ])("say that the page shows more when %s is taken out", (_case, registrationInstructions) => {
    const answer = onlyCabangOf({ registrationInstructions });

    expect(answer.registrationInstructions?.listingText).not.toMatch(/0812|3456|wa\.me|instagram/);
    expect(answer.registrationInstructions?.listingText).toContain("Hubungi");
    expect(answer.registrationNote).toBe(
      "The page of this repost shows a link or contact on how to register that is left out here.",
    );
  });

  it.each([
    ["beside no link", null],
    ["beside a link", LINK],
  ])("are null when they held nothing but a contact, %s", (_case, registrationUrl) => {
    const values = { registrationUrl, registrationInstructions: "panitia@seed.lombakita.local" };

    expect(onlyCabangOf(values)).toMatchObject({
      registrationInstructions: null,
      registrationNote: REGISTRATION_NOTES.wordsLeftOut,
    });
  });

  it("leave the note to the link when the link is withheld too", () => {
    const values = {
      registrationUrl: CONTACT_LINK,
      registrationInstructions: "Hubungi 081234567890 ya.",
    };

    expect(onlyCabangOf(values)).toMatchObject({
      registrationUrl: null,
      registrationInstructions: { listingText: "Hubungi ya." },
      registrationNote: REGISTRATION_NOTES.contactOnly,
    });
  });

  it.each([
    ["its date has passed", { registrationEndAt: new Date("2027-02-01T00:00:00.000Z") }],
    ["it was cancelled", { cancelledAt: new Date("2027-02-01T00:00:00.000Z") }],
  ])("are not given for a closed cabang, because %s", (_case, values) => {
    expect(onlyCabangOf({ ...values, registrationInstructions: WORDS })).toMatchObject({
      registrationInstructions: null,
      registrationNote: REGISTRATION_NOTES.closed,
    });
  });
});

describe("a description", () => {
  const textOf = (description: string) => onlyCabangOf({ description }).description?.listingText;

  it("keeps its line breaks and loses the contact on a line", () => {
    const description = "Syarat peserta.\r\nHubungi 081234567890 ya.\n\nSampai jumpa.";

    expect(textOf(description)).toBe("Syarat peserta.\nHubungi ya.\n\nSampai jumpa.");
  });

  it("loses a contact written over two lines, and its line breaks with it", () => {
    const text = textOf("Hubungi panitia.\n0812 3456\n7890\nSampai jumpa.");

    expect(text).not.toMatch(/0812|3456|7890/);
    expect(text).not.toContain("\n");
    expect(text).toContain("Sampai jumpa.");
  });

  it("is null when nothing but a contact was written", () => {
    expect(onlyCabangOf({ description: "panitia@seed.lombakita.local" }).description).toBeNull();
  });

  it("stands for the whole repost only when it has one cabang", () => {
    const cabang = cabangOf({ description: "Uraian." });

    expect(answerFor(cabang).description).toEqual({ listingText: "Uraian." });
    expect(answerFor(cabang, cabang).description).toBeNull();
  });
});
