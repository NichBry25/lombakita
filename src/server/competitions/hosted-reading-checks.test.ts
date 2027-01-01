// @vitest-environment node

import { describe, expect, it } from "vitest";
import { applyHostedReadingChecks } from "@/server/competitions/hosted-reading-checks";
import {
  buildHostedProposal,
  type HostedProposal,
} from "@/server/competitions/hosted-reading-proposal";

describe("applyHostedReadingChecks", () => {
  it("never changes the hosted proposal it is given", () => {
    const proposal: HostedProposal = {
      competition: { location: "online" },
      contacts: [],
      cabang: [
        {
          id: null,
          title: "Cabang Esai",
          registrationEnd: null,
          submissionDeadline: null,
          audience: [],
          mode: null,
          minTeamSize: null,
          maxTeamSize: null,
          feeState: "stated",
          feeBasis: null,
          feeWaves: [{ amount: 50000, endsOn: null }],
          prizeTotalAmount: null,
          prizeFirstAmount: null,
          topics: [],
          description: null,
          minimumParticipantEntries: null,
          resultAnnouncement: null,
        },
      ],
    };
    const answer = {
      reading_checks: ["differ | fee | Cabang Esai | poster: 50000 ; document: 45000"],
    };
    const before = structuredClone(proposal);

    const checked = applyHostedReadingChecks(answer, proposal, ["poster", "document"], {
      year: 2026,
      month: 12,
    });

    expect(proposal).toEqual(before);
    expect(checked.proposal.cabang[0]?.feeState).toBeNull();
    expect(checked.proposal.cabang[0]?.feeWaves).toEqual([]);
    expect(checked.checks).toHaveLength(1);
  });

  const today = { year: 2026, month: 12 };

  it("takes a link with a star and the same link with a dot as two values", () => {
    const proposal: HostedProposal = {
      competition: { guidebookUrl: "https://forms.gle/Abc1" },
      contacts: [],
      cabang: [],
    };
    const answer = {
      reading_checks: [
        "differ | guidebook_link | | poster: forms*gle/Abc1 ; document: forms.gle/Abc1",
      ],
    };

    const checked = applyHostedReadingChecks(answer, proposal, ["poster", "document"], today);

    expect(checked.checks.map(({ reason }) => reason)).toContain("sources_differ");
  });

  const NOT_PRINTED = { day: 0, month: 0, year: 0 };
  const modelCabang = (title: string) => ({
    competition_title: title,
    registration_link: "",
    guidebook_link: "",
    contacts: [],
    location_type: "online",
    city: "",
    registration_open: NOT_PRINTED,
    registration_close: NOT_PRINTED,
    registration_close_time: "",
    event_start: NOT_PRINTED,
    event_end: NOT_PRINTED,
    submission_deadline: NOT_PRINTED,
    result_date: NOT_PRINTED,
    audience: [],
    mode: "",
    team_min: null,
    team_max: null,
    fee_state: "stated",
    fee_waves: [{ amount_idr: 50000, until: NOT_PRINTED }],
    fee_basis: "",
    prize_total_idr: null,
    prize_first_idr: null,
    topics: [],
    description: "",
  });

  it("leaves out a fee of the whole competition on every hosted cabang, also one with no name", () => {
    const answer = {
      competition_name: "Olimpiade Sains Contoh",
      organizer_name: "",
      source_account: "",
      organizer_website: "",
      cabang: [modelCabang(""), modelCabang("Lomba Poster")],
      reading_checks: ["differ | fee | | poster: 50000 ; document: 45000"],
    };
    const proposal = buildHostedProposal(answer, today, "");

    const checked = applyHostedReadingChecks(answer, proposal, ["poster", "document"], today);

    expect(proposal.cabang.map((one) => one.title)).toEqual(["", "Lomba Poster"]);
    for (const one of proposal.cabang) {
      expect(one.feeState).toBe("stated");
      expect(one.feeWaves).toEqual([{ amount: 50000, endsOn: null }]);
    }
    expect(checked.checks).toEqual([
      {
        field: "fee",
        cabangIndex: null,
        cabangLabel: null,
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "50000" },
          { source: "document", value: "45000" },
        ],
        suggestion: null,
      },
    ]);
    expect(checked.proposal.cabang).toHaveLength(2);
    for (const one of checked.proposal.cabang) {
      expect(one.feeState).toBeNull();
      expect(one.feeWaves).toEqual([]);
    }
  });

  it("leaves out a fee that a line names by a label two hosted cabang share, on both cabang", () => {
    const answer = {
      competition_name: "Olimpiade Sains Contoh",
      organizer_name: "",
      source_account: "",
      organizer_website: "",
      cabang: [
        { ...modelCabang("Lomba Esai"), audience: ["sma_smk"] },
        { ...modelCabang("Lomba Esai"), audience: ["mahasiswa"] },
      ],
      reading_checks: ["differ | fee | Lomba Esai | poster: 50000 ; document: 45000"],
    };
    const proposal = buildHostedProposal(answer, today, "");

    const checked = applyHostedReadingChecks(answer, proposal, ["poster", "document"], today);

    expect(proposal.cabang.map((one) => one.title)).toEqual(["Lomba Esai", "Lomba Esai"]);
    for (const one of proposal.cabang) {
      expect(one.feeState).toBe("stated");
      expect(one.feeWaves).toEqual([{ amount: 50000, endsOn: null }]);
    }
    expect(checked.checks).toEqual([
      {
        field: "fee",
        cabangIndex: null,
        cabangLabel: "Lomba Esai",
        reason: "sources_differ",
        candidates: [
          { source: "poster", value: "50000" },
          { source: "document", value: "45000" },
        ],
        suggestion: null,
      },
    ]);
    expect(checked.proposal.cabang).toHaveLength(2);
    for (const one of checked.proposal.cabang) {
      expect(one.feeState).toBeNull();
      expect(one.feeWaves).toEqual([]);
    }
  });

  const emptyAnswerWith = (readingChecks: string[]) => ({
    competition_name: "",
    organizer_name: "",
    source_account: "",
    organizer_website: "",
    cabang: [],
    reading_checks: readingChecks,
  });

  it("makes no check for an answer that read nothing", () => {
    const answer = emptyAnswerWith([]);
    const proposal = buildHostedProposal(answer, today, "");

    const checked = applyHostedReadingChecks(answer, proposal, ["poster"], today);

    expect(proposal).toEqual({ competition: {}, contacts: [], cabang: [] });
    expect(checked.checks).toEqual([]);
    expect(checked.imageCutOff).toBe(false);
  });

  it("keeps a QR-only guidebook check for an answer that read nothing else", () => {
    const answer = emptyAnswerWith(["qr_only | guidebook_link | |"]);
    const proposal = buildHostedProposal(answer, today, "");

    const checked = applyHostedReadingChecks(answer, proposal, ["poster"], today);

    expect(checked.checks).toEqual([
      {
        field: "guidebook_link",
        cabangIndex: null,
        cabangLabel: null,
        reason: "qr_only",
        candidates: [],
        suggestion: null,
      },
    ]);
  });
});
