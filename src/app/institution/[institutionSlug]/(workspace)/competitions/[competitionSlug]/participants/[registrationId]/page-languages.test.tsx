// @vitest-environment jsdom

import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { readRequestLanguage } from "@/server/language/request-language";
import RegistrationReviewPage from "./page";

const {
  mockGetRegistrationReview,
  mockGetResultForInstitution,
  mockGetSubmissionForInstitution,
  mockListDocumentRequestsForCompetition,
  mockGetParticipantRemovalPanelData,
} = vi.hoisted(() => ({
  mockGetRegistrationReview: vi.fn(),
  mockGetResultForInstitution: vi.fn(),
  mockGetSubmissionForInstitution: vi.fn(),
  mockListDocumentRequestsForCompetition: vi.fn(),
  mockGetParticipantRemovalPanelData: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  redirect: vi.fn(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/institution/komunitas-pena/competitions/lomba/participants/reg-1",
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: vi.fn(async () => ({ user: { id: "user-7" } })),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));
// The reader of these pages holds no entry.
vi.mock("@/server/participants/competition-entry-reads", () => ({
  holdsEntryInCompetition: vi.fn(async () => false),
}));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: vi.fn(async () => ({ institutionId: "inst-1" })),
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdentityByInstitutionAndSlug: vi.fn(async () => ({
    id: "comp-1",
    title: "Lomba Puisi",
    status: "published",
    registrationEndAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    eventStartAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
  })),
}));
vi.mock("@/server/participants/participant-service", () => ({
  hasRegistrationInCompetition: vi.fn(),
}));
vi.mock("@/server/participants/review-service", () => ({
  getRegistrationReview: mockGetRegistrationReview,
}));
vi.mock("@/server/participants/result-service", () => ({
  getResultForInstitution: mockGetResultForInstitution,
}));
vi.mock("@/server/participants/submission-file-service", () => ({
  getSubmissionForInstitution: mockGetSubmissionForInstitution,
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listDocumentRequestsForCompetition: mockListDocumentRequestsForCompetition,
}));
vi.mock("@/server/participants/participant-removal-service", () => ({
  getParticipantRemovalPanelData: mockGetParticipantRemovalPanelData,
}));

const requestOf = (id: string, displayStatus: string) => ({
  id,
  title: `Dokumen ${id}`,
  instructions: null,
  dueAt: new Date("2030-01-01T00:00:00.000Z"),
  status: displayStatus === "unfulfilled" ? "requested" : displayStatus,
  display: { status: displayStatus, isOverdue: displayStatus === "unfulfilled", isLate: false },
  reviewNote: null,
  revisionCount: 0,
  files: [],
});

const showPage = async () => {
  const page = await RegistrationReviewPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi",
      registrationId: "reg-1",
    }),
  });
  return render(
    <LanguageProvider language="en">
      <UIPrimitivesProvider>{page}</UIPrimitivesProvider>
    </LanguageProvider>,
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
  mockGetRegistrationReview.mockResolvedValue({
    registrationType: "individual",
    teamName: null,
    activeMemberCount: null,
    internalReviewStatus: "shortlisted",
    internalNotes: null,
  });
  mockGetResultForInstitution.mockResolvedValue(null);
  mockGetSubmissionForInstitution.mockResolvedValue(null);
  mockListDocumentRequestsForCompetition.mockResolvedValue([]);
  mockGetParticipantRemovalPanelData.mockResolvedValue({ kind: "hidden" });
});

describe("one participant on an English page", () => {
  it("names the heading, the back arrow and every card of a participant on their own", async () => {
    await showPage();

    expect(screen.getByRole("heading", { name: "Participant details" })).toBeTruthy();
    expect(screen.getByText("Participants cannot see internal notes.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back" })).toBeTruthy();
    for (const heading of [
      "Participant's submission",
      "Notes",
      "Document verification",
      "Competition result",
    ]) {
      expect(screen.getByRole("heading", { name: heading })).toBeTruthy();
    }
    expect(
      screen.getByText(
        "This participant has not uploaded a submission yet. The file will appear here once it is uploaded.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Note status: Shortlisted (required)" }));
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish" })).toBeTruthy();
  });

  it("shows a submitted file and a published result of a team", async () => {
    mockGetRegistrationReview.mockResolvedValue({
      registrationType: "team",
      teamName: "Alpha",
      activeMemberCount: 3,
      internalReviewStatus: "under_review",
      internalNotes: null,
    });
    mockGetSubmissionForInstitution.mockResolvedValue({
      fileName: "karya.pdf",
      description: "Puisi saya",
      fileSizeBytes: 2048,
      version: 2,
      submittedAt: "2026-12-01T03:00:00.000Z",
      canRenderInline: true,
    });
    mockGetResultForInstitution.mockResolvedValue({
      resultStatus: "published",
      resultLabel: "Juara 1",
      resultNotes: null,
      isWinner: true,
    });

    await showPage();

    expect(screen.getByText("Uploaded")).toBeTruthy();
    expect(screen.getByRole("button", { name: "View file karya.pdf" }).textContent).toBe("View");
    expect(screen.getByRole("button", { name: "Download file karya.pdf" })).toBeTruthy();
    expect(screen.getByText(/Version 2 · Uploaded/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Description from the participant" })).toBeTruthy();
    expect(screen.getByText("(3 active members)")).toBeTruthy();
    expect(screen.getByText("(3 members)")).toBeTruthy();
    expect(screen.getByText("Publishing updates every team member.")).toBeTruthy();
    expect(screen.getByText("Published")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unpublish" })).toBeTruthy();
    expect(screen.getByText("Shown as a winner on the public page.")).toBeTruthy();
  });

  it("names a document request in each status", async () => {
    mockListDocumentRequestsForCompetition.mockResolvedValue(
      ["requested", "unfulfilled", "submitted", "accepted", "rejected", "cancelled"].map((status) =>
        requestOf(status, status),
      ),
    );

    await showPage();

    const names = Array.from(
      document.querySelectorAll(".document-request-row .status-badge"),
      (badge) => badge.textContent,
    );
    expect(names).toEqual([
      "Requested",
      "Not provided",
      "Waiting for review",
      "Accepted",
      "Rejected",
      "Canceled",
    ]);
    const lapsed = screen.getByText("Dokumen unfulfilled").closest("li");
    expect(
      within(lapsed as HTMLElement).getByText(
        "The deadline passed with no upload. You can reject the request, extend the deadline or leave it.",
      ),
    ).toBeTruthy();
  });

  it("offers the removal of a participant in English", async () => {
    mockGetParticipantRemovalPanelData.mockResolvedValue({
      kind: "removable",
      participantName: "Rina",
      teamName: null,
      isTeamMember: false,
      isCaptain: false,
      otherMembers: [],
    });

    await showPage();

    expect(screen.getByRole("heading", { name: "Remove participant" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });
});
