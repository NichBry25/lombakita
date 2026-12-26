// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import { CompetitionTeamSection } from "./team-section";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const CAPTAIN = "user-captain";

const renderTeam = (viewerId: string) =>
  render(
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
          status: "forming",
        }}
        initialMembers={[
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
            isViewer: viewerId === "user-member",
            accountDeleted: false,
          },
        ]}
        initialPendingInvitations={[]}
        registrationWithheld={false}
        cancellationClosedByPaymentProof={false}
        isFreeCompetition={false}
        openInvitationCount={0}
        registrationClosesAt={null}
        registerAgainClosedByPaymentProof={false}
      />
    </UIPrimitivesProvider>,
  );

const stubRefusal = (code: string, status: number) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code, message: "refused" } }), {
          status,
          headers: { "content-type": "application/json" },
        }),
    ),
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the team section's refusals", () => {
  it("names the organiser's payment problem when the captain registers the team", async () => {
    renderTeam(CAPTAIN);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "registration_payment_unavailable",
                message: "Lomba ini belum dapat menerima pembayaran. Hubungi penyelenggara.",
              },
            }),
            { status: 409, headers: { "content-type": "application/json" } },
          ),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Daftarkan" }));

    expect(
      await screen.findByText(
        "Penyelenggara lomba ini belum dapat menerima pembayaran, jadi pendaftaran berbayar belum bisa diproses. Hubungi penyelenggara.",
      ),
    ).toBeTruthy();
  });

  it("tells a member who is not the captain without showing the captain's id", async () => {
    renderTeam("user-member");

    expect(
      await screen.findByText("Hanya kapten yang dapat mendaftarkan atau membubarkan tim."),
    ).toBeTruthy();
    expect(document.body.textContent).not.toContain("user-cap");
  });

  it("says why the captain cannot register a team holding an owner or staff member of the competition's institution", async () => {
    renderTeam(CAPTAIN);
    stubRefusal("team_member_host_of_competition", 422);

    fireEvent.click(screen.getByRole("button", { name: "Daftarkan" }));

    expect(
      await screen.findByText(
        "Tim ini memiliki anggota yang merupakan pemilik atau staf penyelenggara lomba ini, jadi tim belum dapat didaftarkan. Keluarkan anggota tersebut, lalu daftarkan tim lagi.",
      ),
    ).toBeTruthy();
  });

  it("says the organiser is suspended when the captain registers the team", async () => {
    renderTeam(CAPTAIN);
    stubRefusal("institution_suspended", 403);

    fireEvent.click(screen.getByRole("button", { name: "Daftarkan" }));

    expect(
      await screen.findByText(
        "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
      ),
    ).toBeTruthy();
  });

  it("says why an owner or staff member of the competition's institution cannot create a team", async () => {
    render(
      <UIPrimitivesProvider>
        <CompetitionTeamSection
          competitionId="comp-1"
          competitionMode="team"
          minTeamSize={2}
          maxTeamSize={4}
          registrationOpen
          expectedUserId="user-host"
          initialTeam={null}
          initialMembers={[]}
          initialPendingInvitations={[]}
          registrationWithheld={false}
          cancellationClosedByPaymentProof={false}
          isFreeCompetition={false}
          openInvitationCount={0}
          registrationClosesAt={null}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );
    stubRefusal("team_host_of_competition", 403);

    fireEvent.change(screen.getByPlaceholderText("Nama tim"), { target: { value: "Tim Uji" } });
    fireEvent.click(screen.getByRole("button", { name: "Buat tim" }));

    expect(
      await screen.findByText(
        "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.",
      ),
    ).toBeTruthy();
  });

  it("says the competition is under review when the captain registers the team", async () => {
    renderTeam(CAPTAIN);
    stubRefusal("competition_frozen", 409);

    fireEvent.click(screen.getByRole("button", { name: "Daftarkan" }));

    expect(
      await screen.findByText(COMPETITION_FREEZE_REFUSAL_COPY.competition_frozen),
    ).toBeTruthy();
  });

  it("says registration has not opened again when a team is created while waiting", async () => {
    render(
      <UIPrimitivesProvider>
        <CompetitionTeamSection
          competitionId="comp-1"
          competitionMode="team"
          minTeamSize={2}
          maxTeamSize={4}
          registrationOpen
          expectedUserId="user-new"
          initialTeam={null}
          initialMembers={[]}
          initialPendingInvitations={[]}
          registrationWithheld={false}
          cancellationClosedByPaymentProof={false}
          isFreeCompetition={false}
          openInvitationCount={0}
          registrationClosesAt={null}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );
    stubRefusal("competition_registration_paused", 409);

    fireEvent.change(screen.getByPlaceholderText("Nama tim"), { target: { value: "Tim Uji" } });
    fireEvent.click(screen.getByRole("button", { name: "Buat tim" }));

    expect(
      await screen.findByText(COMPETITION_FREEZE_REFUSAL_COPY.competition_registration_paused),
    ).toBeTruthy();
  });
});

