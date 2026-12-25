// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { HostStatus } from "@/server/host-trust/host-check-service";
import { HostStatusCard } from "./host-status-card";

vi.mock("next/navigation", () => ({ usePathname: () => "/recruiter-dashboard" }));

const WAIT = "Estimated time: 24 hours on working days.";
const TRUSTED = "Your account is trusted. The competitions you publish go live right away.";
const NOT_TRUSTED = `Your first competition is checked by staff before it goes live. ${WAIT} To go faster, use an organization email, for example name@campus.ac.id, so that it goes live right away. Once the code matches, your competitions go live right away without a staff check.`;
const TRUSTED_WORKSPACE_STATUS = `The competitions you publish in an institution with a trusted owner go live right away. In other institutions, your first competition is checked by staff before it goes live. ${WAIT}`;
const TRUSTED_WORKSPACE = `${TRUSTED_WORKSPACE_STATUS} Confirm an organization email, for example name@campus.ac.id, so that your competitions go live right away in all institutions. Once the code matches, your competitions go live right away without a staff check.`;
const CONFIRMED = `Your organization email is confirmed. Your first competition is still checked by staff before it goes live. ${WAIT}`;

const fetchMock = vi.fn();

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const answerConfirmWith = (trustSource: string | null) => {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) =>
    String(input).endsWith("/code")
      ? jsonResponse({ organizationEmailCode: { email: "a@kampus.example" } })
      : jsonResponse({ organizationEmail: { email: "a@kampus.example", trustSource } }),
  );
};

const renderCard = (status: HostStatus) =>
  render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>
        <HostStatusCard expectedUserId="user-42" status={status} />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

// The paragraph or panel that holds the status sentence and its guide link.
const statusTexts = (): string[] =>
  screen
    .getAllByRole("link", { name: "Learn about trusted status" })
    .map((link) => link.parentElement?.textContent ?? "");

const withGuide = (sentence: string) => `${sentence} Learn about trusted status.`;

const confirmTheOrganizationEmail = async () => {
  fireEvent.change(screen.getByLabelText(/^Organization email/), {
    target: { value: "a@kampus.example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send code" }));
  fireEvent.change(await screen.findByLabelText(/^6-digit code/), {
    target: { value: "123456" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the host status card in English", () => {
  it("says in one line that a trusted host publishes at once", () => {
    renderCard({ state: "trusted" });

    expect(document.querySelector(".host-status-line")?.textContent).toBe(
      `Organizer status: ${withGuide(TRUSTED)}`,
    );
  });

  it("links the English guide", () => {
    renderCard({ state: "trusted" });

    const link = screen.getByRole("link", { name: "Learn about trusted status" });
    expect(link.getAttribute("href")).toBe("/en/panduan#tepercaya");
  });

  it.each<[string, HostStatus, string]>([
    [
      "a waiting draft with its title",
      { state: "pending", competitionTitle: "Lomba Esai" },
      `The competition "Lomba Esai" is being checked by Lombakita staff. ${WAIT}`,
    ],
    [
      "a waiting draft without a title",
      { state: "pending" },
      `Your competition is being checked by Lombakita staff. ${WAIT}`,
    ],
    [
      "a removed trust",
      { state: "trust_removed" },
      "Staff removed the trusted status of your account. Your next competition is checked by staff before it goes live.",
    ],
    ["a host who is not trusted", { state: "not_trusted" }, NOT_TRUSTED],
    [
      "a workspace with a trusted owner",
      { state: "not_trusted", runsTrustedWorkspace: true },
      TRUSTED_WORKSPACE,
    ],
    [
      "a confirmed organization email",
      { state: "not_trusted", organizationEmailConfirmed: true },
      CONFIRMED,
    ],
    [
      "a confirmed organization email in a workspace with a trusted owner",
      { state: "not_trusted", runsTrustedWorkspace: true, organizationEmailConfirmed: true },
      TRUSTED_WORKSPACE_STATUS,
    ],
  ])("says what holds for %s", (_name, status, sentence) => {
    renderCard(status);

    expect(screen.getByRole("heading", { name: "Organizer status" })).toBeTruthy();
    expect(statusTexts()).toContain(withGuide(sentence));
  });

  it("says that the account is trusted after a confirm that trusts it", async () => {
    answerConfirmWith("organization_email");
    renderCard({ state: "not_trusted" });

    await confirmTheOrganizationEmail();

    await vi.waitFor(() => expect(statusTexts()).toContain(withGuide(TRUSTED)));
  });

  it("says that the email is confirmed after a confirm that does not trust the account", async () => {
    answerConfirmWith(null);
    renderCard({ state: "not_trusted" });

    await confirmTheOrganizationEmail();

    await vi.waitFor(() => expect(statusTexts()).toContain(withGuide(CONFIRMED)));
  });
});
