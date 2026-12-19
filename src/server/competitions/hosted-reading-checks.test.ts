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
          groupLink: null,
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
