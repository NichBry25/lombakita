// @vitest-environment node

import { describe, expect, it } from "vitest";
import { buildHostedProposal } from "@/server/competitions/hosted-reading-proposal";
import { buildProposal } from "@/server/reposts/repost-reading-proposal";

// 2026-12-03 in WIB.
const TODAY = { year: 2026, month: 12 };

const parts = (day: number, month: number, year: number) => ({ day, month, year });

const NO_DATE = parts(0, 0, 0);

const NO_SAVED_DESCRIPTION = "";

const cabang = (overrides: Record<string, unknown> = {}) => ({
  competition_title: "Cabang Olimpiade",
  registration_link: "",
  guidebook_link: "",
  contacts: [],
  location_type: "",
  city: "",
  registration_open: NO_DATE,
  registration_close: NO_DATE,
  registration_close_time: "",
  event_start: NO_DATE,
  event_end: NO_DATE,
  submission_deadline: NO_DATE,
  result_date: NO_DATE,
  audience: [],
  mode: "",
  team_min: null,
  team_max: null,
  fee_state: "not_stated",
  fee_waves: [],
  fee_basis: "",
  prize_total_idr: null,
  prize_first_idr: null,
  topics: [],
  description: "",
  ...overrides,
});

const answer = (cabangList: unknown[] = [cabang()], overrides: Record<string, unknown> = {}) => ({
  competition_name: "Olimpiade Sains Contoh",
  organizer_name: "",
  source_account: "",
  organizer_website: "",
  cabang: cabangList,
  ...overrides,
});

