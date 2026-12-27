// @vitest-environment node
//
// The audit log page and its API for a host who holds an entry in one competition of the
// institution. A row that names that competition keeps its event, actor and time and shows nothing
// else. Both read real rows in a rollback-wrapped transaction: the rows the product's writers leave
// for a rival, and planted rows that carry a summary, a note and a removed name.

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { competitionParticipantRemovals, institutionAuditLogs } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";
import { readRequestLanguage } from "@/server/language/request-language";
import {
  ALLOWED_HOSTS,
  REFUSED_HOSTS,
  buildHostWithOwnEntry,
  SUBMITTED_REQUEST_TITLE,
  openEntrantDatabase,
  seedEntrantWorld,
  seedRivalWork,
  type EntrantWorld,
} from "@/server/testing/entrant-host-seed";
import { GET as auditLogRoute } from "@/app/api/v1/institutions/[institutionSlug]/audit-log/route";
import AuditLogPage from "./page";

const staged = vi.hoisted(() => ({ transaction: null as unknown, actorUserId: "" }));

vi.mock("@/server/db/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/db/client")>();
  return { ...actual, getDb: () => staged.transaction ?? actual.getDb() };
});
vi.mock("@/server/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/session")>()),
  requireAuthenticatedSession: async () => ({
    user: { id: staged.actorUserId, role: "recruiter" },
  }),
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

const HIDDEN_SUMMARY = "Disembunyikan karena Anda terdaftar di lomba ini.";
const PLANTED_LABEL = "LABEL-RAHASIA";
const PLANTED_NOTE = "CATATAN-RAHASIA";
const PLANTED_NAME = "NAMA-RAHASIA";
const OTHER_LOMBA_LABEL = "LABEL-LOMBA-LAIN";

const database = openEntrantDatabase();
afterAll(database.close);
beforeEach(() => {
  vi.mocked(readRequestLanguage).mockResolvedValue("id");
});

const plantRows = async (tx: Database, world: EntrantWorld): Promise<void> => {
  const institutionId = world.institutionId;
  const actorUserId = world.ownerId;
  const competitionId = world.competition.id;
  const removalGroupId = `group-${competitionId}`;
  await tx.insert(competitionParticipantRemovals).values({
    removalGroupId,
    competitionId,
    removedUserName: PLANTED_NAME,
    previousStatus: "confirmed",
    reason: "uji",
    scope: "participant",
  });
  await tx.insert(institutionAuditLogs).values([
    {
      institutionId,
      actorUserId,
      action: "participant.removed",
      metadata: { competitionId, removalGroupId, removedName: PLANTED_NAME },
    },
    {
      institutionId,
      actorUserId,
      action: "result_published",
      metadata: { competitionId, resultLabel: PLANTED_LABEL, note: PLANTED_NOTE },
    },
    {
      institutionId,
      actorUserId,
      action: "result_published",
      metadata: { competitionId: world.otherCompetition.id, resultLabel: OTHER_LOMBA_LABEL },
    },
  ]);
};

type BuildHost = (typeof REFUSED_HOSTS)[number]["build"];

type Scene = { world: EntrantWorld };

const inScene = (build: BuildHost, body: (scene: Scene) => Promise<void>): Promise<void> =>
  database.inRollback(async (tx) => {
    staged.transaction = tx;
    const world = await seedEntrantWorld(tx);
    const host = await build(tx, world);
    await seedRivalWork(tx, world);
    await plantRows(tx, world);
    staged.actorUserId = host.userId;
    await body({ world });
  });

const renderPage = async ({ world }: Scene): Promise<string> => {
  const page = await AuditLogPage({
    params: Promise.resolve({ institutionSlug: world.institutionSlug }),
    searchParams: Promise.resolve({ baris: "50" }),
  });
  return renderToStaticMarkup(page);
};

type ApiEvent = { eventType: string; createdAt: string; metadata: unknown };

const readApi = async ({ world }: Scene) => {
  const response = await auditLogRoute(new Request("http://localhost/audit-log?limit=100"), {
    params: Promise.resolve({ institutionSlug: world.institutionSlug }),
  });
  const text = await response.text();
  const { events } = JSON.parse(text) as { events: ApiEvent[] };
  return { status: response.status, events, text };
};

// The page shows a row's stored data only after the row is opened, so the planted note is absent
// from its markup either way. The count of rows that can be opened stands for the data there.
const SHOWN_ON_PAGE = [PLANTED_LABEL, PLANTED_NAME, SUBMITTED_REQUEST_TITLE];
const SHOWN_IN_API = [...SHOWN_ON_PAGE, PLANTED_NOTE];

const openableRowCount = (html: string): number => html.split("Lihat data").length - 1;

describe.skipIf(skipWithoutDatabase)("the audit log of a host with an entry", () => {
  describe.each(REFUSED_HOSTS)("for a host who $host", ({ build }) => {
    it("shows the page rows of that lomba without summary, note or name", async () => {
      await inScene(build, async (scene) => {
        const html = await renderPage(scene);

        for (const secret of SHOWN_ON_PAGE) expect(html).not.toContain(secret);
        // Only the row of the other lomba can be opened.
        expect(openableRowCount(html)).toBe(1);
        expect(html).toContain(HIDDEN_SUMMARY);
        expect(html).toContain("Peserta dihapus");
        expect(html).toContain(OTHER_LOMBA_LABEL);
      });
    });

    it("answers the API rows of that lomba without their data", async () => {
      await inScene(build, async (scene) => {
        const { status, events, text } = await readApi(scene);

        expect(status).toBe(200);
        for (const secret of SHOWN_IN_API) expect(text).not.toContain(secret);
        expect(text).not.toContain(scene.world.competition.id);
        const removal = events.find((event) => event.eventType === "participant.removed");
        expect(removal).toMatchObject({ metadata: null });
        expect(removal?.createdAt).toBeTruthy();
        expect(text).toContain(OTHER_LOMBA_LABEL);
      });
    });
  });

  it.each([
    ["id", HIDDEN_SUMMARY, "Lihat data"],
    ["en", "Hidden because you are registered for this competition.", "View data"],
  ] as const)("words the hidden row in %s", async (language, summary, openRow) => {
    await inScene(buildHostWithOwnEntry, async (scene) => {
      vi.mocked(readRequestLanguage).mockResolvedValue(language);

      const html = await renderPage(scene);

      expect(html).toContain(summary);
      // Only the row of the other lomba can be opened.
      expect(html.split(openRow)).toHaveLength(2);
    });
  });

  describe.each(ALLOWED_HOSTS)("for a host who $host", ({ build }) => {
    it("shows every row on the page and in the API", async () => {
      await inScene(build, async (scene) => {
        const html = await renderPage(scene);

        const { text } = await readApi(scene);

        for (const secret of SHOWN_ON_PAGE) expect(html).toContain(secret);
        for (const secret of SHOWN_IN_API) expect(text).toContain(secret);
        expect(openableRowCount(html)).toBeGreaterThan(1);
        expect(html).not.toContain(HIDDEN_SUMMARY);
      });
    });
  });
});
