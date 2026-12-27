// @vitest-environment node
//
// The dashboard of a host who holds an entry in one of their lomba: the grouped read marks that
// lomba, and the tasks and the lomba table built from it ask them to judge nobody there. It reads
// real rows in a rollback-wrapped transaction.

import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { competitions } from "@/server/db/schema";
import type { Database } from "@/server/db/client";
import { skipWithoutDatabase } from "@/server/testing/database-url";
import {
  ALLOWED_HOSTS,
  REFUSED_HOSTS,
  openEntrantDatabase,
  seedEntrantWorld,
  seedRivalWork,
  type EntrantWorld,
} from "@/server/testing/entrant-host-seed";
import { readHostDashboard } from "@/server/host-dashboard/host-dashboard-service";
import { hostTasksOf, lombaRowsOf } from "@/app/recruiter-dashboard/host-dashboard-view";

vi.mock("@/server/async/enqueue", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/async/enqueue")>();
  const enqueueNames = Object.keys(actual).filter((name) => name.startsWith("enqueue"));
  const spies = Object.fromEntries(enqueueNames.map((name) => [name, vi.fn(async () => ({}))]));
  return { ...actual, ...spies };
});

const database = openEntrantDatabase();
afterAll(database.close);

const announceResultsYesterday = async (tx: Database, world: EntrantWorld): Promise<void> => {
  const yesterday = new Date(Date.now() - 86_400_000);
  await tx
    .update(competitions)
    .set({ resultAnnouncementAt: yesterday })
    .where(eq(competitions.id, world.competition.id));
};

type BuildHost = (typeof REFUSED_HOSTS)[number]["build"];

const dashboardTasksFor = async (tx: Database, build: BuildHost) => {
  const world = await seedEntrantWorld(tx);
  const host = await build(tx, world);
  await seedRivalWork(tx, world);
  await announceResultsYesterday(tx, world);
  const dashboard = await readHostDashboard(host.userId, tx);
  const now = new Date();
  const tasks = hostTasksOf(dashboard, { state: "trusted" }, now, "id").filter(
    (task) => task.subject === world.competition.title,
  );
  const row = lombaRowsOf(dashboard, now, "id").find((lomba) => lomba.id === world.competition.id);
  return { tasks: tasks.map((task) => task.kind), activity: row?.activity?.label };
};

describe.skipIf(skipWithoutDatabase)("the dashboard of a host with an entry", () => {
  it.each(REFUSED_HOSTS)("asks a host who $host to judge nobody", async ({ build }) => {
    await database.inRollback(async (tx) => {
      const { tasks, activity } = await dashboardTasksFor(tx, build);

      expect(tasks).toEqual(["other_staff_needed"]);
      expect(activity).toBe("Pendaftaran masuk");
    });
  });

  it.each(ALLOWED_HOSTS)("asks a host who $host to judge as before", async ({ build }) => {
    await database.inRollback(async (tx) => {
      const { tasks, activity } = await dashboardTasksFor(tx, build);

      expect(tasks).toEqual(["results_due", "documents"]);
      expect(activity).toBe("Dokumen peserta masuk");
    });
  });
});
