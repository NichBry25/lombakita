// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { formatWib } from "@/lib/dates/date-format";
import type { InboxItem } from "@/server/notifications/inbox-service";

const { mockGetCurrentSession, mockListUserInbox, mockCountUnreadInboxItems, mockRedirect } =
  vi.hoisted(() => ({
    mockGetCurrentSession: vi.fn(),
    mockListUserInbox: vi.fn(),
    mockCountUnreadInboxItems: vi.fn(),
    mockRedirect: vi.fn(),
  }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));
vi.mock("@/server/auth/session", () => ({ getCurrentSession: mockGetCurrentSession }));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
vi.mock("@/server/notifications/inbox-service", () => ({
  listUserInbox: mockListUserInbox,
  countUnreadInboxItems: mockCountUnreadInboxItems,
}));
vi.mock("./invite-actions", () => ({ InboxInviteActions: () => null }));
vi.mock("./mark-read-button", () => ({
  MarkReadButton: ({ shape }: { shape: string }) => `[mark-read:${shape}]`,
}));
vi.mock("./mark-all-read-button", () => ({ MarkAllReadButton: () => "[mark-all-read]" }));
vi.mock("./delete-notification-button", () => ({ DeleteNotificationButton: () => null }));

import InboxPage from "@/app/inbox/page";

const CLOSE = new Date("2026-11-30T16:59:00.000Z");

const renderInboxWith = async (items: InboxItem[]): Promise<string> => {
  mockListUserInbox.mockResolvedValue(items);
  return renderToStaticMarkup(await InboxPage());
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetCurrentSession.mockResolvedValue({
    user: { id: "u_candidate", role: "candidate" },
    expires: new Date(Date.now() + 60_000).toISOString(),
  });
  mockCountUnreadInboxItems.mockResolvedValue(0);
});

describe("the header of the inbox page", () => {
  const headerOf = (markup: string): string =>
    markup.slice(markup.indexOf("<header"), markup.indexOf("</header>"));

  it("is the plain header with the title and no tile", async () => {
    const header = headerOf(await renderInboxWith([]));

    expect(header).toContain('class="page-heading"');
    expect(header).toContain("Kotak");
    expect(header).not.toContain("tile-header");
    expect(header).not.toContain("motif-tile");
    expect(header).not.toContain("institution-logo-tile");
  });

  it("keeps the unread count pill after the title", async () => {
    mockCountUnreadInboxItems.mockResolvedValue(3);

    const header = headerOf(await renderInboxWith([]));

    expect(header).toContain("3 belum dibaca");
  });
});

