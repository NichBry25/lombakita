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
