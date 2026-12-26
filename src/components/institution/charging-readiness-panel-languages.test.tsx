// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { ChargingBlocker } from "@/server/finance/charging-readiness";
import { ChargingReadinessPanel } from "./charging-readiness-panel";

const drawPanel = (language: AppLanguage, blocker: ChargingBlocker, viewerIsOwner = true) =>
  render(
    <LanguageProvider language={language}>
      <ChargingReadinessPanel
        blockers={[blocker]}
        institutionSlug="institusi-contoh"
        viewerIsOwner={viewerIsOwner}
      />
    </LanguageProvider>,
  );

const textOf = (element: Element | null): string =>
  (element?.textContent ?? "").replace(/\s+/g, " ").trim();

describe("the readiness panel in English", () => {
  it("says that paid registration is off and nothing was taken down", () => {
    const { container } = drawPanel("en", "institution_unverified");

    expect(textOf(container.querySelector("summary"))).toBe(
      "Paid registration cannot be turned on yet. Published competitions stay live and are not taken down.",
    );
  });

  it("tells staff who fills in the payment details", () => {
    const { container } = drawPanel("en", "payment_instructions_missing", false);

    expect(textOf(container.querySelector("li"))).toBe(
      "The payment details are not filled in yet. An owner of the institution fills in the payment details in Settings.",
    );
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("every refusal in both languages", () => {
  const BLOCKERS = [
    [
      "institution_unverified",
      "Institusi ini belum terverifikasi. Ajukan verifikasi",
      "This institution is not verified yet. Request verification",
      "/institution/institusi-contoh/verification",
    ],
    [
      "payment_instructions_missing",
      "Informasi pembayaran belum diisi. Isi informasi pembayaran",
      "The payment details are not filled in yet. Fill in the payment details",
      "/institution/institusi-contoh/settings",
    ],
    [
      "fee_rule_not_in_force",
      "Tarif layanan Lombakita belum dikonfigurasi. Hubungi tim Lombakita.",
      "The Lombakita service fee rate is not set up yet. Contact Lombakita staff.",
      null,
    ],
    [
      "fee_rule_consent_missing",
      "Ada lomba berbayar yang menunggu persetujuan biaya layanan baru. Buka daftar lomba",
      "A paid competition is waiting for the approval of a new service fee. Open the competition list",
      "/institution/institusi-contoh/competitions",
    ],
  ] as const;

  const CASES = BLOCKERS.flatMap(([blocker, indonesian, english, address]) => [
    ["id", blocker, indonesian, address] as const,
    ["en", blocker, english, address] as const,
  ]);

  it.each(CASES)("in %s: %s", (language, blocker, sentence, address) => {
    const { container } = drawPanel(language, blocker);

    expect(textOf(container.querySelector("li"))).toBe(sentence);
    expect(container.querySelector("a")?.getAttribute("href") ?? null).toBe(address);
  });
});
