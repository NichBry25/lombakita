// @vitest-environment node
//
// The participant list and the participant detail page for a host who holds an entry in the
// competition: neither page calls a service that would refuse them or show the work of a rival.
// Both pages render against real rows in a rollback-wrapped transaction, and each watched service
// runs its real code behind a spy. Client components that need a browser context are stand-ins.

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";
import {
  ALLOWED_HOSTS,
  REFUSED_HOSTS,
  RIVAL_INTERNAL_NOTE,
  RIVAL_NAME,
  buildHostWithOwnEntry,
  openEntrantDatabase,
  seedEntrantWorld,
  seedRivalWork,
  type EntrantWorld,
  type RivalWork,
} from "@/server/testing/entrant-host-seed";
import { HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";
import { getRegistrationReview } from "@/server/participants/review-service";
import { getResultForInstitution } from "@/server/participants/result-service";
import { getSubmissionForInstitution } from "@/server/participants/submission-file-service";
import { getParticipantRemovalPanelData } from "@/server/participants/participant-removal-service";
import {
  listDocumentRequestTargets,
  listDocumentRequestsForCompetition,
  listUnmetDocumentRegistrations,
} from "@/server/registration-documents/registration-document-service";
import DetailPage from "./[registrationId]/page";
import ListPage from "./page";

const staged = vi.hoisted(() => ({ transaction: null as unknown, actorUserId: "" }));

vi.mock("@/server/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/db/client")>()),
  getDb: () => staged.transaction,
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: async () => ({ user: { id: staged.actorUserId, role: "recruiter" } }),
}));
vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const enqueueNames = Object.keys(actual).filter((name) => name.startsWith("enqueue"));
  const spies = Object.fromEntries(enqueueNames.map((name) => [name, vi.fn(async () => ({}))]));
  return { ...actual, ...spies };
});
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));

vi.mock("@/server/participants/review-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/participants/review-service")>();
  return { ...actual, getRegistrationReview: vi.fn(actual.getRegistrationReview) };
});
vi.mock("@/server/participants/result-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/participants/result-service")>();
  return { ...actual, getResultForInstitution: vi.fn(actual.getResultForInstitution) };
});
vi.mock("@/server/participants/submission-file-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/participants/submission-file-service")>();
  return { ...actual, getSubmissionForInstitution: vi.fn(actual.getSubmissionForInstitution) };
});
vi.mock("@/server/participants/participant-removal-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/participants/participant-removal-service")>();
  return {
    ...actual,
    getParticipantRemovalPanelData: vi.fn(actual.getParticipantRemovalPanelData),
  };
});
vi.mock("@/server/registration-documents/registration-document-service", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/server/registration-documents/registration-document-service")
    >();
  return {
    ...actual,
    listDocumentRequestsForCompetition: vi.fn(actual.listDocumentRequestsForCompetition),
    listDocumentRequestTargets: vi.fn(actual.listDocumentRequestTargets),
    listUnmetDocumentRegistrations: vi.fn(actual.listUnmetDocumentRegistrations),
  };
});

vi.mock("./export-download-link", () => ({
  ExportDownloadLink: ({ href, label }: { href: string; label: string }) => (
    <a href={href}>{label}</a>
  ),
}));
vi.mock("./batch-document-request-form", () => ({
  BatchDocumentRequestForm: () => <div data-stub="batch-form" />,
}));
vi.mock("@/components/institution/cabang-participation-panel", () => ({
  CabangParticipationPanel: () => null,
}));
vi.mock("@/components/institution/cabang-results-publish-button", () => ({
  CabangResultsPublishButton: () => <div data-stub="publish-all" />,
}));
vi.mock("@/components/participants/participant-removal-panel", () => ({
  ParticipantRemovalPanel: () => null,
}));
vi.mock("@/components/submissions/organiser-submission-panel", () => ({
  OrganiserSubmissionPanel: () => null,
}));
vi.mock("@/components/registration-documents/organiser-document-request-panel", () => ({
  OrganiserDocumentRequestPanel: () => null,
}));
vi.mock("./[registrationId]/review-form", () => ({ ReviewForm: () => null }));
vi.mock("./[registrationId]/result-form", () => ({ ResultForm: () => null }));

const DETAIL_SERVICES = [
  getRegistrationReview,
  getResultForInstitution,
  listDocumentRequestsForCompetition,
  getSubmissionForInstitution,
  getParticipantRemovalPanelData,
];
const LIST_DOCUMENT_SERVICES = [
  listDocumentRequestsForCompetition,
  listDocumentRequestTargets,
  listUnmetDocumentRegistrations,
];

const database = openEntrantDatabase();
afterAll(database.close);
beforeEach(() => vi.clearAllMocks());

type Scene = { tx: Database; world: EntrantWorld; rival: RivalWork; hostUserId: string };

type BuildHost = (typeof REFUSED_HOSTS)[number]["build"];

