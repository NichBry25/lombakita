// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";

const mocks = vi.hoisted(() => ({
  resolveEmailDelivery: vi.fn(),
  sendEmail: vi.fn(),
  serverEnv: { appEnv: "test" as string },
}));

vi.mock("@/config/env.server", () => ({ serverEnv: mocks.serverEnv }));
vi.mock("@/config/env", () => ({ publicEnv: { appUrl: "https://lombakita.test" } }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/email/delivery", () => ({ resolveEmailDelivery: mocks.resolveEmailDelivery }));
vi.mock("resend", () => ({
  Resend: vi.fn().mockImplementation(() => ({
    emails: { send: mocks.sendEmail },
  })),
}));

import { sendTeamInvitationEmail, wordTeamInvitationEmailInBothLanguages } from "./team-email";

const EXPIRES_AT = new Date("2026-12-15T16:30:00.000Z");
const INBOX_URL = "https://lombakita.test/inbox";
const CLAIM_URL = "https://lombakita.test/auth/login?invite=rawtok";

type Invitation = {
  mode: "claim" | "targeted";
  joinsRegisteredTeam: boolean;
  inviterDisplayName: string | null;
};

const expectedHtml = (parts: {
  heading: string;
  invitedSentence: string;
  teamLine: string;
  registeredParagraph: string;
  leadLine: string;
  url: string;
  button: string;
  otherLinkLead: string;
  expiryLine: string;
}) => `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
        <h2 style="margin-bottom: 12px;">${parts.heading}</h2>
        <p style="margin: 0 0 12px;">
          ${parts.invitedSentence}
        </p>
        <p style="margin: 0 0 12px;">
          ${parts.teamLine}
        </p>
        ${parts.registeredParagraph}
        <p style="margin: 0 0 16px;">${parts.leadLine}</p>
        <p style="margin: 0 0 16px;">
          <a href="${parts.url}" style="background: #c6491b; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 8px; display: inline-block;">
            ${parts.button}
          </a>
        </p>
        <p style="margin: 0 0 10px;">${parts.otherLinkLead}</p>
        <p style="word-break: break-all; margin: 0 0 12px;">
          <a href="${parts.url}">${parts.url}</a>
        </p>
        <p style="margin: 0; color: #3d5c56;">${parts.expiryLine}</p>
      </div>
    `;

const registeredParagraph = (line: string | null) =>
  line === null ? "" : `<p style="margin: 0 0 12px;">${line}</p>`;

const expectedEmail = (language: AppLanguage, invitation: Invitation) => {
  const isClaim = invitation.mode === "claim";
  const url = isClaim ? CLAIM_URL : INBOX_URL;

  if (language === "id") {
    const inviter = invitation.inviterDisplayName ?? "Kapten tim";
    const registeredLine = invitation.joinsRegisteredTeam
      ? "Tim ini sudah terdaftar. Jika Anda menerima undangan ini sebelum pendaftaran ditutup, Anda langsung terdaftar bersama tim."
      : null;
    const leadLine = isClaim
      ? "Buat akun Lombakita dengan email ini untuk menerima atau menolak undangan."
      : "Buka kotak masuk Anda di Lombakita untuk menerima atau menolak undangan.";
    const expiryLine =
      "Undangan ini berlaku hingga pendaftaran ditutup pada 15 Desember 2026 pukul 23.30 WIB.";

    return {
      subject: "Undangan tim: Tim <Satu> untuk Lomba <Uji>",
      text: [
        `${inviter} mengundang Anda untuk bergabung dengan sebuah tim`,
        "pada lomba Lomba <Uji> di Lombakita.",
        "",
        "tim: Tim <Satu>",
        ...(registeredLine === null ? [] : ["", registeredLine]),
        "",
        leadLine,
        url,
        "",
        expiryLine,
        "",
        "Jika Anda tidak merasa diundang, abaikan email ini.",
      ].join("\n"),
      html: expectedHtml({
        heading: "Undangan tim Lombakita",
        invitedSentence: `<strong>${inviter}</strong> mengundang Anda untuk bergabung dengan sebuah tim pada lomba <strong>Lomba &lt;Uji&gt;</strong>.`,
        teamLine: `tim: <strong style="color: #5a6a1f;">Tim &lt;Satu&gt;</strong>`,
        registeredParagraph: registeredParagraph(registeredLine),
        leadLine,
        url,
        button: isClaim ? "Daftar untuk menerima" : "Buka kotak masuk",
        otherLinkLead: "Atau gunakan tautan ini:",
        expiryLine,
      }),
    };
  }

  const inviter = invitation.inviterDisplayName ?? "The team captain";
  const registeredLine = invitation.joinsRegisteredTeam
    ? "This team is already registered. If you accept this invitation before registration closes, you are registered with the team right away."
    : null;
  const leadLine = isClaim
    ? "Create a Lombakita account with this email to accept or decline the invitation."
    : "Open your inbox on Lombakita to accept or decline the invitation.";
  const expiryLine =
    "This invitation is valid until registration closes on 15 December 2026 at 23:30 WIB.";

  return {
    subject: "Team invitation: Tim <Satu> for Lomba <Uji>",
    text: [
      `${inviter} invites you to join a team`,
      "for the competition Lomba <Uji> on Lombakita.",
      "",
      "Team: Tim <Satu>",
      ...(registeredLine === null ? [] : ["", registeredLine]),
      "",
      leadLine,
      url,
      "",
      expiryLine,
      "",
      "If you did not expect this invitation, ignore this email.",
    ].join("\n"),
    html: expectedHtml({
      heading: "Team invitation on Lombakita",
      invitedSentence: `<strong>${inviter}</strong> invites you to join a team for the competition <strong>Lomba &lt;Uji&gt;</strong>.`,
      teamLine: `Team: <strong style="color: #5a6a1f;">Tim &lt;Satu&gt;</strong>`,
      registeredParagraph: registeredParagraph(registeredLine),
      leadLine,
      url,
      button: isClaim ? "Sign up to accept" : "Open inbox",
      otherLinkLead: "Or use this link:",
      expiryLine,
    }),
  };
};

const sentMessage = () =>
  mocks.sendEmail.mock.calls[0]![0] as { subject: string; text: string; html: string };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveEmailDelivery.mockReturnValue({ apiKey: "key", from: "noreply@lombakita.test" });
  mocks.sendEmail.mockResolvedValue({ data: { id: "email_1" }, error: null });
});

