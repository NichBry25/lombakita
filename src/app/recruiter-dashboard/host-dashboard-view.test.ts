// @vitest-environment node

import { describe, expect, it } from "vitest";
import type {
  HostDashboard,
  HostDashboardLomba,
} from "@/server/host-dashboard/host-dashboard-service";
import type { UserInstitutionMembership } from "@/server/institution-workspace/institution-service";
import { hostDeadlinesOf, hostTasksOf, lombaRowsOf } from "./host-dashboard-view";

const NOW = new Date("2026-12-16T03:00:00Z");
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
  nameProofDueAt: null,
  logoUrl: "https://signed.example/logo-1",
  bannerUrl: null,
  ...patch,
});

const lombaOf = (patch: Partial<HostDashboardLomba> = {}): HostDashboardLomba => ({
  id: "lomba-1",
  slug: "lomba-esai",
  title: "Lomba Esai",
  status: "published",
  institutionId: "inst-1",
  registrationEndAt: daysFromNow(1),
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
  ...patch,
});

const dashboardOf = (
  lomba: HostDashboardLomba[],
  institutions: UserInstitutionMembership[] = [institutionOf()],
  institutionIdsWithDocumentsInReview: string[] = [],
): HostDashboard => ({ institutions, institutionIdsWithDocumentsInReview, lomba });

const TRUSTED = { state: "trusted" } as const;
const NOT_TRUSTED = { state: "not_trusted" } as const;
const NOT_TRUSTED_WITH_EMAIL = { state: "not_trusted", organizationEmailConfirmed: true } as const;

const MANAGE = "/institution/seed-academy/competitions/lomba-esai";

