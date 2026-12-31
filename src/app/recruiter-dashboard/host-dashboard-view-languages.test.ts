// @vitest-environment node

import { describe, expect, it } from "vitest";
import type {
  HostDashboard,
  HostDashboardCabang,
  HostDashboardLomba,
} from "@/server/host-dashboard/host-dashboard-service";
import type { UserInstitutionMembership } from "@/server/institution-workspace/institution-service";
import { hostTasksOf, lombaRowsOf } from "./host-dashboard-view";

const NOW = new Date("2026-12-16T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysFromNow = (days: number): Date => new Date(NOW.getTime() + days * DAY_MS);

const institutionOf = (
  patch: Partial<UserInstitutionMembership> = {},
): UserInstitutionMembership => ({
  institutionId: "inst-1",
  slug: "seed-academy",
  displayName: "Seed Academy",
  about: null,
  description: null,
  role: "institution_owner",
  isOwner: true,
  staffCount: 3,
  isSuspended: false,
  hasFrozenCompetition: false,
  nameProofDueAt: null,
  logoUrl: null,
  bannerUrl: null,
  ...patch,
});

const lombaOf = (patch: Partial<HostDashboardLomba> = {}): HostDashboardLomba => ({
  id: "lomba-1",
  slug: "lomba-esai",
  title: "Lomba Esai",
  status: "published",
  institutionId: "inst-1",
  registrationEndAt: daysFromNow(3),
  eventStartAt: daysFromNow(10),
  eventEndAt: daysFromNow(11),
  resultAnnouncementAt: daysFromNow(20),
  cancelledAt: null,
  hasPublishedResult: false,
  participantCount: 12,
  newestRegistrationAt: daysFromNow(-2),
  awaitingProofCount: 0,
  newestAwaitingProofAt: null,
  submittedDocumentCount: 0,
  newestSubmittedDocumentAt: null,
  staffCheck: null,
  hostHoldsEntry: false,
  cabang: [],
  ...patch,
});

const cabangOf = (patch: Partial<HostDashboardCabang> = {}): HostDashboardCabang => ({
  id: "cabang-1",
  title: "Puisi",
  cancelledAt: null,
  resultAnnouncementAt: null,
  hasPublishedResult: false,
  participantCount: 4,
  awaitingProofCount: 0,
  submittedDocumentCount: 0,
  ...patch,
});

const dashboardOf = (
  lomba: HostDashboardLomba[],
  institutions: UserInstitutionMembership[] = [institutionOf()],
): HostDashboard => ({ institutions, institutionIdsWithDocumentsInReview: [], lomba });

const NOT_TRUSTED = { state: "not_trusted" } as const;

const englishTextsOf = (dashboard: HostDashboard) =>
  hostTasksOf(dashboard, NOT_TRUSTED, NOW, "en").map((task) => [task.kind, task.text]);

describe("the tasks of an organizer in English", () => {
  it("names each kind of task", () => {
    const dashboard = dashboardOf(
      [
        lombaOf({
          staffCheck: "turned_down",
          resultAnnouncementAt: daysFromNow(-1),
          awaitingProofCount: 4,
          submittedDocumentCount: 2,
        }),
      ],
      [institutionOf({ nameProofDueAt: daysFromNow(5) })],
    );

    expect(englishTextsOf(dashboard)).toEqual([
      ["results_due", "Result not published yet"],
      ["name_proof", "Send the name proof of the institution"],
      ["draft_turned_down", "Draft returned by staff"],
      ["transfer_proofs", "4 proofs of transfer waiting for a decision"],
      ["documents", "2 participant documents waiting to be checked"],
      [
        "organization_email",
        "Confirm your organization email so your competitions go live right away",
      ],
    ]);
  });

  it("has a singular for one proof and one document", () => {
    const dashboard = dashboardOf([lombaOf({ awaitingProofCount: 1, submittedDocumentCount: 1 })]);

    expect(englishTextsOf(dashboard).slice(0, 2)).toEqual([
      ["transfer_proofs", "1 proof of transfer waiting for a decision"],
      ["documents", "1 participant document waiting to be checked"],
    ]);
  });

  it("names the branch of a task", () => {
    const lomba = lombaOf({ cabang: [cabangOf({ awaitingProofCount: 2 })] });

    const [task] = hostTasksOf(dashboardOf([lomba]), NOT_TRUSTED, NOW, "en");

    expect(task?.subject).toBe("Lomba Esai · Branch Puisi");
  });
});

const englishRowOf = (
  patch: Partial<HostDashboardLomba>,
  institution: UserInstitutionMembership = institutionOf(),
) => lombaRowsOf(dashboardOf([lombaOf(patch)], [institution]), NOW, "en")[0];

describe("the competition rows of an organizer in English", () => {
  it.each([
    ["a draft", { status: "draft" }, "Draft"],
    ["a published competition", {}, "Published"],
    ["a canceled competition", { cancelledAt: daysFromNow(-1) }, "Canceled"],
    ["a finished competition", { eventEndAt: daysFromNow(-1) }, "Finished"],
  ] as const)("names the status of %s", (_name, patch, statusLabel) => {
    expect(englishRowOf(patch)?.statusLabel).toBe(statusLabel);
  });

  it("names the status of a competition of a suspended institution", () => {
    expect(englishRowOf({}, institutionOf({ isSuspended: true }))?.statusLabel).toBe("Suspended");
  });

  it.each([
    [
      "a proof of transfer",
      { awaitingProofCount: 1, newestAwaitingProofAt: daysFromNow(-1) },
      "Proof of transfer received",
    ],
    [
      "a participant document",
      { submittedDocumentCount: 1, newestSubmittedDocumentAt: daysFromNow(-1) },
      "Participant document received",
    ],
    ["a registration", {}, "Registration received"],
  ] as const)("names the activity of %s", (_name, patch, label) => {
    expect(englishRowOf(patch)?.activity?.label).toBe(label);
  });

  it("has no activity when nothing came in", () => {
    expect(englishRowOf({ newestRegistrationAt: null })?.activity).toBeNull();
  });
});