describe("buildHostedProposal", () => {
  it("a hosted proposal drops a refused value and keeps the rest", () => {
    const proposal = buildHostedProposal(
      answer([
        cabang({
          guidebook_link: "ftp://lomba.example/panduan.pdf",
          city: "x".repeat(300),
          location_type: "offline",
          description: "Lomba sains tingkat nasional.",
        }),
      ]),
      TODAY,
      NO_SAVED_DESCRIPTION,
    );

    expect(proposal.competition.title).toBe("Olimpiade Sains Contoh");
    expect(proposal.competition.location).toBe("offline");
    expect(proposal.competition.description).toBe("Lomba sains tingkat nasional.");
    expect(proposal.competition.guidebookUrl).toBeUndefined();
    expect(proposal.competition.locationCity).toBeUndefined();
  });

  it("a hosted proposal maps the dates of the competition as WIB instants", () => {
    const proposal = buildHostedProposal(
      answer([
        cabang({
          registration_open: parts(1, 12, 2026),
          event_start: parts(10, 1, 2027),
          event_end: parts(12, 1, 2027),
        }),
      ]),
      TODAY,
      NO_SAVED_DESCRIPTION,
    );

    expect(proposal.competition.registrationStartAt).toBe("2026-11-30T17:00:00.000Z");
    expect(proposal.competition.eventStartAt).toBe("2027-01-09T17:00:00.000Z");
    expect(proposal.competition.eventEndAt).toBe("2027-01-12T16:59:00.000Z");
  });

  it("a hosted proposal maps submission_deadline and result_date per cabang", () => {
    const proposal = buildHostedProposal(
      answer([
        cabang({
          competition_title: "Cabang Esai",
          submission_deadline: parts(28, 12, 2026),
          result_date: parts(15, 1, 2027),
        }),
        cabang({ competition_title: "Cabang Poster" }),
      ]),
      TODAY,
      NO_SAVED_DESCRIPTION,
    );

    expect(proposal.cabang).toHaveLength(2);
    expect(proposal.cabang[0]?.title).toBe("Cabang Esai");
    expect(proposal.cabang[0]?.submissionDeadline).toEqual({ date: "2026-12-28", time: null });
    expect(proposal.cabang[0]?.resultAnnouncement).toEqual({ date: "2027-01-15", time: null });
    expect(proposal.cabang[1]?.submissionDeadline).toBeNull();
    expect(proposal.cabang[1]?.resultAnnouncement).toBeNull();
  });

  it("a hosted proposal reads no awards date, which the repost proposal of the same answer reads", () => {
    const withAwards = answer([cabang()], { awarding_date: parts(27, 2, 2027) });

    const hosted = JSON.stringify(buildHostedProposal(withAwards, TODAY, NO_SAVED_DESCRIPTION));

    expect(hosted).not.toContain("awarding");
    expect(hosted).not.toContain("2027-02-27");
    expect(buildProposal(withAwards, TODAY).awardingDate).toBe("2027-02-27");
  });

  it("keeps hosted cabang under one label apart when audience or result date differs, and merges an exact repeat", () => {
    const first = cabang({
      competition_title: "Lomba Esai",
      audience: ["sma_smk"],
      result_date: parts(10, 1, 2027),
    });
    const second = { ...first, audience: ["mahasiswa"] };
    const exactRepeatOfSecond = { ...second };
    const otherResultDate = { ...second, result_date: parts(17, 1, 2027) };

    const proposal = buildHostedProposal(
      answer([first, second, exactRepeatOfSecond, otherResultDate]),
      TODAY,
      NO_SAVED_DESCRIPTION,
    );

    expect(proposal.cabang).toHaveLength(3);
    expect(proposal.cabang.map((one) => one.audience)).toEqual([
      ["sma_smk"],
      ["mahasiswa"],
      ["mahasiswa"],
    ]);
    expect(proposal.cabang[1]?.resultAnnouncement).toEqual({ date: "2027-01-10", time: null });
    expect(proposal.cabang[2]?.resultAnnouncement).toEqual({ date: "2027-01-17", time: null });
  });

  it("a hosted proposal does not propose prizes", () => {
    const proposal = buildHostedProposal(
      answer([cabang({ prize_total_idr: 5_000_000, prize_first_idr: 2_000_000 })]),
      TODAY,
      NO_SAVED_DESCRIPTION,
    );

    expect(proposal.cabang[0]?.prizeTotalAmount).toBeNull();
    expect(proposal.cabang[0]?.prizeFirstAmount).toBeNull();
  });

  it("a hosted proposal keeps its cabang and proposes no group link", () => {
    const proposal = buildHostedProposal(answer(), TODAY, NO_SAVED_DESCRIPTION);

    expect(proposal.cabang).toHaveLength(1);
    expect(proposal.cabang[0]).not.toHaveProperty("groupLinks");
  });

  it("a refused contact is dropped", () => {
    const proposal = buildHostedProposal(
      answer([
        cabang({
          contacts: [
            { name: "Rina", phone: "0812-3456-7890", role: "Ketua" },
            { name: "Tanpa Peran", phone: "0812-3456-7891", role: "" },
            { name: "Tanpa Nomor", phone: "", role: "Humas" },
          ],
        }),
      ]),
      TODAY,
      NO_SAVED_DESCRIPTION,
    );

    expect(proposal.contacts).toEqual([
      { name: "Rina", phone: "6281234567890", roleLabel: "Ketua" },
    ]);
  });

  it("refuses an answer that is not an object with a cabang list", () => {
    expect(() =>
      buildHostedProposal({ competition_name: "x" }, TODAY, NO_SAVED_DESCRIPTION),
    ).toThrow();
  });

  it("proposes no description for a competition that already has one", () => {
    const proposal = buildHostedProposal(
      answer([cabang({ description: "Lomba sains tingkat nasional." })]),
      TODAY,
      "Deskripsi yang sudah tersimpan.",
    );

    expect(proposal.competition.description).toBeUndefined();
    expect(proposal.competition.title).toBe("Olimpiade Sains Contoh");
  });

  it("proposes the description for a competition whose own is empty", () => {
    const proposal = buildHostedProposal(
      answer([cabang({ description: "Lomba sains tingkat nasional." })]),
      TODAY,
      "",
    );

    expect(proposal.competition.description).toBe("Lomba sains tingkat nasional.");
  });

  it("a hosted proposal ignores the organiser's Instagram handle", () => {
    const withHandle = buildHostedProposal(
      answer([cabang()], { organizer_instagram_handle: "olimnas.id" }),
      TODAY,
      NO_SAVED_DESCRIPTION,
    );

    expect(withHandle).toEqual(
      buildHostedProposal(answer([cabang()]), TODAY, NO_SAVED_DESCRIPTION),
    );
  });
});