describe("the tasks that wait on an organizer", () => {
  it("is empty when nothing waits", () => {
    expect(hostTasksOf(dashboardOf([lombaOf()]), TRUSTED, NOW)).toEqual([]);
  });

  it("names the waiting transfer proofs of a lomba and leads to its payments page", () => {
    const tasks = hostTasksOf(dashboardOf([lombaOf({ awaitingProofCount: 4 })]), TRUSTED, NOW);

    expect(tasks).toEqual([
      {
        key: "transfer_proofs:lomba-1",
        kind: "transfer_proofs",
        text: "4 bukti transfer menunggu keputusan",
        subject: "Lomba Esai",
        href: `${MANAGE}/payments`,
        dueAt: null,
      },
    ]);
  });

  it("names the answered documents of a lomba and leads to its participants page", () => {
    const tasks = hostTasksOf(dashboardOf([lombaOf({ submittedDocumentCount: 2 })]), TRUSTED, NOW);

    expect(tasks).toMatchObject([
      {
        kind: "documents",
        text: "2 dokumen peserta menunggu diperiksa",
        subject: "Lomba Esai",
        href: `${MANAGE}/participants`,
      },
    ]);
  });

  it.each([
    ["turned_down", "draft_turned_down", "Draf dikembalikan staf"],
    ["pending", "draft_in_check", "Draf sedang diperiksa staf"],
  ] as const)("names a draft whose staff check is %s", (staffCheck, kind, text) => {
    const draft = lombaOf({ status: "draft", staffCheck });

    expect(hostTasksOf(dashboardOf([draft]), NOT_TRUSTED_WITH_EMAIL, NOW)).toMatchObject([
      { kind, text, subject: "Lomba Esai", href: MANAGE },
    ]);
  });

  it("asks nothing of a tepercaya account about a draft staff turned down earlier", () => {
    const draft = lombaOf({ status: "draft", staffCheck: "turned_down" });

    expect(hostTasksOf(dashboardOf([draft]), TRUSTED, NOW)).toEqual([]);
  });

  describe("results that are due", () => {
    const pastAnnouncement = { resultAnnouncementAt: daysFromNow(-1), eventEndAt: daysFromNow(-9) };

    it("names a lomba past its announcement date with no published result", () => {
      const tasks = hostTasksOf(dashboardOf([lombaOf(pastAnnouncement)]), TRUSTED, NOW);

      expect(tasks).toEqual([
        {
          key: "results_due:lomba-1",
          kind: "results_due",
          text: "Hasil belum diterbitkan",
          subject: "Lomba Esai",
          href: `${MANAGE}/participants`,
          dueAt: daysFromNow(-1).toISOString(),
        },
      ]);
    });

    it("counts from the end of the event when the organizer named no date", () => {
      const notYet = lombaOf({ resultAnnouncementAt: null, eventEndAt: daysFromNow(-6) });
      const due = lombaOf({ resultAnnouncementAt: null, eventEndAt: daysFromNow(-8) });

      expect(hostTasksOf(dashboardOf([notYet]), TRUSTED, NOW)).toEqual([]);
      expect(hostTasksOf(dashboardOf([due]), TRUSTED, NOW)).toMatchObject([
        { kind: "results_due", dueAt: daysFromNow(-1).toISOString() },
      ]);
    });

    it.each([
      ["its result is published", { hasPublishedResult: true }],
      ["it is cancelled", { cancelledAt: daysFromNow(-3) }],
      ["nobody joined it", { participantCount: 0 }],
      ["it is still a draft", { status: "draft" as const }],
      ["the announcement date has not come", { resultAnnouncementAt: daysFromNow(1) }],
    ])("names nothing when %s", (_name, patch) => {
      const lomba = lombaOf({ ...pastAnnouncement, ...patch });

      expect(hostTasksOf(dashboardOf([lomba]), TRUSTED, NOW)).toEqual([]);
    });
  });

  it("names a name proof with its date and leads to the institution's verification page", () => {
    const institution = institutionOf({ nameProofDueAt: daysFromNow(12) });

    expect(hostTasksOf(dashboardOf([], [institution]), TRUSTED, NOW)).toEqual([
      {
        key: "name_proof:inst-1",
        kind: "name_proof",
        text: "Kirim bukti nama institusi",
        subject: "Seed Academy",
        href: "/institution/seed-academy/verification",
        dueAt: daysFromNow(12).toISOString(),
      },
    ]);
  });

  it("gives the name proof task to the owner only, because staff cannot send the documents", () => {
    const staffed = institutionOf({
      role: "institution_staff",
      isOwner: false,
      nameProofDueAt: daysFromNow(12),
    });

    expect(hostTasksOf(dashboardOf([], [staffed]), TRUSTED, NOW)).toEqual([]);
  });

  it("asks for no name proof while the owner's documents are with staff", () => {
    const institution = institutionOf({ nameProofDueAt: daysFromNow(12) });

    expect(hostTasksOf(dashboardOf([], [institution], ["inst-1"]), TRUSTED, NOW)).toEqual([]);
  });

  describe("Email organisasi", () => {
    it("is a task of an account that is not tepercaya and has confirmed none", () => {
      expect(hostTasksOf(dashboardOf([]), NOT_TRUSTED, NOW)).toEqual([
        {
          key: "organization_email",
          kind: "organization_email",
          text: "Konfirmasi email organisasi agar lomba Anda langsung tayang",
          subject: null,
          href: "#status-penyelenggara",
          dueAt: null,
        },
      ]);
    });

    it.each([
      ["a tepercaya account", TRUSTED],
      ["an account whose draft is in a staff check", { state: "pending" } as const],
      ["an account whose trust staff removed", { state: "trust_removed" } as const],
      [
        "an account that already confirmed one",
        { state: "not_trusted", organizationEmailConfirmed: true } as const,
      ],
    ])("is no task for %s", (_name, hostStatus) => {
      expect(hostTasksOf(dashboardOf([]), hostStatus, NOW)).toEqual([]);
    });
  });

  it("puts dated tasks first, the earliest date first, then the rest in a fixed order", () => {
    const institution = institutionOf({ nameProofDueAt: daysFromNow(12) });
    const overdue = lombaOf({
      id: "lomba-2",
      slug: "lomba-debat",
      title: "Lomba Debat",
      resultAnnouncementAt: daysFromNow(-3),
      eventEndAt: daysFromNow(-9),
      submittedDocumentCount: 1,
    });
    const busy = lombaOf({ awaitingProofCount: 4 });
    const draft = lombaOf({ id: "lomba-3", slug: "draf", title: "Draf", status: "draft" });
    const lomba = [
      busy,
      { ...draft, staffCheck: "pending" as const },
      overdue,
      { ...draft, id: "lomba-4", staffCheck: "turned_down" as const },
    ];

    const kinds = hostTasksOf(dashboardOf(lomba, [institution]), NOT_TRUSTED, NOW).map(
      (task) => task.kind,
    );

    expect(kinds).toEqual([
      "results_due",
      "name_proof",
      "draft_turned_down",
      "transfer_proofs",
      "documents",
      "draft_in_check",
      "organization_email",
    ]);
  });

  it("gives no task for a suspended institution or its lomba", () => {
    const suspended = institutionOf({ isSuspended: true, nameProofDueAt: daysFromNow(5) });
    const lomba = lombaOf({ awaitingProofCount: 4, submittedDocumentCount: 2 });

    expect(hostTasksOf(dashboardOf([lomba], [suspended]), TRUSTED, NOW)).toEqual([]);
  });
});

