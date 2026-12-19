// @vitest-environment node

import { describe, expect, it } from "vitest";
import { applyHostedReadingChecks } from "@/server/competitions/hosted-reading-checks";
import type { HostedProposal } from "@/server/competitions/hosted-reading-proposal";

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
});
