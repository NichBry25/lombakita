// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ChargingReadinessPanel } from "./charging-readiness-panel";

const SLUG = "institusi-contoh";
const STAFF_LINE = "Pemilik institusi mengisi informasi pembayaran di Pengaturan.";

afterEach(cleanup);

describe("ChargingReadinessPanel", () => {
  it("shows the owner the link to the settings page", () => {
    render(
      <ChargingReadinessPanel
        blockers={["payment_instructions_missing"]}
        institutionSlug={SLUG}
        viewerIsOwner
      />,
    );

    const link = screen.getByRole("link", { name: "Isi informasi pembayaran" });
    expect(link.getAttribute("href")).toBe(`/institution/${SLUG}/settings`);
    expect(screen.queryByText(STAFF_LINE)).toBeNull();
  });

  it("shows staff the line without a link", () => {
    render(
      <ChargingReadinessPanel
        blockers={["payment_instructions_missing"]}
        institutionSlug={SLUG}
        viewerIsOwner={false}
      />,
    );

    expect(screen.getByText(STAFF_LINE)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Isi informasi pembayaran" })).toBeNull();
    for (const link of screen.queryAllByRole("link")) {
      expect(link.getAttribute("href")?.endsWith("/settings")).toBe(false);
    }
  });

  it("keeps the verification link and the Lombakita line for both roles", () => {
    render(
      <ChargingReadinessPanel
        blockers={["institution_unverified", "fee_rule_not_in_force"]}
        institutionSlug={SLUG}
        viewerIsOwner={false}
      />,
    );

    const link = screen.getByRole("link", { name: "Ajukan verifikasi" });
    expect(link.getAttribute("href")).toBe(`/institution/${SLUG}/verification`);
    expect(screen.getByText("Hubungi tim Lombakita.")).toBeTruthy();
    expect(screen.queryByText(STAFF_LINE)).toBeNull();
  });

  it("names the lomba waiting for consent and links the lomba list", () => {
    render(
      <ChargingReadinessPanel
        blockers={["fee_rule_consent_missing"]}
        institutionSlug={SLUG}
        viewerIsOwner
      />,
    );

    expect(
      screen.getByText(/Ada lomba berbayar yang menunggu persetujuan biaya layanan baru\./),
    ).toBeTruthy();
    const link = screen.getByRole("link", { name: "Buka daftar lomba" });
    expect(link.getAttribute("href")).toBe(`/institution/${SLUG}/competitions`);
  });

  it("folds the reasons closed under a one-line title that says nothing was taken down", () => {
    const { container } = render(
      <ChargingReadinessPanel
        blockers={["institution_unverified"]}
        institutionSlug={SLUG}
        viewerIsOwner
      />,
    );

    const fold = container.querySelector("details");
    expect(fold?.open).toBe(false);
    const summary = fold?.querySelector("summary")?.textContent ?? "";
    expect(summary).toContain("Pendaftaran berbayar belum dapat diaktifkan.");
    expect(summary).toContain("tetap tayang dan tidak diturunkan");
    expect(fold?.querySelector("ul")?.textContent).toContain("Institusi ini belum terverifikasi.");
  });

  it("ends its summary in the drawn chevron icon, after the words", () => {
    const { container } = render(
      <ChargingReadinessPanel
        blockers={["institution_unverified"]}
        institutionSlug={SLUG}
        viewerIsOwner
      />,
    );

    const summary = container.querySelector("details > summary");

    expect(summary?.lastElementChild?.classList.contains("ui-icon")).toBe(true);
    expect(summary?.lastElementChild?.classList.contains("reading-fold-chevron")).toBe(true);
  });

  it("renders nothing without a blocker", () => {
    const { container } = render(
      <ChargingReadinessPanel blockers={[]} institutionSlug={SLUG} viewerIsOwner />,
    );

    expect(container.innerHTML).toBe("");
  });
});