const renderCreateTeamForm = (categoryId: string) =>
  render(
    <UIPrimitivesProvider>
      <CompetitionTeamSection
        competitionId="comp-1"
        categoryId={categoryId}
        competitionMode="team"
        minTeamSize={2}
        maxTeamSize={4}
        registrationOpen
        expectedUserId="user-new"
        initialTeam={null}
        initialMembers={[]}
        initialPendingInvitations={[]}
        registrationWithheld={false}
        cancellationClosedByPaymentProof={false}
        isFreeCompetition={false}
        openInvitationCount={0}
        registrationClosesAt={null}
        registerAgainClosedByPaymentProof={false}
      />
    </UIPrimitivesProvider>,
  );

describe("the create-team form of a competition with cabang", () => {
  it("names its cabang when it creates a team", async () => {
    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ team: { id: "team-1" } }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchSpy);
    renderCreateTeamForm("cat_2");

    fireEvent.change(screen.getByPlaceholderText("Nama tim"), { target: { value: "Tim Garuda" } });
    fireEvent.click(screen.getByRole("button", { name: "Buat tim" }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/competitions/comp-1/teams",
      expect.objectContaining({
        method: "POST",
        body: '{"name":"Tim Garuda","categoryId":"cat_2"}',
      }),
    );
  });

  it("tells why a team's cabang was refused", async () => {
    stubRefusal("team_category_not_found", 404);
    renderCreateTeamForm("cat_2");

    fireEvent.change(screen.getByPlaceholderText("Nama tim"), { target: { value: "Tim Garuda" } });
    fireEvent.click(screen.getByRole("button", { name: "Buat tim" }));

    expect(await screen.findByText("Cabang tidak ditemukan di lomba ini.")).toBeTruthy();
  });

  it("tells that a cancelled cabang takes no registration", async () => {
    stubRefusal("cabang_cancelled", 409);
    renderCreateTeamForm("cat_2");

    fireEvent.change(screen.getByPlaceholderText("Nama tim"), { target: { value: "Tim Garuda" } });
    fireEvent.click(screen.getByRole("button", { name: "Buat tim" }));

    expect(await screen.findByText("Cabang ini dibatalkan penyelenggara.")).toBeTruthy();
  });
});

describe("the fee a team's registration states", () => {
  const renderFullTeam = (shownFeeAmount: number | null) =>
    render(
      <UIPrimitivesProvider>
        <CompetitionTeamSection
          competitionId="comp-1"
          competitionMode="team"
          minTeamSize={1}
          maxTeamSize={4}
          registrationOpen
          expectedUserId={CAPTAIN}
          initialTeam={{ id: "team-1", name: "Tim Uji", viewerIsCaptain: true, status: "forming" }}
          initialMembers={[
            {
              membershipId: "m-1",
              role: "captain",
              name: "Kapten",
              isViewer: true,
              accountDeleted: false,
            },
          ]}
          initialPendingInvitations={[]}
          registrationWithheld={false}
          cancellationClosedByPaymentProof={false}
          isFreeCompetition={false}
          openInvitationCount={0}
          registrationClosesAt={null}
          registerAgainClosedByPaymentProof={false}
          shownFeeAmount={shownFeeAmount}
        />
      </UIPrimitivesProvider>,
    );

  it.each([60000, 0, null])("sends %s, the fee the section was given", async (shownFeeAmount) => {
    const fetchSpy = vi.fn(async () => new Response("{}", { status: 201 }));
    vi.stubGlobal("fetch", fetchSpy);
    renderFullTeam(shownFeeAmount);

    fireEvent.click(screen.getByRole("button", { name: "Daftarkan" }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/competitions/comp-1/teams/team-1/registrations",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ expectedFeeAmount: shownFeeAmount }),
      }),
    );
  });

  it("says the fee changed when the server refuses it", async () => {
    stubRefusal("registration_fee_changed", 409);
    renderFullTeam(60000);

    fireEvent.click(screen.getByRole("button", { name: "Daftarkan" }));

    expect(
      await screen.findByText(
        "Biaya pendaftaran berubah. Muat ulang halaman untuk melihat biaya terbaru.",
      ),
    ).toBeTruthy();
  });
});

describe("a team's registration over the request limit", () => {
  it("says there were too many requests", async () => {
    renderTeam(CAPTAIN);
    stubRefusal("rate_limited", 429);

    fireEvent.click(screen.getByRole("button", { name: "Daftarkan" }));

    expect(
      await screen.findByText("Terlalu banyak permintaan. Coba lagi dalam beberapa menit."),
    ).toBeTruthy();
  });
});

describe("the field of a team invitation", () => {
  const inviteeField = () => screen.getByPlaceholderText("Username atau Email") as HTMLInputElement;

  const sendInvitation = () => {
    fireEvent.change(inviteeField(), { target: { value: "anggota_baru" } });
    fireEvent.submit(inviteeField().closest("form")!);
  };

  it("keeps its text when the invitation is refused", async () => {
    renderTeam(CAPTAIN);
    stubRefusal("rate_limited", 429);

    sendInvitation();

    expect(
      await screen.findByText("Terlalu banyak permintaan. Coba lagi dalam beberapa menit."),
    ).toBeTruthy();
    await waitFor(() => expect(inviteeField().disabled).toBe(false));
    expect(inviteeField().value).toBe("anggota_baru");
  });

  it("is emptied after the invitation is sent", async () => {
    renderTeam(CAPTAIN);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 201 })),
    );

    sendInvitation();

    await waitFor(() => expect(inviteeField().value).toBe(""));
  });
});
