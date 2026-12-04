// @vitest-environment node

/**
 * The shared-database lock, run against a temporary lock folder in every test and never against
 * the real one in the home folder. The holders in the waiting tests are real processes started
 * through the run command, so the lock they hold is the one a person's command would hold.
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GlobalSetupContext } from "vitest/node";

import { acquireSharedDatabaseLock } from "./shared-db-lock";
import { setup as vitestGlobalSetup } from "./vitest-shared-db-lock";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TOKEN_VARIABLE = "LK_SHARED_DB_LOCK_TOKEN";
const WRAPPER_PREFIX = "node --import tsx scripts/lk/shared-db-lock.ts run -- ";
const RUN_ARGS = ["--import", "tsx", "scripts/lk/shared-db-lock.ts", "run", "--"];
const WAITING_PREFIX = "LK WAITING: shared database held by";
/** A package script whose command names one of these paths reaches the shared database. */
const PATHS_THAT_NEED_THE_LOCK = [
  "scripts/testing/probes",
  "scripts/reset",
  "scripts/seed-test-matrix.ts",
  "scripts/seed-manual-payment-lane.ts",
  "scripts/seed-operator-accounts.ts",
  "scripts/testing/run-probe-list.mjs",
];
/**
 * verify:concurrency is exempt from the classification: its command is a shell loop over files, so
 * its own text cannot start with the wrapper.
 */
const EXEMPT_FROM_THE_LOCK_CLASSIFICATION = ["verify:concurrency"];
const UNWRAPPED_SCRIPTS = ["dev", "build", "start", "test"];

interface StartedProcess {
  process: ChildProcess;
  stdout: () => string;
  stderr: () => string;
  ended: Promise<number | null>;
}

let lockFolder: string;
let lockDir: string;
let ownerPath: string;
const startedProcesses: ChildProcess[] = [];
const releases: Array<() => void> = [];

beforeEach(() => {
  lockFolder = mkdtempSync(join(tmpdir(), "lk-lock-test-"));
  lockDir = join(lockFolder, "shared-database");
  ownerPath = join(lockDir, "owner.json");
});

afterEach(() => {
  for (const started of startedProcesses.splice(0)) {
    if (started.exitCode === null && started.signalCode === null) started.kill("SIGTERM");
  }
  for (const release of releases.splice(0)) release();
  rmSync(lockFolder, { recursive: true, force: true });
});

const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const waitUntil = async (condition: () => boolean, timeoutMs: number, label: string) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(20);
  }
};

/** A child never inherits the token of the vitest run this test itself runs under. */
const childEnvironment = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env, LK_LOCK_FOLDER: lockFolder };
  Reflect.deleteProperty(env, TOKEN_VARIABLE);
  return env;
};

const startProcess = (command: string, args: string[]): StartedProcess => {
  const child = spawn(command, args, { cwd: REPOSITORY_ROOT, env: childEnvironment() });
  startedProcesses.push(child);
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const ended = new Promise<number | null>((resolve) => {
    child.once("close", (code) => resolve(code));
  });
  return { process: child, stdout: () => stdout, stderr: () => stderr, ended };
};

const startRunCommand = (...command: string[]): StartedProcess =>
  startProcess(process.execPath, [...RUN_ARGS, ...command]);

const readOwner = (): Record<string, unknown> =>
  JSON.parse(readFileSync(ownerPath, "utf8")) as Record<string, unknown>;

