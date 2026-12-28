// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionTeamSection } from "./team-section";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));

const CAPTAIN = "user-captain";
const MEMBER = "user-member";

const membersSeenBy = (viewerId: string) => [
  {
    membershipId: "m-1",
    role: "captain",
    name: "Kapten",
    isViewer: viewerId === CAPTAIN,
    accountDeleted: false,
  },
  {
    membershipId: "m-2",
    role: "member",
    name: "Anggota",
    isViewer: viewerId === MEMBER,
    accountDeleted: false,
  },
];

const renderTeamAs = (
  viewerId: string,
  extra: {
    offersCaptainRole?: boolean;
    captainOffer?: { id: string; toName: string } | null;
  },
  language: AppLanguage = "id",
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionTeamSection
          competitionId="comp-1"
          competitionMode="team"
          minTeamSize={2}
          maxTeamSize={4}
          registrationOpen
          expectedUserId={viewerId}
          initialTeam={{
            id: "team-1",
            name: "Tim Uji",
            viewerIsCaptain: viewerId === CAPTAIN,
            status: "submitted",
          }}
          initialMembers={membersSeenBy(viewerId)}
          initialPendingInvitations={[]}
          registrationWithheld={false}
          cancellationClosedByPaymentProof={false}
          isFreeCompetition
          openInvitationCount={0}
          registrationClosesAt={null}
          registerAgainClosedByPaymentProof={false}
          {...extra}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the captain's hand-over on the team section", () => {
  it("offers the role to each other member, for the captain only", () => {
    renderTeamAs(CAPTAIN, { offersCaptainRole: true });

    expect(screen.getAllByRole("button", { name: /Serahkan peran kapten/ })).toHaveLength(1);
  });

  it("offers nothing to a member who is not the captain", () => {
    renderTeamAs(MEMBER, { offersCaptainRole: true });

    expect(screen.queryByRole("button", { name: /Serahkan peran kapten/ })).toBeNull();
  });

  it("offers nothing when the server says the role cannot pass now", () => {
    renderTeamAs(CAPTAIN, { offersCaptainRole: false });

    expect(screen.queryByRole("button", { name: /Serahkan peran kapten/ })).toBeNull();
  });

  it("sends the offer to the team's offer endpoint with the membership id", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    renderTeamAs(CAPTAIN, { offersCaptainRole: true });

    fireEvent.click(screen.getByRole("button", { name: /Serahkan peran kapten/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/teams/team-1/captain-offers");
    expect(init.body).toBe(JSON.stringify({ membershipId: "m-2" }));
  });

  it.each([
    ["id", /Serahkan peran kapten/, "Terlalu banyak permintaan. Coba lagi dalam beberapa menit."],
    ["en", /captain role/i, "Too many requests. Try again in a few minutes."],
  ] as const)(
    "shows the sentence of a spent offer budget in %s",
    async (language, offerButton, sentence) => {
      const body = JSON.stringify({ error: { code: "rate_limited", message: "x" } });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(body, { status: 429 })),
      );
      renderTeamAs(CAPTAIN, { offersCaptainRole: true }, language);

      fireEvent.click(screen.getByRole("button", { name: offerButton }));

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it("shows the pending offer with a way to take it back, and no second offer", () => {
    renderTeamAs(CAPTAIN, {
      offersCaptainRole: true,
      captainOffer: { id: "offer-1", toName: "Anggota" },
    });

    expect(screen.getByText("Menunggu Anggota menerima peran kapten.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tarik tawaran" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Serahkan peran kapten/ })).toBeNull();
  });

  it("takes the offer back through the withdraw endpoint", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    renderTeamAs(CAPTAIN, {
      captainOffer: { id: "offer-1", toName: "Anggota" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Tarik tawaran" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("/api/v1/teams/team-1/captain-offers/offer-1/withdraw");
  });

  it("does not show the pending offer to a member", () => {
    renderTeamAs(MEMBER, {
      captainOffer: { id: "offer-1", toName: "Anggota" },
    });

    expect(screen.queryByText(/menerima peran kapten/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Tarik tawaran" })).toBeNull();
  });
});
