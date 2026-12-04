/**
 * Vitest global setup: a test run holds the shared local database for its whole length, so a run in
 * another checkout waits instead of racing it. It returns the teardown that releases the lock.
 *
 * Watch mode takes no lock, because a watcher left open would block every other checkout for as
 * long as it stays open. Vitest reports the mode as `config.watch` of the instance it hands to a
 * global setup.
 */

import type { GlobalSetupContext } from "vitest/node";

import { readMachineSettings } from "./lk-settings";
import { acquireSharedDatabaseLock, releaseOnTerminationSignals } from "./shared-db-lock";

export async function setup(project: GlobalSetupContext): Promise<(() => void) | undefined> {
  if (project.vitest.config.watch) return undefined;

  const { lockFolder } = readMachineSettings(project.config.root, process.env);
  const release = await acquireSharedDatabaseLock({ lockFolder, command: "vitest" });
  const stopReleasingOnSignals = releaseOnTerminationSignals(release);

  return () => {
    stopReleasingOnSignals();
    release();
  };
}