describe("the coming dates of an organizer's lomba", () => {
  it("keeps both lomba when two close at the same minute", () => {
    const second = lombaOf({ id: "lomba-2", slug: "lomba-puisi", title: "Lomba Puisi" });

    const closing = hostDeadlinesOf(dashboardOf([lombaOf(), second]), NOW)
      .filter((deadline) => deadline.label === "registration_closes")
      .map((deadline) => deadline.competitionTitle);

    expect(closing).toEqual(["Lomba Esai", "Lomba Puisi"]);
  });

  it("holds the close of registration and the start of the event, nearest first", () => {
    const deadlines = hostDeadlinesOf(dashboardOf([lombaOf()]), NOW);

    expect(deadlines).toEqual([
      {
        label: "registration_closes",
        date: daysFromNow(1),
        competitionTitle: "Lomba Esai",
        cabangTitle: null,
      },
      {
        label: "event_starts",
        date: daysFromNow(10),
        competitionTitle: "Lomba Esai",
        cabangTitle: null,
      },
    ]);
  });

  it.each([
    ["a draft", lombaOf({ status: "draft" }), institutionOf()],
    ["a cancelled lomba", lombaOf({ cancelledAt: daysFromNow(-1) }), institutionOf()],
    ["a lomba of a suspended institution", lombaOf(), institutionOf({ isSuspended: true })],
  ])("leaves out %s", (_name, lomba, institution) => {
    expect(hostDeadlinesOf(dashboardOf([lomba], [institution]), NOW)).toEqual([]);
  });
});

describe("the rows of Lomba Anda", () => {
  it("shows a published lomba with its institution, next date, participants and newest registration", () => {
    expect(lombaRowsOf(dashboardOf([lombaOf()]), NOW)).toEqual([
      {
        id: "lomba-1",
        title: "Lomba Esai",
        institutionName: "Seed Academy",
        logoUrl: "https://signed.example/logo-1",
        status: "published",
        statusLabel: "Terbit",
        statusTone: "open",
        nextDate: daysFromNow(1).toISOString(),
        participantCount: 12,
        activity: { label: "Pendaftaran masuk", at: daysFromNow(-2).toISOString() },
        isNew: false,
        manageHref: MANAGE,
      },
    ]);
  });

  it("moves on to the start of the event once registration has closed, then shows no date", () => {
    const closed = lombaOf({ registrationEndAt: daysFromNow(-1) });
    const started = lombaOf({ registrationEndAt: daysFromNow(-5), eventStartAt: daysFromNow(-1) });

    expect(lombaRowsOf(dashboardOf([closed]), NOW)[0]?.nextDate).toBe(
      daysFromNow(10).toISOString(),
    );
    expect(lombaRowsOf(dashboardOf([started]), NOW)[0]?.nextDate).toBeNull();
  });

  it.each([
    ["a draft", { status: "draft" as const }, "Draf", "awaiting"],
    ["a cancelled lomba", { cancelledAt: daysFromNow(-1) }, "Dibatalkan", "closed"],
    ["a lomba whose event has ended", { eventEndAt: daysFromNow(-1) }, "Selesai", "closed"],
  ])("words the status of %s", (_name, patch, statusLabel, statusTone) => {
    expect(lombaRowsOf(dashboardOf([lombaOf(patch)]), NOW)[0]).toMatchObject({
      statusLabel,
      statusTone,
    });
  });

  it("shows what still waits as the activity, marked new, ahead of a later registration", () => {
    const lomba = lombaOf({
      awaitingProofCount: 2,
      newestAwaitingProofAt: daysFromNow(-4),
      submittedDocumentCount: 1,
      newestSubmittedDocumentAt: daysFromNow(-3),
      newestRegistrationAt: daysFromNow(-1),
    });

    expect(lombaRowsOf(dashboardOf([lomba]), NOW)[0]).toMatchObject({
      activity: { label: "Dokumen peserta masuk", at: daysFromNow(-3).toISOString() },
      isNew: true,
    });
  });

  it("shows no activity for a lomba nobody has joined", () => {
    const lomba = lombaOf({ participantCount: 0, newestRegistrationAt: null });

    expect(lombaRowsOf(dashboardOf([lomba]), NOW)[0]).toMatchObject({
      activity: null,
      isNew: false,
    });
  });

  it("keeps the lomba of a suspended institution in the list", () => {
    const rows = lombaRowsOf(dashboardOf([lombaOf()], [institutionOf({ isSuspended: true })]), NOW);

    expect(rows).toHaveLength(1);
  });

  it("has no row for a lomba whose institution is not among the account's own", () => {
    const foreign = lombaOf({ institutionId: "inst-other" });

    expect(lombaRowsOf(dashboardOf([foreign]), NOW)).toEqual([]);
  });
});
