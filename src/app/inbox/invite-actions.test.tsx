// @vitest-environment jsdom

import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import { InboxInviteActions } from "./invite-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the inbox actions of a captain offer", () => {
  const renderOffer = () =>
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions kind="captain_offer" invitationId="offer-1" expectedUserId="user-1" />
      </UIPrimitivesProvider>,
    );

  it("asks before taking the role and sends the accept to the offer's own endpoint", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ status: "accepted" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderOffer();

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima peran kapten?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [requestedUrl] = fetchMock.mock.calls[0] as unknown[];
    expect(requestedUrl).toBe("/api/v1/me/invitations/captain-offer/offer-1/accept");
  });

  it("asks before turning the offer down and sends the decline to the offer's own endpoint", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ status: "declined" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    renderOffer();

    fireEvent.click(screen.getByRole("button", { name: "Tolak" }));
    await screen.findByText("Tolak tawaran ini?");
    const confirmButtons = screen.getAllByRole("button", { name: "Tolak" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [requestedUrl] = fetchMock.mock.calls[0] as unknown[];
    expect(requestedUrl).toBe("/api/v1/me/invitations/captain-offer/offer-1/decline");
  });

  it("says the registration closed when the offer is accepted after the close", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "captain_offer_registration_closed" } }), {
            status: 409,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    renderOffer();

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima peran kapten?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText("Pendaftaran sudah ditutup. Kapten tetap seperti semula."),
    ).toBeTruthy();
  });
});

describe("the text before an accept", () => {
  const bodyOfTheAcceptPopUp = async (actions: ReactElement) => {
    render(<UIPrimitivesProvider>{actions}</UIPrimitivesProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByRole("dialog");
    return document.querySelector(".modal-body")?.textContent;
  };

  it.each([
    [
      "of a registered team",
      true,
      "Tim ini sudah terdaftar. Jika Anda menerima undangan ini, Anda langsung terdaftar di lomba bersama tim. Penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
    ],
    [
      "of a team that is not registered yet",
      false,
      "Anda akan bergabung sesuai undangan ini. Saat kapten mendaftarkan tim, penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim. Jika Anda mengirim bukti transfer, penyelenggara juga menerima nama lengkap Anda.",
    ],
  ])("says what the organizer receives %s", async (_name, joinsRegisteredTeam, expected) => {
    const body = await bodyOfTheAcceptPopUp(
      <InboxInviteActions
        kind="team"
        invitationId="inv-1"
        expectedUserId="user-1"
        joinsRegisteredTeam={joinsRegisteredTeam}
      />,
    );

    expect(body).toBe(expected);
  });

  it("says nothing about an organizer on an invitation to an institution", async () => {
    const body = await bodyOfTheAcceptPopUp(
      <InboxInviteActions kind="institution" invitationId="inv-1" expectedUserId="user-1" />,
    );

    expect(body).toBe("Anda akan bergabung sesuai undangan ini.");
  });
});

describe("the inbox actions of a team invitation", () => {
  it("says registration has closed when a team invite is accepted after the close", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: "team_competition_registration_closed" } }), {
          status: 422,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions
          kind="team"
          invitationId="inv-1"
          expectedUserId="user-1"
          joinsRegisteredTeam={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima undangan?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(
        "Pendaftaran lomba ini sudah ditutup, jadi undangan tim ini tidak dapat diterima lagi.",
      ),
    ).toBeTruthy();
    const [requestedUrl] = fetchMock.mock.calls[0] as unknown[];
    expect(requestedUrl).toBe("/api/v1/me/invitations/team/inv-1/accept");
  });

  it("says the cabang was cancelled when a team invite is accepted after the cancel", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "cabang_cancelled" } }), {
            status: 409,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions
          kind="team"
          invitationId="inv-1"
          expectedUserId="user-1"
          joinsRegisteredTeam={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima undangan?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(
        "Cabang lomba ini sudah dibatalkan, jadi undangan tim ini tidak dapat diterima.",
      ),
    ).toBeTruthy();
  });

  it("says why an owner or staff member of the competition's institution cannot accept a team invite", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "team_host_of_competition" } }), {
            status: 403,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions
          kind="team"
          invitationId="inv-1"
          expectedUserId="user-1"
          joinsRegisteredTeam={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima undangan?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(
        "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.",
      ),
    ).toBeTruthy();
  });

  it("says the organiser is suspended when the invitee takes a team invite", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "institution_suspended" } }), {
            status: 403,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions
          kind="team"
          invitationId="inv-1"
          expectedUserId="user-1"
          joinsRegisteredTeam={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima undangan?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(
        "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
      ),
    ).toBeTruthy();
  });

  it("says the competition is under review when the invitee takes a team invite", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "competition_frozen" } }), {
            status: 409,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions
          kind="team"
          invitationId="inv-1"
          expectedUserId="user-1"
          joinsRegisteredTeam={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima undangan?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(COMPETITION_FREEZE_REFUSAL_COPY.competition_frozen),
    ).toBeTruthy();
  });
});

describe("the inbox actions of an institution invitation", () => {
  it("says an owner or staff invitation from a host whose trust staff removed cannot be taken", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: "invitation_inviter_trust_removed" } }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions kind="institution" invitationId="inv-1" expectedUserId="user-1" />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima undangan?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(
        "Status tepercaya akun pengundang dicabut staf Lombakita, jadi undangan sebagai pemilik atau staf ini tidak dapat diterima. Minta pemilik lain di institusi itu mengirim undangan baru (undangan sebagai staf juga dapat dikirim staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
      ),
    ).toBeTruthy();
    const [requestedUrl] = fetchMock.mock.calls[0] as unknown[];
    expect(requestedUrl).toBe("/api/v1/me/invitations/institution/inv-1/accept");
  });

  it("tells the invitee to decline an owner invitation whose sender is not an owner", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: "invitation_inviter_not_owner" } }), {
            status: 403,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    render(
      <UIPrimitivesProvider>
        <InboxInviteActions kind="institution" invitationId="inv-1" expectedUserId="user-1" />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Terima" }));
    await screen.findByText("Terima undangan?");
    const confirmButtons = screen.getAllByRole("button", { name: "Terima" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(
        "Pengirim undangan ini bukan pemilik aktif institusi itu, jadi undangan sebagai pemilik ini tidak dapat diterima. Tolak undangan ini, lalu minta pemilik institusi itu mengirim undangan baru.",
      ),
    ).toBeTruthy();
  });
});
