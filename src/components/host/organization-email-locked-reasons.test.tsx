// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { OrganizationEmailLockReason } from "@/server/host-trust/organization-email-service";
import { OrganizationEmailField } from "./organization-email-field";

vi.mock("next/navigation", () => ({ usePathname: () => "/auth/verify-role" }));

const CODE_URL = "/api/v1/me/organization-email/code";
const ADDRESS = "sekretaris@kampus.example";

const NAMES = {
  id: { address: /^Email organisasi/, send: /^Kirim/, codeBox: /^Kode 6 angka/, match: "Cocokkan" },
  en: {
    address: /^Organization email/,
    send: /^Send/,
    codeBox: /^6-digit code/,
    match: "Confirm",
  },
} as const;

const renderField = (language: AppLanguage) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <OrganizationEmailField expectedUserId="user-42" />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

// The code is sent, and the check of the typed code is refused as locked.
const lockTheCheck = (reason: OrganizationEmailLockReason | undefined) => {
  const details = reason === undefined ? undefined : { reason };
  const error = { code: "organization_email_code_locked", message: "Kalimat server.", details };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) !== CODE_URL) {
        return new Response(JSON.stringify({ error }), { status: 422 });
      }
      const sentCode = { email: ADDRESS, expiresAt: "2027-01-02T10:10:00.000Z" };
      return new Response(JSON.stringify({ organizationEmailCode: sentCode }));
    }),
  );
};

const checkACode = async (language: AppLanguage) => {
  const names = NAMES[language];
  renderField(language);
  fireEvent.change(screen.getByLabelText(names.address), { target: { value: ADDRESS } });
  fireEvent.click(screen.getByRole("button", { name: names.send }));
  const codeBox = await screen.findByLabelText(names.codeBox);
  fireEvent.change(codeBox, { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: names.match }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a locked code, in both languages", () => {
  // As [reason, Indonesian, English].
  const REASONS = [
    [
      "too_many_wrong_codes",
      "Kode salah 5 kali. Minta kode baru.",
      "The code was wrong 5 times. Request a new code.",
    ],
    [
      "domain_limit",
      "Terlalu banyak percobaan kode untuk domain email ini hari ini. Coba lagi besok.",
      "Too many code attempts for this email domain today. Try again tomorrow.",
    ],
    [
      "check_unavailable",
      "Kode belum dapat diperiksa saat ini. Tunggu beberapa menit sebelum mencoba lagi, atau minta kode baru.",
      "The code cannot be checked right now. Wait a few minutes before you try again, or request a new code.",
    ],
    [
      undefined,
      "Kode salah 5 kali. Minta kode baru.",
      "The code was wrong 5 times. Request a new code.",
    ],
  ] as const;

  const CASES = REASONS.flatMap(([reason, indonesian, english]) => [
    ["id", reason, indonesian] as const,
    ["en", reason, english] as const,
  ]);

  it.each(CASES)("says in %s why, with the reason %s", async (language, reason, sentence) => {
    lockTheCheck(reason);

    await checkACode(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});
