// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { readRequestLanguage } from "@/server/language/request-language";
import type { InboxItem } from "@/server/notifications/inbox-service";

const { mockListUserInbox, mockCountUnreadInboxItems } = vi.hoisted(() => ({
  mockListUserInbox: vi.fn(),
  mockCountUnreadInboxItems: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/server/auth/session", () => ({
  getCurrentSession: vi.fn(async () => ({ user: { id: "u_candidate", role: "candidate" } })),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/notifications/inbox-service", () => ({
  listUserInbox: mockListUserInbox,
  countUnreadInboxItems: mockCountUnreadInboxItems,
}));

import InboxPage from "@/app/inbox/page";

const CLOSE = new Date("2026-11-30T16:59:00.000Z");

const renderInboxIn = async (language: AppLanguage, items: InboxItem[]) => {
  vi.mocked(readRequestLanguage).mockResolvedValue(language);
  mockListUserInbox.mockResolvedValue(items);
  const page = await InboxPage();
  return render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

const institutionInvite = (
  id: string,
  invitedRole: "institution_owner" | "institution_staff" | "institution_member",
): InboxItem => ({
  kind: "institution_invite",
  id,
  institutionName: `Institusi ${id}`,
  invitedRole,
  expiresAt: CLOSE,
  createdAt: CLOSE,
});

const captainOffer: InboxItem = {
  kind: "captain_offer",
  id: "offer_1",
  captainName: "Andi",
  teamName: "Tim Uji",
  competitionTitle: "Lomba Uji",
  createdAt: CLOSE,
};

const notice = (id: string, readAt: Date | null): InboxItem => ({
  kind: "notification",
  id,
  type: "result_published",
  title: `Hasil sudah terbit ${id}`,
  body: `Buka pendaftaran Anda ${id}.`,
  readAt,
  createdAt: CLOSE,
  linkHref: null,
});

beforeEach(() => {
  mockCountUnreadInboxItems.mockResolvedValue(0);
});

describe("the inbox page in English", () => {
  it("names the page and counts the unread notices", async () => {
    mockCountUnreadInboxItems.mockResolvedValue(3);

    await renderInboxIn("en", []);

    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Inbox");
    expect(screen.getByText("3 unread")).toBeTruthy();
  });

  it("says the inbox is quiet when there is nothing in it", async () => {
    await renderInboxIn("en", []);

    expect(screen.getByText("Your inbox is quiet")).toBeTruthy();
    expect(
      screen.getByText(
        "Notifications, institution invitations and team invitations will appear here.",
      ),
    ).toBeTruthy();
  });

  it("puts the title of the empty inbox above its sentence", async () => {
    await renderInboxIn("en", []);

    expect(document.querySelector(".empty-state-title")?.textContent).toBe("Your inbox is quiet");
    expect(document.querySelector(".empty-state-sentence")?.textContent).toBe(
      "Notifications, institution invitations and team invitations will appear here.",
    );
  });

  it("names each institution role of an invitation", async () => {
    await renderInboxIn("en", [
      institutionInvite("a", "institution_owner"),
      institutionInvite("b", "institution_staff"),
      institutionInvite("c", "institution_member"),
    ]);

    expect(screen.getByRole("heading", { name: "Invitations" })).toBeTruthy();
    expect(screen.getByText("Role: Owner")).toBeTruthy();
    expect(screen.getByText("Role: Staff")).toBeTruthy();
    expect(screen.getByText("Role: Member")).toBeTruthy();
    expect(screen.getAllByText("Expires")).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "Accept" })).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "Decline" })).toHaveLength(3);
  });

  it("says until when a team invitation holds", async () => {
    await renderInboxIn("en", [
      {
        kind: "team_invite",
        id: "inv_1",
        teamName: "Tim Uji",
        competitionTitle: "Lomba Uji",
        expiresAt: CLOSE,
        createdAt: CLOSE,
        joinsRegisteredTeam: false,
      },
    ]);

    expect(screen.getByText("Valid until")).toBeTruthy();
    expect(screen.getByRole("tooltip").textContent).toBe(
      "This invitation is valid until registration closes.",
    );
    expect(screen.getByText("Competition: Lomba Uji")).toBeTruthy();
  });

  it("names the team of a captain offer as it is typed", async () => {
    await renderInboxIn("en", [captainOffer]);

    expect(
      screen.getByText("Andi offers you the role of captain of the team Tim Uji in Lomba Uji."),
    ).toBeTruthy();
  });

  it("frames the notices and leaves their own title and text as they were sent", async () => {
    await renderInboxIn("en", [notice("n_1", null), notice("n_2", CLOSE)]);

    expect(screen.getByRole("heading", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Hasil sudah terbit n_1 (unread)" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Hasil sudah terbit n_2" })).toBeTruthy();
    expect(screen.getByText("Buka pendaftaran Anda n_1.")).toBeTruthy();
    expect(screen.getByText("Buka pendaftaran Anda n_2.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Mark as read" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Delete notification" })).toHaveLength(2);
  });
});

describe("the pop-up before accepting a team invitation on the page", () => {
  const teamInvite = (id: string, joinsRegisteredTeam: boolean): InboxItem => ({
    kind: "team_invite",
    id,
    teamName: `Tim ${id}`,
    competitionTitle: "Lomba Uji",
    expiresAt: CLOSE,
    createdAt: CLOSE,
    joinsRegisteredTeam,
  });

  it.each([
    [
      "of a registered team says that accepting registers the reader",
      true,
      "This team is already registered. If you accept this invitation, you are registered for the competition with the team right away. The organizer receives your name, username and email, and the submission and files you send.",
    ],
    [
      "of a team that is not registered says when the organizer receives their details",
      false,
      "You will join as described in this invitation. When the captain registers the team, the organizer receives your name, username and email, and the submission and files you send. If you send a proof of transfer, the organizer also receives your full name.",
    ],
  ])("%s", async (_name, joinsRegisteredTeam, body) => {
    await renderInboxIn("en", [teamInvite("inv_1", joinsRegisteredTeam)]);

    fireEvent.click(screen.getByRole("button", { name: "Accept" }));

    await screen.findByRole("dialog");
    expect(document.querySelector(".modal-body")?.textContent).toBe(body);
  });
});

describe("what an invited person reads about their username", () => {
  const sentences = {
    id: "Penyelenggara dapat melihat username Anda selama undangan ini belum dijawab.",
    en: "The organizer can see your username while this invitation is unanswered.",
  };
  const teamInvite = (joinsRegisteredTeam: boolean): InboxItem => ({
    kind: "team_invite",
    id: "inv_1",
    teamName: "Tim Uji",
    competitionTitle: "Lomba Uji",
    expiresAt: CLOSE,
    createdAt: CLOSE,
    joinsRegisteredTeam,
  });

  it.each(["id", "en"] as const)("stands once for a registered team in %s", async (language) => {
    await renderInboxIn(language, [teamInvite(true)]);

    expect(screen.getAllByText(sentences[language])).toHaveLength(1);
  });

  it.each(["id", "en"] as const)(
    "does not stand for any other invitation in %s",
    async (language) => {
      await renderInboxIn(language, [
        teamInvite(false),
        institutionInvite("a", "institution_staff"),
        captainOffer,
      ]);

      expect(screen.queryByText(sentences[language])).toBeNull();
    },
  );
});

describe("the captain offer of a team whose name starts with Tim", () => {
  it("reads the team once in Indonesian", async () => {
    await renderInboxIn("id", [captainOffer]);

    expect(screen.getByText("Andi menawarkan peran kapten Tim Uji di Lomba Uji.")).toBeTruthy();
  });
});