// A page starts several reads at once, and one refused read rejects the render while the others
// still run. All of them end before the scene's transaction is rolled back.
const settlePageReads = () =>
  Promise.allSettled(
    [...DETAIL_SERVICES, ...LIST_DOCUMENT_SERVICES].flatMap((service) =>
      (service as Mock).mock.results.map((result) => result.value),
    ),
  );

const inScene = (build: BuildHost, body: (scene: Scene) => Promise<void>): Promise<void> =>
  database.inRollback(async (tx) => {
    staged.transaction = tx;
    const world = await seedEntrantWorld(tx);
    const host = await build(tx, world);
    const rival = await seedRivalWork(tx, world);
    staged.actorUserId = host.userId;
    try {
      await body({ tx, world, rival, hostUserId: host.userId });
    } finally {
      await settlePageReads();
    }
  });

const renderDetail = async ({ world, rival }: Scene, registrationId = rival.registrationId) => {
  const page = await DetailPage({
    params: Promise.resolve({
      institutionSlug: world.institutionSlug,
      competitionSlug: world.competition.slug,
      registrationId,
    }),
  });
  return renderToStaticMarkup(page);
};

const renderList = async ({ world }: Scene, searchParams: Record<string, string> = {}) => {
  const page = await ListPage({
    params: Promise.resolve({
      institutionSlug: world.institutionSlug,
      competitionSlug: world.competition.slug,
    }),
    searchParams: Promise.resolve(searchParams),
  });
  return renderToStaticMarkup(page);
};

describe.skipIf(skipWithoutDatabase)("the participant pages of a host with an entry", () => {
  describe.each(REFUSED_HOSTS)("for a host who $host", ({ build }) => {
    it("opens a rival's detail page with the notice and calls none of its five reads", async () => {
      await inScene(build, async (scene) => {
        // A page that calls a refused read rejects, so the calls are counted whatever the render did.
        const html = await renderDetail(scene).catch(() => "");

        for (const service of DETAIL_SERVICES) expect(service).not.toHaveBeenCalled();
        expect(html).toContain(HOST_IS_ENTRANT_MESSAGE);
        expect(html).not.toContain(RIVAL_NAME);
        expect(html).not.toContain(RIVAL_INTERNAL_NOTE);
      });
    });

    it("answers not found for a registration that does not exist", async () => {
      await inScene(build, async (scene) => {
        await expect(renderDetail(scene, "no-such-registration")).rejects.toThrow("NEXT_NOT_FOUND");
      });
    });

    it("shows the list with the notice, without the document reads, the batch form, the exports or publish-all", async () => {
      await inScene(build, async (scene) => {
        const html = await renderList(scene).catch(() => "");

        for (const service of LIST_DOCUMENT_SERVICES) expect(service).not.toHaveBeenCalled();
        expect(html).toContain(HOST_IS_ENTRANT_MESSAGE);
        expect(html).toContain(RIVAL_NAME);
        expect(html).toContain("Ada karya");
        expect(html).not.toContain("/export/");
        expect(html).not.toContain('data-stub="batch-form"');
        expect(html).not.toContain('data-stub="publish-all"');
        expect(html).not.toContain("Dokumen belum terpenuhi");
        for (const header of ["Karya", "Catatan", "Dokumen"]) {
          expect(html).not.toContain(`>${header}<`);
        }
      });
    });
  });

  it("opens the notice for the host's own registration too", async () => {
    await inScene(buildHostWithOwnEntry, async (scene) => {
      const own = await renderList(scene);
      const ownPath = new RegExp(`participants/([0-9a-f-]+)"`, "g");
      const registrationIds = [...own.matchAll(ownPath)].map((match) => match[1]!);
      const ownRegistrationId = registrationIds.find((id) => id !== scene.rival.registrationId);
      vi.clearAllMocks();

      const html = await renderDetail(scene, ownRegistrationId).catch(() => "");

      for (const service of DETAIL_SERVICES) expect(service).not.toHaveBeenCalled();
      expect(html).toContain(HOST_IS_ENTRANT_MESSAGE);
    });
  });

  describe.each(ALLOWED_HOSTS)("for a host who $host", ({ build }) => {
    it("calls the reads of both pages and shows no notice", async () => {
      await inScene(build, async (scene) => {
        const detail = await renderDetail(scene);
        for (const service of DETAIL_SERVICES) expect(service).toHaveBeenCalled();
        vi.clearAllMocks();

        const list = await renderList(scene);

        for (const service of LIST_DOCUMENT_SERVICES) expect(service).toHaveBeenCalled();
        expect(detail).not.toContain(HOST_IS_ENTRANT_MESSAGE);
        expect(list).not.toContain(HOST_IS_ENTRANT_MESSAGE);
        expect(list).toContain("/export/");
        expect(list).toContain('data-stub="batch-form"');
        expect(list).toContain('data-stub="publish-all"');
        expect(list).toContain(">Catatan<");
      });
    });
  });
});
