// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { HostStatus } from "@/server/host-trust/host-check-service";
import { HostStatusCard } from "./host-status-card";

vi.mock("next/navigation", () => ({ usePathname: () => "/recruiter-dashboard" }));

const CODE_URL = "/api/v1/me/organization-email/code";
const CONFIRM_URL = "/api/v1/me/organization-email/confirm";
const ADDRESS = "sekretaris@kampus.example";
const CODE_BOX_LABEL = /^Kode 6 angka(?: \* \(wajib\)| \(opsional\))?$/;
const EMAIL_FIELD_LABEL = /^Email organisasi(?: \(opsional\))?$/;

const TRUSTED_SENTENCE = "Akun Anda tepercaya. Lomba yang Anda terbitkan langsung tayang.";
const NOT_TRUSTED_SENTENCE =
  "Lomba pertama Anda diperiksa staf sebelum tayang. Perkiraan 1x24 jam pada hari kerja. Agar lebih cepat, gunakan email organisasi agar langsung tayang, misalnya nama@kampus.ac.id. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.";
const ORGANIZATION_EMAIL_CONFIRMED_SENTENCE =
  "Email organisasi Anda sudah terkonfirmasi. Lomba pertama Anda tetap diperiksa staf sebelum tayang. Perkiraan 1x24 jam pada hari kerja.";
const TRUSTED_WORKSPACE_PARAGRAPH =
  "Lomba yang Anda terbitkan di institusi dengan pemilik tepercaya langsung tayang. Di institusi lain, lomba pertama Anda diperiksa staf sebelum tayang. Perkiraan 1x24 jam pada hari kerja. Konfirmasi email organisasi agar langsung tayang di semua institusi, misalnya nama@kampus.ac.id. Begitu kodenya cocok, lomba Anda langsung tayang tanpa pemeriksaan staf.";
const TRUSTED_WORKSPACE_CONFIRMED_SENTENCE =
  "Lomba yang Anda terbitkan di institusi dengan pemilik tepercaya langsung tayang. Di institusi lain, lomba pertama Anda diperiksa staf sebelum tayang. Perkiraan 1x24 jam pada hari kerja.";

// Each status sentence ends with the guide link inside the same element; the match is the innermost
// element that holds the whole sentence, link included.
const withGuideLink =
  (sentence: string) =>
  (_content: string, element: Element | null): boolean => {
    const whole = `${sentence} Pelajari status tepercaya.`;
    if (element?.textContent !== whole) return false;
    return ![...element.children].some((child) => child.textContent === whole);
  };

const fetchMock = vi.fn();
let answerFor: Record<string, () => Response> = {};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const sentCode = () =>
  jsonResponse(200, {
    organizationEmailCode: { email: ADDRESS, expiresAt: "2026-11-25T10:10:00.000Z" },
  });

const confirmAnswering = (trustSource: string | null) => () =>
  jsonResponse(200, { organizationEmail: { email: ADDRESS, trustSource } });

const requestTo = (url: string): RequestInit | undefined => {
  const call = fetchMock.mock.calls.find(([input]) => String(input) === url);
  return call?.[1] as RequestInit | undefined;
};

const renderCard = (status: HostStatus) =>
  render(
    <UIPrimitivesProvider>
      <HostStatusCard expectedUserId="user-42" status={status} />
    </UIPrimitivesProvider>,
  );

const confirmTheOrganizationEmail = async () => {
  fireEvent.change(screen.getByLabelText(EMAIL_FIELD_LABEL), { target: { value: ADDRESS } });
  fireEvent.click(screen.getByRole("button", { name: /^Kirim/ }));
  fireEvent.change(await screen.findByLabelText(CODE_BOX_LABEL), { target: { value: "123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Cocokkan" }));
};