const acquireHere = async (options: {
  command: string;
  pollMs?: number;
  log?: (line: string) => void;
}) => {
  const release = await acquireSharedDatabaseLock({ lockFolder, ...options });
  releases.push(release);
  return release;
};

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("acquireSharedDatabaseLock", () => {
  it("takes a free lock and writes its owner", async () => {
    const release = await acquireHere({ command: "test-one" });

    const owner = readOwner();
    expect(owner.pid).toBe(process.pid);
    expect(owner.command).toBe("test-one");
    expect(owner.workspace).toBe(process.cwd());
    expect(Number.isNaN(Date.parse(String(owner.startedAt)))).toBe(false);
    expect(typeof owner.token).toBe("string");
    expect(String(owner.token).length).toBeGreaterThan(0);

    release();
    expect(existsSync(lockDir)).toBe(false);
  });

  it("waits while a live process holds the lock and proceeds after it releases", async () => {
    const holder = startRunCommand(
      process.execPath,
      "-e",
      "setTimeout(() => console.log(Date.now()), 1500)",
    );
    await waitUntil(() => existsSync(ownerPath), 15_000, "the holder to take the lock");
    const lines: string[] = [];

    await acquireHere({ command: "test-two", pollMs: 100, log: (line) => lines.push(line) });
    const resolvedAt = Date.now();
    await holder.ended;

    const holderEndedAt = Number(holder.stdout().trim());
    expect(resolvedAt).toBeGreaterThan(holderEndedAt);
    const waitingLine = lines.find((line) => line.startsWith(WAITING_PREFIX));
    expect(waitingLine).toContain(`pid ${holder.process.pid}`);
    expect(waitingLine?.endsWith(`; lock folder ${lockDir}`)).toBe(true);
  }, 30_000);

  it("clears a lock whose holder is dead", async () => {
    const finished = spawnSync(process.execPath, ["-e", ""]);
    const deadPid = finished.pid;
    mkdirSync(lockDir);
    writeFileSync(
      ownerPath,
      JSON.stringify({
        pid: deadPid,
        command: "dead-holder",
        workspace: "/nowhere",
        startedAt: new Date().toISOString(),
        token: "dead-token",
      }),
    );
    const lines: string[] = [];

    await acquireHere({ command: "test-three", pollMs: 100, log: (line) => lines.push(line) });

    expect(
      lines.some((line) => line === `LK STALE LOCK CLEARED: pid ${deadPid} is not running`),
    ).toBe(true);
    expect(readOwner().pid).toBe(process.pid);
  });

  it("an unreadable owner file is held, never cleared", async () => {
    mkdirSync(lockDir);
    writeFileSync(ownerPath, "not json");
    const lines: string[] = [];

    const pending = acquireHere({
      command: "test-four",
      pollMs: 100,
      log: (line) => lines.push(line),
    });
    const outcome = await Promise.race([
      pending.then(() => "resolved"),
      sleep(600).then(() => "waiting"),
    ]);

    expect(outcome).toBe("waiting");
    expect(lines).toContain(
      `LK WAITING: shared database held by unknown (pid unknown) in unknown since unknown; lock folder ${lockDir}`,
    );
    expect(readFileSync(ownerPath, "utf8")).toBe("not json");

    rmSync(lockDir, { recursive: true, force: true });
    await pending;
  });

  it("a child of the holder passes through and releases nothing", async () => {
    const releaseFirst = await acquireHere({ command: "test-five" });
    const ownerBefore = readFileSync(ownerPath, "utf8");
    const token = String(readOwner().token);
    process.env[TOKEN_VARIABLE] = token;

    const outcome = await Promise.race([
      acquireHere({ command: "test-five-child" }).then((release) => ({ release })),
      sleep(1000).then(() => undefined),
    ]);

    expect(outcome).toBeDefined();
    expect(readFileSync(ownerPath, "utf8")).toBe(ownerBefore);
    outcome?.release();
    expect(existsSync(lockDir)).toBe(true);
    releaseFirst();
  });

  it("release leaves a lock that another token owns", async () => {
    const release = await acquireHere({ command: "test-six" });
    writeFileSync(ownerPath, JSON.stringify({ ...readOwner(), token: "someone-else" }));

    release();

    expect(existsSync(lockDir)).toBe(true);
  });
});

