// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const DB = { name: "the-database" };

const {
  mockRequireRolePage,
  mockRequireAdminInstitutionBySlug,
  mockGetCompetitionIdentity,
  mockGetRegistrationReview,
  mockGetParticipantRemovalPanelData,
  mockOrganiserDocumentRequestPanel,
  mockGetResultForInstitution,
  mockResultForm,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockRequireAdminInstitutionBySlug: vi.fn(),
  mockGetCompetitionIdentity: vi.fn(),
  mockGetRegistrationReview: vi.fn(),
  mockGetParticipantRemovalPanelData: vi.fn(),
  mockOrganiserDocumentRequestPanel: vi.fn(),
  mockGetResultForInstitution: vi.fn(),
  mockResultForm: vi.fn(),
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/db/client", () => ({ getDb: () => DB }));
// The reader of these pages holds no entry.
vi.mock("@/server/participants/competition-entry-reads", () => ({
  holdsEntryInCompetition: vi.fn(async () => false),
}));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: mockRequireAdminInstitutionBySlug,
}));
vi.mock("@/server/competitions/competition-service", () => ({
  getCompetitionIdentityByInstitutionAndSlug: mockGetCompetitionIdentity,
}));
vi.mock("@/server/participants/review-service", () => ({
  getRegistrationReview: mockGetRegistrationReview,
}));
vi.mock("@/server/participants/result-service", () => ({
  getResultForInstitution: mockGetResultForInstitution,
}));
vi.mock("@/server/participants/submission-file-service", () => ({
  getSubmissionForInstitution: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  listDocumentRequestsForCompetition: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/server/participants/participant-removal-service", () => ({
  getParticipantRemovalPanelData: mockGetParticipantRemovalPanelData,
}));
vi.mock("@/components/participants/participant-removal-panel", () => ({
  ParticipantRemovalPanel: () => null,
}));
vi.mock("@/components/submissions/organiser-submission-panel", () => ({
  OrganiserSubmissionPanel: () => null,
}));
vi.mock("@/components/registration-documents/organiser-document-request-panel", () => ({
  OrganiserDocumentRequestPanel: (props: Record<string, unknown>) => {
    mockOrganiserDocumentRequestPanel(props);
    return null;
  },
}));
vi.mock("./review-form", () => ({ ReviewForm: () => null }));
vi.mock("./result-form", () => ({
  ResultForm: (props: Record<string, unknown>) => {
    mockResultForm(props);
    return null;
  },
}));
vi.mock("@/components/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui")>()),
  PageHeader: () => null,
}));

import RegistrationReviewPage from "./page";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const askingPausedPropAfterRender = async (competition: {
  status: string;
  registrationEndAt: Date;
}): Promise<unknown> => {
  mockGetCompetitionIdentity.mockResolvedValue({
    id: "comp-1",
    title: "Lomba Puisi 2027",
    eventStartAt: new Date(Date.now() + 2 * DAY_MS),
    ...competition,
  });
  mockOrganiserDocumentRequestPanel.mockClear();

  const element = await RegistrationReviewPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi",
      registrationId: "reg-1",
    }),
  });
  renderToStaticMarkup(element);

  const props = mockOrganiserDocumentRequestPanel.mock.calls[0]?.[0] as Record<string, unknown>;
  return props.askingPausedUntilStart;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-7" } });
  mockRequireAdminInstitutionBySlug.mockResolvedValue({ institutionId: "inst-1" });
  mockGetRegistrationReview.mockResolvedValue({
    registrationType: "individual",
    teamName: null,
    activeMemberCount: 1,
    internalReviewStatus: "pending",
    internalNotes: null,
  });
  mockGetParticipantRemovalPanelData.mockResolvedValue({ kind: "hidden" });
  mockGetResultForInstitution.mockResolvedValue(null);
});

const renderPageAndReadResultFormProps = async (): Promise<Record<string, unknown>> => {
  mockGetCompetitionIdentity.mockResolvedValue({
    id: "comp-1",
    title: "Lomba Puisi 2027",
    status: "published",
    registrationEndAt: new Date(Date.now() + DAY_MS),
    eventStartAt: new Date(Date.now() + 2 * DAY_MS),
  });
  mockResultForm.mockClear();

  const element = await RegistrationReviewPage({
    params: Promise.resolve({
      institutionSlug: "komunitas-pena",
      competitionSlug: "lomba-puisi",
      registrationId: "reg-1",
    }),
  });
  renderToStaticMarkup(element);

  return mockResultForm.mock.calls[0]?.[0] as Record<string, unknown>;
};

describe("the organizer registration page result form", () => {
  it("gives the result form the stored winner mark", async () => {
    mockGetResultForInstitution.mockResolvedValue({
      resultStatus: "draft",
      resultLabel: "Juara 1",
      resultNotes: null,
      isWinner: true,
    });

    const props = await renderPageAndReadResultFormProps();

    expect(props.initialIsWinner).toBe(true);
  });

  it("gives the result form false when there is no result", async () => {
    mockGetResultForInstitution.mockResolvedValue(null);

    const props = await renderPageAndReadResultFormProps();

    expect(props.initialIsWinner).toBe(false);
  });
});

describe("the organizer registration page document request panel", () => {
  it("tells the panel that asking is paused for a published competition in the window", async () => {
    const paused = await askingPausedPropAfterRender({
      status: "published",
      registrationEndAt: new Date(Date.now() - HOUR_MS),
    });
    const open = await askingPausedPropAfterRender({
      status: "published",
      registrationEndAt: new Date(Date.now() + DAY_MS),
    });

    expect({ paused, open }).toEqual({ paused: true, open: false });
  });

  it("does not tell the panel that asking is paused for an archived competition in the window", async () => {
    const archivedInTheWindow = await askingPausedPropAfterRender({
      status: "archived",
      registrationEndAt: new Date(Date.now() - HOUR_MS),
    });

    expect(archivedInTheWindow).toBe(false);
  });
});