beforeEach(() => {
  answerFor = {};
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const answer = answerFor[String(input)];
    if (!answer) throw new Error(`unexpected request: ${String(input)}`);
    return answer();
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the host status card", () => {
  it("says in one line without a heading that a trusted host publishes at once", () => {
    renderCard({ state: "trusted" });

    expect(screen.queryByRole("heading", { name: "Status penyelenggara" })).toBeNull();
    const sentence = screen.getByText(withGuideLink(TRUSTED_SENTENCE));
    expect(sentence.parentElement?.textContent).toBe(
      `Status penyelenggara: ${TRUSTED_SENTENCE} Pelajari status tepercaya.`,
    );
    expect(sentence.parentElement?.id).toBe("status-penyelenggara");
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
  });

  it("carries the address the dashboard's Email organisasi task leads to", () => {
    renderCard({ state: "not_trusted" });

    const card = screen.getByRole("heading", { name: "Status penyelenggara" }).closest("section");
    expect(card?.id).toBe("status-penyelenggara");
  });

  it("links the trusted status section of the guide in every state", () => {
    const states: HostStatus["state"][] = ["trusted", "pending", "trust_removed", "not_trusted"];

    for (const state of states) {
      renderCard({ state });

      const link = screen.getByRole("link", { name: "Pelajari status tepercaya" });
      expect(link.getAttribute("href")).toBe("/panduan#tepercaya");
      cleanup();
    }
  });

  it("names the draft a waiting host sent", () => {
    renderCard({ state: "pending", competitionTitle: "Lomba Esai Nasional" });

    expect(screen.getByRole("heading", { name: "Status penyelenggara" })).toBeTruthy();
    expect(
      screen.getByText(
        withGuideLink(
          'Lomba "Lomba Esai Nasional" sedang diperiksa staf Lombakita. Perkiraan 1x24 jam pada hari kerja.',
        ),
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
  });

  it("names no draft when the server gave no title", () => {
    renderCard({ state: "pending" });

    expect(screen.getByRole("heading", { name: "Status penyelenggara" })).toBeTruthy();
    expect(
      screen.getByText(
        withGuideLink(
          "Lomba Anda sedang diperiksa staf Lombakita. Perkiraan 1x24 jam pada hari kerja.",
        ),
      ),
    ).toBeTruthy();
  });

  it("tells a host whose trust staff removed that the next competition is checked, and offers no Email organisasi", () => {
    renderCard({ state: "trust_removed" });

    expect(screen.getByRole("heading", { name: "Status penyelenggara" })).toBeTruthy();
    expect(
      screen.getByText(
        withGuideLink(
          "Status tepercaya akun Anda dicabut staf. Lomba berikutnya diperiksa staf sebelum tayang.",
        ),
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
  });

  it("offers an untrusted host the Email organisasi and says what happens without it", () => {
    renderCard({ state: "not_trusted" });

    expect(screen.getByRole("heading", { name: "Status penyelenggara" })).toBeTruthy();
    expect(screen.getByText(withGuideLink(NOT_TRUSTED_SENTENCE))).toBeTruthy();
    expect(screen.getByLabelText(EMAIL_FIELD_LABEL)).toBeTruthy();
    expect(screen.queryByText(withGuideLink(TRUSTED_WORKSPACE_PARAGRAPH))).toBeNull();
  });

  it("turns trusted when the confirmed Email organisasi trusts the account", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = confirmAnswering("organization_email");
    renderCard({ state: "not_trusted" });

    await confirmTheOrganizationEmail();

    expect(await screen.findByText(withGuideLink(TRUSTED_SENTENCE))).toBeTruthy();
    expect(screen.queryByText(withGuideLink(NOT_TRUSTED_SENTENCE))).toBeNull();
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toContain(TRUSTED_SENTENCE));
    expect(new Headers(requestTo(CODE_URL)?.headers).get("X-Expected-User-Id")).toBe("user-42");
    expect(new Headers(requestTo(CONFIRM_URL)?.headers).get("X-Expected-User-Id")).toBe("user-42");
  });

  it("stays untrusted when the confirmed Email organisasi does not trust the account", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = confirmAnswering(null);
    renderCard({ state: "not_trusted" });

    await confirmTheOrganizationEmail();

    expect(
      await screen.findByText(withGuideLink(ORGANIZATION_EMAIL_CONFIRMED_SENTENCE)),
    ).toBeTruthy();
    expect(screen.queryByText(withGuideLink(NOT_TRUSTED_SENTENCE))).toBeNull();
    expect(screen.queryByText(withGuideLink(TRUSTED_SENTENCE))).toBeNull();
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain(ORGANIZATION_EMAIL_CONFIRMED_SENTENCE),
    );
    expect(new Headers(requestTo(CONFIRM_URL)?.headers).get("X-Expected-User-Id")).toBe("user-42");
  });

  it("says in one paragraph that competitions in a workspace with a trusted owner go live at once and that the staff check holds elsewhere", () => {
    renderCard({ state: "not_trusted", runsTrustedWorkspace: true });

    expect(screen.getByRole("heading", { name: "Status penyelenggara" })).toBeTruthy();
    expect(screen.getByText(withGuideLink(TRUSTED_WORKSPACE_PARAGRAPH))).toBeTruthy();
    expect(screen.queryByText(withGuideLink(NOT_TRUSTED_SENTENCE))).toBeNull();
    expect(screen.getByLabelText(EMAIL_FIELD_LABEL)).toBeTruthy();
  });

  it("says an untrusted host with a confirmed Email organisasi that its first competition is still checked, and asks for no Email organisasi", () => {
    renderCard({ state: "not_trusted", organizationEmailConfirmed: true });

    expect(screen.getByRole("heading", { name: "Status penyelenggara" })).toBeTruthy();
    expect(screen.getByText(withGuideLink(ORGANIZATION_EMAIL_CONFIRMED_SENTENCE))).toBeTruthy();
    expect(screen.queryByText(withGuideLink(NOT_TRUSTED_SENTENCE))).toBeNull();
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
    expect(screen.queryByText(/dicabut|Cocok/)).toBeNull();
  });

  it("tells a host with a confirmed Email organisasi who runs a workspace with a trusted owner that competitions there go live at once, and asks for no Email organisasi", () => {
    renderCard({
      state: "not_trusted",
      runsTrustedWorkspace: true,
      organizationEmailConfirmed: true,
    });

    expect(screen.getByText(withGuideLink(TRUSTED_WORKSPACE_CONFIRMED_SENTENCE))).toBeTruthy();
    expect(screen.queryByText(withGuideLink(ORGANIZATION_EMAIL_CONFIRMED_SENTENCE))).toBeNull();
    expect(screen.queryByText(withGuideLink(TRUSTED_WORKSPACE_PARAGRAPH))).toBeNull();
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
  });

  it("after a confirm that does not trust the account, a host who runs a workspace with a trusted owner reads that competitions there go live at once", async () => {
    answerFor[CODE_URL] = sentCode;
    answerFor[CONFIRM_URL] = confirmAnswering(null);
    renderCard({ state: "not_trusted", runsTrustedWorkspace: true });

    await confirmTheOrganizationEmail();

    expect(
      await screen.findByText(withGuideLink(TRUSTED_WORKSPACE_CONFIRMED_SENTENCE)),
    ).toBeTruthy();
    expect(screen.queryByText(withGuideLink(ORGANIZATION_EMAIL_CONFIRMED_SENTENCE))).toBeNull();
    expect(screen.queryByText(withGuideLink(TRUSTED_WORKSPACE_PARAGRAPH))).toBeNull();
    expect(screen.queryByText(withGuideLink(TRUSTED_SENTENCE))).toBeNull();
    expect(screen.queryByLabelText(EMAIL_FIELD_LABEL)).toBeNull();
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain(TRUSTED_WORKSPACE_CONFIRMED_SENTENCE),
    );
    expect(new Headers(requestTo(CONFIRM_URL)?.headers).get("X-Expected-User-Id")).toBe("user-42");
  });
});
