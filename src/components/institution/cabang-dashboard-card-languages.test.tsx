// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { CabangDashboardCard, type CabangDashboardCardView } from "./cabang-dashboard-card";

const FISIKA: CabangDashboardCardView = {
  id: "cat_4",
  position: 3,
  title: "Fisika",
  registrationEndAt: "2027-03-15T16:59:00.000Z",
  isPaid: true,
  feeWaves: [{ position: 0, amount: 60000, endDate: null }],
  participationState: "collecting_entries",
  entrantCount: 1500,
  unpaidCount: 1,
  missingDocumentCount: 1,
  resultPublishedCount: 0,
};

const show = (card: CabangDashboardCardView, showsTitle: boolean) =>
  render(
    <LanguageProvider language="en">
      <CabangDashboardCard card={card} href="/x" paymentsHref="/pay" showsTitle={showsTitle} />
    </LanguageProvider>,
  );

const valueOf = (term: string): string | null | undefined =>
  screen.getByText(term).nextElementSibling?.textContent;

describe("a branch card in English", () => {
  it("names its state, its figures and its links", () => {
    show(FISIKA, true);

    expect(screen.getByText("Gathering participants")).toBeTruthy();
    expect(screen.getByText("Registration closes")).toBeTruthy();
    expect(valueOf("Registered participants")).toBe("1,500");
    expect(valueOf("Not paid")).toBe("1");
    expect(valueOf("Missing documents")).toBe("1");
    expect(valueOf("Published results")).toBe("0");
    expect(screen.getByRole("link", { name: "Manage branch" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Payment verification Fisika" }).textContent).toBe(
      "Payment verification",
    );
  });

  it("heads the only branch as Participants", () => {
    show(FISIKA, false);

    expect(screen.getByRole("article", { name: "Participants" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Participants" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Manage" })).toBeTruthy();
  });

  it("gives the reason of a canceled branch", () => {
    show({ ...FISIKA, participationState: "cancelled" }, true);

    expect(screen.getByText("Canceled")).toBeTruthy();
    expect(screen.getByText("The minimum number of participants was not reached.")).toBeTruthy();
  });
});
