import { describe, expect, it } from "vitest";
import {
  buildCaptainOfferAnsweredNotice,
  buildCaptainOfferInboxBody,
  buildCaptainOfferReceivedNotice,
  decideCaptainOfferAccept,
  refuseCaptainOffer,
  toCaptainOfferError,
  type CaptainOfferAcceptFacts,
} from "@/server/teams/team-captain-offer-core";

const openFacts: CaptainOfferAcceptFacts = {
  offerStatus: "open",
  registrationHasClosed: false,
  offeredMemberIsActive: true,
  makerIsStillCaptain: true,
  teamPaymentIsOpen: false,
};

describe("what an accept is decided on", () => {
  it("allows an open offer whose parties and money are in order", () => {
    expect(decideCaptainOfferAccept(openFacts)).toEqual({ allowed: true });
  });

  it("refuses an offer that is not open without writing a status", () => {
    expect(decideCaptainOfferAccept({ ...openFacts, offerStatus: "declined" })).toEqual({
      allowed: false,
      code: "captain_offer_not_open",
      statusToWrite: null,
    });
  });

  it("writes expired after the registration close", () => {
    expect(decideCaptainOfferAccept({ ...openFacts, registrationHasClosed: true })).toEqual({
      allowed: false,
      code: "captain_offer_registration_closed",
      statusToWrite: "expired",
    });
  });

  it("writes lapsed when the offered member is no longer active", () => {
    expect(decideCaptainOfferAccept({ ...openFacts, offeredMemberIsActive: false })).toEqual({
      allowed: false,
      code: "captain_offer_lapsed",
      statusToWrite: "lapsed",
    });
  });

  it("writes superseded when the maker is no longer the captain", () => {
    expect(decideCaptainOfferAccept({ ...openFacts, makerIsStillCaptain: false })).toEqual({
      allowed: false,
      code: "captain_offer_superseded",
      statusToWrite: "superseded",
    });
  });

  it("refuses while the team's payment is open, without writing a status", () => {
    expect(decideCaptainOfferAccept({ ...openFacts, teamPaymentIsOpen: true })).toEqual({
      allowed: false,
      code: "team_captain_offer_payment_open",
      statusToWrite: null,
    });
  });

  it("reads the close before the member's place, and the place before the maker", () => {
    const everythingWrong = {
      ...openFacts,
      registrationHasClosed: true,
      offeredMemberIsActive: false,
      makerIsStillCaptain: false,
      teamPaymentIsOpen: true,
    };
    expect(decideCaptainOfferAccept(everythingWrong)).toMatchObject({ statusToWrite: "expired" });
    expect(
      decideCaptainOfferAccept({ ...everythingWrong, registrationHasClosed: false }),
    ).toMatchObject({ statusToWrite: "lapsed" });
    expect(
      decideCaptainOfferAccept({
        ...everythingWrong,
        registrationHasClosed: false,
        offeredMemberIsActive: true,
      }),
    ).toMatchObject({ statusToWrite: "superseded" });
  });
});

describe("the refusals a member and a captain read", () => {
  it("carries the code, the status and the message of each refusal", () => {
    const cases = [
      ["captain_offer_not_found", 404, "Tawaran tidak ditemukan."],
      ["captain_offer_not_open", 409, "Tawaran ini sudah tidak berlaku."],
      [
        "captain_offer_registration_closed",
        409,
        "Pendaftaran sudah ditutup. Kapten tetap seperti semula.",
      ],
      [
        "captain_offer_lapsed",
        409,
        "Anda bukan lagi anggota aktif tim ini, jadi tawaran ini tidak berlaku.",
      ],
      [
        "captain_offer_superseded",
        409,
        "Kapten tim ini sudah berganti, jadi tawaran ini tidak berlaku.",
      ],
      ["captain_offer_target_invalid", 422, "Pilih anggota aktif tim selain Anda."],
      ["captain_offer_team_closed", 409, "Tim ini tidak dapat berganti kapten."],
      [
        "team_captain_offer_payment_open",
        409,
        "Peran kapten tidak dapat diserahkan selama pembayaran tim belum selesai.",
      ],
    ] as const;

    for (const [code, status, message] of cases) {
      const error = toCaptainOfferError(code);
      expect(error.code, code).toBe(code);
      expect(error.status, code).toBe(status);
      expect(error.message, code).toBe(message);
    }
    expect(toCaptainOfferError("team_captain_offer_open").status).toBe(409);
  });

  it("returns a refusal that wrote a status as a result", () => {
    expect(refuseCaptainOffer("captain_offer_lapsed")).toEqual({
      ok: false,
      code: "captain_offer_lapsed",
    });
  });
});

describe("the notices", () => {
  const input = {
    captainName: "Andi",
    teamName: "Tim Elang",
    competitionTitle: "Lomba Robot",
    language: "id" as const,
  };

  it("tells the member about the offer and where to answer it", () => {
    expect(buildCaptainOfferReceivedNotice(input)).toEqual({
      inboxTitle: "Tawaran kapten",
      emailSubject: "Tawaran menjadi kapten Tim Elang",
      body: "Andi menawarkan peran kapten Tim Elang di Lomba Robot. Buka Kotak masuk untuk menerima atau menolak.",
    });
  });

  it("a team named Tim Uji Lokal reads once", () => {
    expect(
      buildCaptainOfferInboxBody(
        {
          captainName: "Citra Dewi",
          teamName: "Tim Uji Lokal",
          competitionTitle: "Uji Tim Berbayar Lokal",
        },
        "id",
      ),
    ).toBe("Citra Dewi menawarkan peran kapten Tim Uji Lokal di Uji Tim Berbayar Lokal.");
  });

  it("words the inbox item without the pointer to the inbox", () => {
    expect(buildCaptainOfferInboxBody(input, "id")).toBe(
      "Andi menawarkan peran kapten Tim Elang di Lomba Robot.",
    );
  });

  it("words the inbox item in English with the team as it is typed", () => {
    expect(buildCaptainOfferInboxBody(input, "en")).toBe(
      "Andi offers you the role of captain of the team Tim Elang in Lomba Robot.",
    );
  });

  it("tells the captain what became of the offer", () => {
    const base = { memberName: "Sari", teamName: "Tim Elang", language: "id" as const };
    expect(buildCaptainOfferAnsweredNotice({ ...base, answer: "accepted" })).toEqual({
      inboxTitle: "Tawaran diterima",
      emailSubject: "Sari menerima peran kapten Tim Elang",
      body: "Sari sekarang kapten Tim Elang.",
    });
    expect(buildCaptainOfferAnsweredNotice({ ...base, answer: "declined" })).toEqual({
      inboxTitle: "Tawaran ditolak",
      emailSubject: "Sari menolak peran kapten Tim Elang",
      body: "Sari menolak tawaran menjadi kapten Tim Elang. Anda tetap kapten.",
    });
    expect(buildCaptainOfferAnsweredNotice({ ...base, answer: "lapsed" })).toEqual({
      inboxTitle: "Tawaran kapten tidak berlaku",
      emailSubject: "Tawaran kapten Tim Elang tidak berlaku",
      body: "Tawaran kapten untuk Sari tidak berlaku lagi karena Sari tidak lagi menjadi anggota aktif tim. Anda tetap kapten.",
    });
  });
});
