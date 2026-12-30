// @vitest-environment node

import { describe, expect, it } from "vitest";

import type { PublicCompetitionDetail } from "@/server/competitions/competition-public-service";
import {
  type ContactsOutcome,
  REGISTRATION_NOTES,
  toRepostDetailsAnswer,
} from "@/server/mcp/repost-details-answer";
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

const competition = {
  title: "Lomba",
  slug: "lomba",
  registrationEndAt: LATER,
  organizer: { slug: "ruang" },
} as PublicCompetitionDetail;

const answerFor = (...categories: RepostCabangView[]) =>
  toRepostDetailsAnswer(
    competition,
    { categories, contacts: [] } as unknown as PublicRepostDetail,
    {
      contactsOutcome: "not_asked",
      now: NOW,
    },
  );

const onlyCabangOf = (values: Partial<RepostCabangView>) => answerFor(cabangOf(values)).cabang[0]!;

describe("the registration link", () => {
  it.each([
    "https://lomba.example/daftar",
    "https://wa.me/6281234567890",
    "https://chat.whatsapp.com/AbCdEf",
    "https://lomba.example/daftar?wa=%2B62%20812-3456-7890",
    "https://instagram.com/panitia.lomba",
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

  it.each([
    ["a phone number", "Hubungi 081234567890 ya."],
    ["a chat link", "Hubungi https://wa.me/6281234567890 ya."],
    ["a profile link", "Hubungi instagram.com/panitia.lomba ya."],
    ["an email address", "panitia@seed.lombakita.local"],
    ["line breaks of each kind", "Isi.\r\nKirim.\rTunggu.\u2028Selesai."],
  ])("are given as stored with %s", (_case, registrationInstructions) => {
    expect(onlyCabangOf({ registrationInstructions })).toMatchObject({
      registrationInstructions: { listingText: registrationInstructions },
      registrationNote: null,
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
  it("is given as stored, with its line breaks and contacts", () => {
    const description = "Syarat peserta.\r\nHubungi 081234567890 ya.\n\nSampai jumpa.";

    expect(onlyCabangOf({ description }).description).toEqual({ listingText: description });
  });

  it("is null when none was written", () => {
    expect(onlyCabangOf({ description: null }).description).toBeNull();
  });

  it("stands for the whole repost only when it has one cabang", () => {
    const cabang = cabangOf({ description: "Uraian." });

    expect(answerFor(cabang).description).toEqual({ listingText: "Uraian." });
    expect(answerFor(cabang, cabang).description).toBeNull();
  });
});

describe("the contact list", () => {
  const contacts = [
    { id: "1", name: "Sari", phone: "6281234567890", roleLabel: "Humas" },
    { id: "2", name: "Budi", phone: "", roleLabel: "" },
    { id: "3", name: "Dewi", phone: null, roleLabel: null },
  ];
  const answerWith = (contactsOutcome: ContactsOutcome) => {
    const repost = { categories: [cabangOf()], contacts } as unknown as PublicRepostDetail;
    return toRepostDetailsAnswer(competition, repost, { contactsOutcome, now: NOW });
  };

  it("is null with no note when it was not asked for", () => {
    const answer = answerWith("not_asked");

    expect(answer.contacts).toBeNull();
    expect(answer).not.toHaveProperty("contactsNote");
  });

  it.each([
    [
      "limit_reached" as const,
      "This account has received 50 contact lists in 24 hours, which is the limit. The page at " +
        "url shows the contacts.",
    ],
    [
      "unavailable" as const,
      "The contact list cannot be given right now. The page at url shows the contacts.",
    ],
  ])("is null and says why when the outcome is %s", (outcome, note) => {
    expect(answerWith(outcome)).toMatchObject({ contacts: null, contactsNote: note });
  });

  it("comes in the order of the page, with an empty phone or role as null", () => {
    const answer = answerWith("given");

    expect(answer).not.toHaveProperty("contactsNote");
    expect(answer.contacts).toEqual([
      {
        name: { listingText: "Sari" },
        phone: { listingText: "6281234567890" },
        roleLabel: { listingText: "Humas" },
      },
      { name: { listingText: "Budi" }, phone: null, roleLabel: null },
      { name: { listingText: "Dewi" }, phone: null, roleLabel: null },
    ]);
  });
});