describe("the inbox page", () => {
  it("says a team invite is open until registration closes, with the close", async () => {
    const markup = await renderInboxWith([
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

    expect({
      saysOpenUntil: markup.includes("Berlaku hingga"),
      hintSaysRegistrationCloses: markup.includes(
        "Undangan ini berlaku sampai pendaftaran ditutup.",
      ),
      showsCloseDay: markup.includes(formatWib(CLOSE, "dayMonthShortNumeric")),
      showsCloseTime: markup.includes(formatWib(CLOSE, "clockTime")),
      writesTimeAfterYearWithComma: markup
        .replace(/<[^>]+>/g, "")
        .includes(`${formatWib(CLOSE, "yearOnly")}, ${formatWib(CLOSE, "clockTime")}`),
      writesNoPukul: markup.includes("pukul"),
      saysExpiry: markup.includes("Kedaluwarsa"),
    }).toEqual({
      saysOpenUntil: true,
      hintSaysRegistrationCloses: true,
      showsCloseDay: true,
      showsCloseTime: true,
      writesTimeAfterYearWithComma: true,
      writesNoPukul: false,
      saysExpiry: false,
    });
  });

  const USERNAME_SENTENCE =
    "Penyelenggara dapat melihat username Anda selama undangan ini belum dijawab.";

  const teamInvite = (joinsRegisteredTeam: boolean): InboxItem => ({
    kind: "team_invite",
    id: "inv_3",
    teamName: "Tim Uji",
    competitionTitle: "Lomba Uji",
    expiresAt: CLOSE,
    createdAt: CLOSE,
    joinsRegisteredTeam,
  });

  it("says once under a registered team that the organizer sees the username", async () => {
    const markup = await renderInboxWith([teamInvite(true)]);

    expect(markup.split(USERNAME_SENTENCE)).toHaveLength(2);
    expect(markup).toContain(`<p>Lomba: Lomba Uji</p><p>${USERNAME_SENTENCE}</p>`);
  });

  it.each([
    ["a team that is not registered", teamInvite(false)],
    [
      "an institution",
      {
        kind: "institution_invite",
        id: "inv_4",
        institutionName: "Institusi Uji",
        invitedRole: "institution_staff",
        expiresAt: CLOSE,
        createdAt: CLOSE,
      },
    ],
    [
      "a captain offer",
      {
        kind: "captain_offer",
        id: "offer_2",
        captainName: "Andi",
        teamName: "Tim Uji",
        competitionTitle: "Lomba Uji",
        createdAt: CLOSE,
      },
    ],
  ] as const)("says nothing on the username for %s", async (_name, item) => {
    const markup = await renderInboxWith([item]);

    expect(markup).not.toContain(USERNAME_SENTENCE);
  });

  it("puts a captain offer in the Undangan block with who offered what", async () => {
    const markup = await renderInboxWith([
      {
        kind: "captain_offer",
        id: "offer_1",
        captainName: "Andi",
        teamName: "Tim Uji",
        competitionTitle: "Lomba Uji",
        createdAt: CLOSE,
      },
    ]);

    const inviteBlock = markup.slice(markup.indexOf("inbox-invite-block"));
    expect({
      inInviteBlock: markup.includes("inbox-invite-block"),
      body: inviteBlock.includes("Andi menawarkan peran kapten Tim Uji di Lomba Uji."),
      noNotificationCard: markup.includes("inbox-notification-card"),
    }).toEqual({ inInviteBlock: true, body: true, noNotificationCard: false });
  });

  it("keeps the expiry line on an institution invite", async () => {
    const markup = await renderInboxWith([
      {
        kind: "institution_invite",
        id: "inv_2",
        institutionName: "Institusi Uji",
        invitedRole: "institution_staff",
        expiresAt: CLOSE,
        createdAt: CLOSE,
      },
    ]);

    expect({
      saysExpiry: markup.includes("Kedaluwarsa"),
      saysOpenUntilClose: markup.includes("sampai pendaftaran ditutup"),
    }).toEqual({ saysExpiry: true, saysOpenUntilClose: false });
  });

  const notice = (id: string, readAt: Date | null, linkHref: string | null = null): InboxItem => ({
    kind: "notification",
    id,
    type: "result_published",
    title: `Kabar ${id}`,
    body: "Isi",
    readAt,
    createdAt: CLOSE,
    linkHref,
  });

  const anchorsOfNotificationCard = (markup: string): string[] => {
    const card = markup.slice(markup.indexOf("inbox-notification-card"));
    return card.match(/<a [^>]*>[\s\S]*?<\/a>/g) ?? [];
  };

  it("renders title and body of a linked notice as one link", async () => {
    const address = "/candidate-dashboard/registrations/reg_1?tab=pembayaran-dokumen";
    const markup = await renderInboxWith([notice("n_1", CLOSE, address)]);

    const anchors = anchorsOfNotificationCard(markup);

    expect(anchors).toHaveLength(1);
    expect(anchors[0]).toContain(`href="${address}"`);
    expect(anchors[0]).toContain("<h3>Kabar n_1</h3>");
    expect(anchors[0]).toContain("<p>Isi</p>");
  });

  it("renders a notice without an address as it did", async () => {
    const markup = await renderInboxWith([notice("n_1", CLOSE, null)]);

    expect(anchorsOfNotificationCard(markup)).toHaveLength(0);
    expect(markup).toContain("<h3>Kabar n_1</h3>");
  });

  it("offers Tandai semua dibaca in the Notifikasi card while a notice is unread", async () => {
    const markup = await renderInboxWith([notice("n_1", CLOSE), notice("n_2", null)]);

    const card = markup.slice(markup.indexOf("inbox-notification-card"));
    expect(card).toContain("[mark-all-read]");
  });

  it("offers no Tandai semua dibaca when every notice is read", async () => {
    const markup = await renderInboxWith([notice("n_1", CLOSE), notice("n_2", CLOSE)]);

    expect(markup).not.toContain("[mark-all-read]");
  });

  it("offers Tandai dibaca as a tick icon button on a phone", async () => {
    const markup = await renderInboxWith([notice("n_1", null)]);

    expect(markup).toContain('<span class="inbox-mark-read-text">[mark-read:text]</span>');
    expect(markup).toContain('<span class="inbox-mark-read-icon">[mark-read:icon]</span>');
  });
});
