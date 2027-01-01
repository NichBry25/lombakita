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
  Resend: vi.fn().mockImplementation(function () {
    return {
      emails: { send: mocks.sendEmail },
    };
  }),
}));

import { sendInstitutionInvitationEmail } from "./invitation-email";

type Role = "institution_owner" | "institution_staff" | "institution_member";

const EXPIRES_AT = new Date("2026-12-31T16:00:00.000Z");
const INBOX_URL = "https://lombakita.test/inbox";
const CLAIM_URL = "https://lombakita.test/auth/login?invite=rawtok";
const NAME = "Kampus <Uji>";
const NAME_HTML = "Kampus &lt;Uji&gt;";

const ROLE_WORDS: Record<AppLanguage, Record<Role, string>> = {
  id: {
    institution_owner: "Pemilik institusi",
    institution_staff: "Staf institusi",
    institution_member: "Anggota institusi",
  },
  en: {
    institution_owner: "an institution owner",
    institution_staff: "an institution staff member",
    institution_member: "an institution member",
  },
};

const ROLES: Role[] = ["institution_owner", "institution_staff", "institution_member"];

const expectedHtml = (parts: {
  heading: string;
  invitedLine: string;
  roleLine: string;
  leadLine: string;
  url: string;
  button: string;
  otherLinkLead: string;
  expiryLine: string;
}) => `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; color: #14453d;">
        <h2 style="margin-bottom: 12px;">${parts.heading}</h2>
        <p style="margin: 0 0 12px;">
          ${parts.invitedLine}
          ${parts.roleLine}
        </p>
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

const expectedEmail = (language: AppLanguage, mode: "claim" | "targeted", role: Role) => {
  const roleWords = ROLE_WORDS[language][role];
  const url = mode === "claim" ? CLAIM_URL : INBOX_URL;

  if (language === "id") {
    const leadLine =
      mode === "claim"
        ? `Buat akun Lombakita dengan email ini untuk menerima undangan sebagai ${roleWords}.`
        : `Buka kotak masuk Anda di Lombakita untuk menerima atau menolak undangan sebagai ${roleWords}.`;
    const expiryLine = "Undangan ini berlaku hingga 31 Desember 2026.";

    return {
      subject: `Undangan bergabung ke ${NAME} di Lombakita`,
      text: [
        `Anda diundang untuk bergabung ke ${NAME} sebagai ${roleWords} di Lombakita.`,
        "",
        leadLine,
        url,
        "",
        expiryLine,
        "",
        "Jika Anda tidak merasa diundang, abaikan email ini.",
      ].join("\n"),
      html: expectedHtml({
        heading: "Undangan Lombakita",
        invitedLine: `Anda diundang untuk bergabung ke <strong>${NAME_HTML}</strong>`,
        roleLine: `sebagai <strong>${roleWords}</strong>.`,
        leadLine,
        url,
        button: mode === "claim" ? "Daftar untuk menerima" : "Buka kotak masuk",
        otherLinkLead: "Atau gunakan tautan ini:",
        expiryLine,
      }),
    };
  }

  const leadLine =
    mode === "claim"
      ? `Create a Lombakita account with this email to accept the invitation as ${roleWords}.`
      : `Open your inbox on Lombakita to accept or decline the invitation as ${roleWords}.`;
  const expiryLine = "This invitation is valid until 31 December 2026.";

  return {
    subject: `Invitation to join ${NAME} on Lombakita`,
    text: [
      `You are invited to join ${NAME} as ${roleWords} on Lombakita.`,
      "",
      leadLine,
      url,
      "",
      expiryLine,
      "",
      "If you did not expect this invitation, ignore this email.",
    ].join("\n"),
    html: expectedHtml({
      heading: "Lombakita invitation",
      invitedLine: `You are invited to join <strong>${NAME_HTML}</strong>`,
      roleLine: `as <strong>${roleWords}</strong>.`,
      leadLine,
      url,
      button: mode === "claim" ? "Sign up to accept" : "Open inbox",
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

const cases = (["id", "en"] as const).flatMap((language) =>
  (["claim", "targeted"] as const).flatMap((mode) =>
    ROLES.map((role) => [language, mode, role] as const),
  ),
);

describe("the institution invitation email in one language", () => {
  it.each(cases)("words %s %s for %s", async (language, mode, role) => {
    await sendInstitutionInvitationEmail({
      toEmail: "dewi@example.test",
      institutionDisplayName: NAME,
      invitedRole: role,
      expiresAt: EXPIRES_AT,
      mode,
      rawToken: "rawtok",
      language,
    });

    expect(sentMessage()).toEqual({
      from: "noreply@lombakita.test",
      to: "dewi@example.test",
      ...expectedEmail(language, mode, role),
    });
  });
});

const bothLanguageCases = (["claim", "targeted"] as const).flatMap((mode) =>
  ROLES.map((role) => [mode, role] as const),
);

describe("the institution invitation email in both languages", () => {
  it.each(bothLanguageCases)(
    "holds the Indonesian text before the English one, %s for %s",
    async (mode, role) => {
      await sendInstitutionInvitationEmail({
        toEmail: "dewi@example.test",
        institutionDisplayName: NAME,
        invitedRole: role,
        expiresAt: EXPIRES_AT,
        mode,
        rawToken: "rawtok",
        language: null,
      });

      const indonesian = expectedEmail("id", mode, role);
      const english = expectedEmail("en", mode, role);
      expect(sentMessage()).toEqual({
        from: "noreply@lombakita.test",
        to: "dewi@example.test",
        subject: `${indonesian.subject} / ${english.subject}`,
        text: `${indonesian.text}\n\n----------\n\n${english.text}`,
        html: `<div lang="id">${indonesian.html}</div><hr style="color: #3d5c56;" /><div lang="en">${english.html}</div>`,
      });
    },
  );
});
