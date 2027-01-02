// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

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

const sentMessage = () =>
  mocks.sendEmail.mock.calls[0]![0] as { subject: string; text: string; html: string };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveEmailDelivery.mockReturnValue({ apiKey: "key", from: "noreply@lombakita.test" });
  mocks.sendEmail.mockResolvedValue({ data: { id: "email_1" }, error: null });
});

describe("the institution invitation email", () => {
  it("escapes the workspace name in the html and keeps it as typed elsewhere", async () => {
    const workspaceName = `Yayasan <a href="https://contoh.test">Klik</a> & Rekan`;

    await sendInstitutionInvitationEmail({
      toEmail: "dewi@example.test",
      institutionDisplayName: workspaceName,
      invitedRole: "institution_staff",
      expiresAt: new Date("2026-12-31T16:59:00.000Z"),
      mode: "targeted",
      language: "id",
    });

    const { subject, text, html } = sentMessage();
    expect(html).toContain(
      "<strong>Yayasan &lt;a href=&quot;https://contoh.test&quot;&gt;Klik&lt;/a&gt; &amp; Rekan</strong>",
    );
    expect(html).not.toContain(`<a href="https://contoh.test">`);
    expect(html).not.toContain("Klik</a>");
    expect(subject).toBe(`Undangan bergabung ke ${workspaceName} di Lombakita`);
    expect(text).toContain(`Anda diundang untuk bergabung ke ${workspaceName} sebagai`);
  });
});