describe("the run command", () => {
  it("passes the exit code and releases", async () => {
    const run = startRunCommand(process.execPath, "-e", "process.exit(3)");

    const exitCode = await run.ended;

    expect(exitCode).toBe(3);
    expect(existsSync(lockDir)).toBe(false);
  }, 30_000);

  it.skipIf(process.platform === "win32")(
    "releases on SIGTERM",
    async () => {
      const run = startRunCommand(
        process.execPath,
        "-e",
        "console.log(process.pid); setTimeout(() => {}, 10000)",
      );
      await waitUntil(
        () => run.stdout().includes("\n") && existsSync(ownerPath),
        15_000,
        "the child",
      );
      const childPid = Number(run.stdout().trim());

      run.process.kill("SIGTERM");
      const exitCode = await run.ended;

      expect(exitCode).toBe(143);
      expect(isRunning(childPid)).toBe(false);
      expect(existsSync(lockDir)).toBe(false);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "a holder that releases on signals exits 143 and removes its lock on SIGTERM",
    async () => {
      const libraryPath = join(REPOSITORY_ROOT, "scripts", "lk", "shared-db-lock.ts");
      const holderScript = join(lockFolder, "signal-holder.ts");
      writeFileSync(
        holderScript,
        [
          `import { acquireSharedDatabaseLock, releaseOnTerminationSignals } from ${JSON.stringify(libraryPath)};`,
          'void acquireSharedDatabaseLock({ lockFolder: process.env.LK_LOCK_FOLDER ?? "", command: "signal-holder" }).then((release) => {',
          "  releaseOnTerminationSignals(release);",
          '  console.log("held");',
          "  setTimeout(() => {}, 10000);",
          "});",
        ].join("\n"),
      );
      const holder = startProcess(process.execPath, ["--import", "tsx", holderScript]);
      await waitUntil(() => holder.stdout().includes("held"), 15_000, "the holder");

      holder.process.kill("SIGTERM");
      const exitCode = await holder.ended;

      expect(exitCode).toBe(143);
      expect(existsSync(lockDir)).toBe(false);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "a signal to a holder waits for its child before the lock is freed",
    async () => {
      const libraryPath = join(REPOSITORY_ROOT, "scripts", "lk", "shared-db-lock.ts");
      const holderScript = join(lockFolder, "child-holder.ts");
      writeFileSync(
        holderScript,
        [
          'import { spawnSync } from "node:child_process";',
          `import { acquireSharedDatabaseLock, exitCodeOfSignal, runChildHoldingSharedDatabaseLock } from ${JSON.stringify(libraryPath)};`,
          "const sleepingChild = [",
          '  "-e",',
          '  "setTimeout(() => console.log(\'child-ended \' + Date.now()), 3000)",',
          "];",
          "const holdWhileChildRuns = async (): Promise<void> => {",
          '  const release = await acquireSharedDatabaseLock({ lockFolder: process.env.LK_LOCK_FOLDER ?? "", command: "child-holder" });',
          "  try {",
          "    const { result, signal } = await runChildHoldingSharedDatabaseLock(() =>",
          '      spawnSync(process.execPath, sleepingChild, { stdio: "inherit" }),',
          "    );",
          "    process.exitCode = signal === undefined ? (result.status ?? 1) : exitCodeOfSignal(signal);",
          "  } finally {",
          "    release();",
          "  }",
          "};",
          "void holdWhileChildRuns();",
        ].join("\n"),
      );
      const holder = startProcess(process.execPath, ["--import", "tsx", holderScript]);
      await waitUntil(() => existsSync(ownerPath), 15_000, "the holder to take the lock");
      await sleep(1000);

      holder.process.kill("SIGTERM");
      await acquireHere({ command: "test-after-signal", pollMs: 100, log: () => {} });
      const secondResolvedAt = Date.now();
      const exitCode = await holder.ended;

      const childEndedAt = Number(holder.stdout().trim().replace("child-ended ", ""));
      expect(secondResolvedAt).toBeGreaterThanOrEqual(childEndedAt);
      expect(exitCode).toBe(143);
    },
    60_000,
  );

  it("a run inside a run passes through and ends", async () => {
    const outer = startRunCommand(
      process.execPath,
      ...RUN_ARGS,
      process.execPath,
      "-e",
      "console.log('inner-done')",
    );

    const outcome = await Promise.race([outer.ended, sleep(20_000).then(() => "timed out")]);

    expect(outcome).toBe(0);
    expect(outer.stdout()).toContain("inner-done");
    expect(`${outer.stdout()}${outer.stderr()}`).not.toContain("LK WAITING");
    expect(existsSync(lockDir)).toBe(false);
  }, 30_000);

  it("a run with no command prints usage and exits 2", () => {
    const result = spawnSync(process.execPath, RUN_ARGS, {
      cwd: REPOSITORY_ROOT,
      env: childEnvironment(),
      encoding: "utf8",
    });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage:");
  }, 30_000);
});

describe("the callers of the lock", () => {
  it("a vitest run waits for the shared database", async () => {
    const release = await acquireHere({ command: "test-vitest-holder" });
    const startedAt = Date.now();

    const vitestRun = startProcess("npx", ["vitest", "run", "lk-settings.test.ts"]);
    let exited = false;
    void vitestRun.ended.then(() => {
      exited = true;
    });
    await waitUntil(
      () => exited || `${vitestRun.stdout()}${vitestRun.stderr()}`.includes("LK WAITING:"),
      45_000,
      "the vitest run to report that it waits",
    );
    await sleep(Math.max(0, 3000 - (Date.now() - startedAt)));

    expect(exited).toBe(false);
    expect(`${vitestRun.stdout()}${vitestRun.stderr()}`).toContain("LK WAITING:");

    release();
    expect(await vitestRun.ended).toBe(0);
  }, 120_000);

  it("vitest in watch mode takes no lock", async () => {
    const savedLockFolder = process.env.LK_LOCK_FOLDER;
    process.env.LK_LOCK_FOLDER = lockFolder;
    const watchProject = {
      vitest: { config: { watch: true } },
      config: { root: REPOSITORY_ROOT },
    } as unknown as GlobalSetupContext;

    try {
      const teardown = await vitestGlobalSetup(watchProject);

      expect(existsSync(lockDir)).toBe(false);
      expect(() => teardown?.()).not.toThrow();
      expect(existsSync(lockDir)).toBe(false);
    } finally {
      if (savedLockFolder === undefined) delete process.env.LK_LOCK_FOLDER;
      else process.env.LK_LOCK_FOLDER = savedLockFolder;
    }
  });

  it("the database scripts and probe scripts go through the lock", () => {
    const packageJson = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const lockedScripts = Object.entries(packageJson.scripts).filter(([name, command]) => {
      const namesLockedPath = PATHS_THAT_NEED_THE_LOCK.some((path) => command.includes(path));
      return namesLockedPath && !EXEMPT_FROM_THE_LOCK_CLASSIFICATION.includes(name);
    });

    expect(lockedScripts.length).toBeGreaterThan(0);
    const notWrapped = lockedScripts
      .filter(([, command]) => !command.startsWith(WRAPPER_PREFIX))
      .map(([name]) => name);
    expect(notWrapped).toEqual([]);
    for (const name of EXEMPT_FROM_THE_LOCK_CLASSIFICATION) {
      expect(packageJson.scripts[name], name).toBeDefined();
    }
    for (const name of UNWRAPPED_SCRIPTS) {
      expect(packageJson.scripts[name]?.startsWith(WRAPPER_PREFIX), name).toBe(false);
    }
  });
});
