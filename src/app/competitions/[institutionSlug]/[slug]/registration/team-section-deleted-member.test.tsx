// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionTeamSection } from "./team-section";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));

const DELETED_LABEL = "Akun ini sudah dihapus.";

const members = [
  {
    membershipId: "m-1",
    role: "captain",
    name: "Kapten",
    isViewer: true,
    accountDeleted: false,
  },
  {
    membershipId: "m-2",
    role: "member",
    name: "Anggota",
    isViewer: false,
    accountDeleted: false,
  },
  {
    membershipId: "m-3",
    role: "member",
    name: DELETED_LABEL,
    isViewer: false,
    accountDeleted: true,
  },
];

const renderTeam = (status: "forming" | "submitted") =>
  render(
    <UIPrimitivesProvider>
      <CompetitionTeamSection
        competitionId="comp-1"
        competitionMode="team"
        minTeamSize={2}
        maxTeamSize={3}
        registrationOpen
        expectedUserId="user-captain"
        initialTeam={{ id: "team-1", name: "Tim Uji", viewerIsCaptain: true, status }}
        initialMembers={members}
        initialPendingInvitations={[]}
        captainOffer={null}
        offersCaptainRole
        registrationWithheld={false}
        cancellationClosedByPaymentProof={false}
        isFreeCompetition
        openInvitationCount={0}
        registrationClosesAt={null}
        registerAgainClosedByPaymentProof={false}
      />
    </UIPrimitivesProvider>,
  );

const seatLine = () => screen.getByText(/kursi terpakai/).textContent;

describe("a member whose account is deleted on the team section", () => {
  it("takes no seat in a forming team", () => {
    renderTeam("forming");

    expect(seatLine()).toContain("2 / 3 kursi terpakai");
    expect(screen.getByRole("button", { name: /Undang/ })).toHaveProperty("disabled", false);
  });

  it("keeps the seat in a registered team", () => {
    renderTeam("submitted");

    expect(seatLine()).toContain("3 / 3 kursi terpakai");
  });

  it("is named by the sentence, and is offered no captain role", () => {
    renderTeam("forming");

    expect(screen.getByText(DELETED_LABEL)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Serahkan peran kapten/ })).toHaveLength(1);
  });

  it("can be removed from a forming team by the captain", () => {
    renderTeam("forming");

    const remove = screen.getByRole("button", {
      name: "Keluarkan akun yang sudah dihapus dari tim",
    });

    expect(remove).toBeTruthy();
  });
});