const INVITATIONS: Invitation[] = [
  { mode: "targeted", joinsRegisteredTeam: false, inviterDisplayName: "Budi" },
  { mode: "targeted", joinsRegisteredTeam: true, inviterDisplayName: null },
  { mode: "claim", joinsRegisteredTeam: false, inviterDisplayName: null },
  { mode: "claim", joinsRegisteredTeam: true, inviterDisplayName: "Budi" },
];

const cases = (["id", "en"] as const).flatMap((language) =>
  INVITATIONS.map((invitation) => [language, invitation] as const),
);

describe("the team invitation email in one language", () => {
  it.each(cases)("words %s for %o", async (language, invitation) => {
    await sendTeamInvitationEmail({
      toEmail: "dewi@example.test",
      teamName: "Tim <Satu>",
      competitionTitle: "Lomba <Uji>",
      expiresAt: EXPIRES_AT,
      rawToken: "rawtok",
      language,
      ...invitation,
    });

    expect(sentMessage()).toEqual({
      from: "noreply@lombakita.test",
      to: "dewi@example.test",
      ...expectedEmail(language, invitation),
    });
  });
});

describe("the team invitation email in both languages", () => {
  it.each([false, true])(
    "holds the Indonesian text before the English one when the team is registered: %s",
    (joinsRegisteredTeam) => {
      const invitation = {
        joinsRegisteredTeam,
        inviterDisplayName: "Budi",
      };

      const message = wordTeamInvitationEmailInBothLanguages({
        teamName: "Tim <Satu>",
        competitionTitle: "Lomba <Uji>",
        expiresAt: EXPIRES_AT,
        rawToken: "rawtok",
        ...invitation,
      });

      const indonesian = expectedEmail("id", { ...invitation, mode: "claim" });
      const english = expectedEmail("en", { ...invitation, mode: "claim" });
      expect(message).toEqual({
        subject: `${indonesian.subject} / ${english.subject}`,
        text: `${indonesian.text}\n\n${english.text}`,
        html: `<div lang="id">${indonesian.html}</div><div lang="en">${english.html}</div>`,
      });
    },
  );
});
