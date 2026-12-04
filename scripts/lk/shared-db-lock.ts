/**
 * The machine-wide wait for the shared local database. Every checkout on this machine uses one
 * local database, so a run that needs it takes the lock first and waits while any other run holds it.
 *
 * Run: node --import tsx scripts/lk/shared-db-lock.ts run -- <command> [args...]
 *
 * The lock is the folder `shared-database` inside the lock folder from `lk.settings.json`. Creating
 * that folder is the one atomic step that decides who holds it, and `owner.json` inside it names the
 * holder. A holder that is no longer running never blocks: its lock is moved aside, re-checked and
 * removed. An `owner.json` that cannot be read is treated as a live holder and is never cleared,
 * because a holder that is writing its file looks the same.
 *
 * The holder puts its token in `LK_SHARED_DB_LOCK_TOKEN`, so the processes it starts pass through
 * without waiting for the lock their parent holds. A process whose token matches the current
 * `owner.json` takes nothing and releases nothing.
 *
 * A holder that was killed without releasing leaves its folder behind, and the next run clears it
 * once it sees the holder's pid is gone.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { readMachineSettings } from "./lk-settings";

export const LOCK_TOKEN_ENV_VARIABLE = "LK_SHARED_DB_LOCK_TOKEN";

const LOCK_FOLDER_NAME = "shared-database";
const OWNER_FILE_NAME = "owner.json";
const DEFAULT_POLL_MS = 2000;
const DEFAULT_REPORT_EVERY_MS = 60_000;
const SIGNAL_EXIT_BASE = 128;
const SPAWN_FAILED_EXIT = 127;
const USAGE_EXIT = 2;
const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM"] as const;
const USAGE = "usage: node --import tsx scripts/lk/shared-db-lock.ts run -- <command> [args...]";

export interface SharedDatabaseLockOptions {
  lockFolder: string;
  command: string;
  pollMs?: number;
  reportEveryMs?: number;
  log?: (line: string) => void;
}

interface LockOwner {
  pid: number;
  command: string;
  workspace: string;
  startedAt: string;
  token: string;
}

/** What `owner.json` actually holds: any field may be missing or of the wrong type. */
type ObservedOwner = Partial<Record<keyof LockOwner, unknown>>;

const writeStderrLine = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const errorCodeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

const readObservedOwner = (lockDir: string): ObservedOwner => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(lockDir, OWNER_FILE_NAME), "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return parsed as ObservedOwner;
  } catch {
    return {};
  }
};

const describeField = (value: unknown): string => {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number") return String(value);
  return "unknown";
};

const formatWaitingLine = (owner: ObservedOwner, lockDir: string): string =>
  `LK WAITING: shared database held by ${describeField(owner.command)} ` +
  `(pid ${describeField(owner.pid)}) in ${describeField(owner.workspace)} ` +
  `since ${describeField(owner.startedAt)}; lock folder ${lockDir}`;

/** Dead means the system says no process has this pid. Any other answer counts as running. */
const readDeadPid = (owner: ObservedOwner): number | undefined => {
  const pid = owner.pid;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    process.kill(pid, 0);
    return undefined;
  } catch (error) {
    return errorCodeOf(error) === "ESRCH" ? pid : undefined;
  }
};

const isLockHeldByInheritedToken = (lockDir: string): boolean => {
  const inheritedToken = process.env[LOCK_TOKEN_ENV_VARIABLE];
  if (inheritedToken === undefined || inheritedToken === "") return false;
  return readObservedOwner(lockDir).token === inheritedToken;
};

const tryCreateLockFolder = (lockDir: string): boolean => {
  try {
    mkdirSync(lockDir);
    return true;
  } catch (error) {
    if (errorCodeOf(error) === "EEXIST") return false;
    throw error;
  }
};

const writeOwnerFile = (lockDir: string, owner: LockOwner): void => {
  const temporaryPath = join(lockDir, `${OWNER_FILE_NAME}.${randomUUID()}.tmp`);
  try {
    writeFileSync(temporaryPath, `${JSON.stringify(owner, null, 2)}\n`);
    renameSync(temporaryPath, join(lockDir, OWNER_FILE_NAME));
  } catch (error) {
    rmSync(lockDir, { recursive: true, force: true });
    throw error;
  }
};

/**
 * Moves the lock aside before reading it again, so a holder that took the lock after the first
 * read is never removed. Returns true when the dead holder's lock was removed.
 */
const clearDeadHolderLock = (
  lockDir: string,
  deadPid: number,
  log: (line: string) => void,
): boolean => {
  const asideDir = `${lockDir}.stale-${randomUUID()}`;
  try {
    renameSync(lockDir, asideDir);
  } catch {
    return false;
  }

  if (readObservedOwner(asideDir).pid !== deadPid) {
    if (!existsSync(lockDir)) {
      try {
        renameSync(asideDir, lockDir);
      } catch {
        // A new holder took the name first; the moved folder stays where it is.
      }
    }
    return false;
  }

  rmSync(asideDir, { recursive: true, force: true });
  log(`LK STALE LOCK CLEARED: pid ${deadPid} is not running`);
  return true;
};

const restoreTokenEnvVariable = (previousToken: string | undefined): void => {
  if (previousToken === undefined) {
    Reflect.deleteProperty(process.env, LOCK_TOKEN_ENV_VARIABLE);
    return;
  }
  process.env[LOCK_TOKEN_ENV_VARIABLE] = previousToken;
};

/** Removes the lock only while `owner.json` still holds the releaser's own token. */
const createRelease = (
  lockDir: string,
  token: string,
  previousToken: string | undefined,
): (() => void) => {
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    process.removeListener("exit", release);
    restoreTokenEnvVariable(previousToken);
    if (readObservedOwner(lockDir).token === token) {
      rmSync(lockDir, { recursive: true, force: true });
    }
  };
  // A holder that ends by process.exit or an uncaught error still releases; a signal that ends it
  // is the caller's to handle (the run command below does). Prepended because vitest's own exit
  // handler calls process.exit again, which skips every exit listener registered after it.
  process.prependOnceListener("exit", release);
  return release;
};

const takeOwnership = (lockDir: string, command: string): (() => void) => {
  const owner: LockOwner = {
    pid: process.pid,
    command,
    workspace: process.cwd(),
    startedAt: new Date().toISOString(),
    token: randomUUID(),
  };
  writeOwnerFile(lockDir, owner);
  const previousToken = process.env[LOCK_TOKEN_ENV_VARIABLE];
  process.env[LOCK_TOKEN_ENV_VARIABLE] = owner.token;
  return createRelease(lockDir, owner.token, previousToken);
};

/**
 * Resolves to a release function once this process holds the lock, or at once when the process
 * already runs under a holder's token. Waits with no time limit, printing the holder at the first
 * wait and then every `reportEveryMs`.
 */
export const acquireSharedDatabaseLock = async (
  options: SharedDatabaseLockOptions,
): Promise<() => void> => {
  const { lockFolder, command } = options;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const reportEveryMs = options.reportEveryMs ?? DEFAULT_REPORT_EVERY_MS;
  const log = options.log ?? writeStderrLine;
  const lockDir = join(lockFolder, LOCK_FOLDER_NAME);

  if (isLockHeldByInheritedToken(lockDir)) return () => {};

  mkdirSync(lockFolder, { recursive: true });
  let lastReportedAt: number | undefined;

  for (;;) {
    if (tryCreateLockFolder(lockDir)) return takeOwnership(lockDir, command);
    if (!existsSync(lockDir)) continue;

    const owner = readObservedOwner(lockDir);
    const deadPid = readDeadPid(owner);
    if (deadPid !== undefined && clearDeadHolderLock(lockDir, deadPid, log)) continue;

    const now = Date.now();
    if (lastReportedAt === undefined || now - lastReportedAt >= reportEveryMs) {
      log(formatWaitingLine(owner, lockDir));
      lastReportedAt = now;
    }
    await sleep(pollMs);
  }
};

/**
 * For a holder that does its work in its own process: on SIGINT or SIGTERM it releases and exits
 * with 128 plus the signal number. Returns the function that removes the handlers. Prepended for
 * the reason given at the exit listener above.
 */
export const releaseOnTerminationSignals = (release: () => void): (() => void) => {
  const handler = (signal: NodeJS.Signals): void => {
    release();
    process.exit(SIGNAL_EXIT_BASE + osConstants.signals[signal]);
  };
  for (const signal of FORWARDED_SIGNALS) process.prependListener(signal, handler);
  return () => {
    for (const signal of FORWARDED_SIGNALS) process.off(signal, handler);
  };
};

export interface ChildRunUnderLock<Result> {
  result: Result;
  signal: NodeJS.Signals | undefined;
}

/**
 * A blocking spawn holds the event loop, so a signal's listener only runs after the child has ended.
 * Waiting two turns of the loop makes that run happen before the listeners are removed.
 */
const letQueuedSignalsArrive = async (): Promise<void> => {
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
};

export const exitCodeOfSignal = (signal: NodeJS.Signals): number =>
  SIGNAL_EXIT_BASE + osConstants.signals[signal];

/**
 * For a holder whose child runs in a blocking spawn: SIGINT and SIGTERM do not end the holder while
 * the child runs, they are only recorded. The holder releases its lock after the child has ended, so
 * a signal never frees the lock under a child that still works. Returns the child's result and the
 * first signal that arrived, for the caller to turn into its exit code.
 */
export const runChildHoldingSharedDatabaseLock = async <Result>(
  spawnChild: () => Result,
): Promise<ChildRunUnderLock<Result>> => {
  let arrived: NodeJS.Signals | undefined;
  const recordSignal = (signal: NodeJS.Signals): void => {
    arrived ??= signal;
  };
  for (const signal of FORWARDED_SIGNALS) process.on(signal, recordSignal);
  try {
    const result = spawnChild();
    await letQueuedSignalsArrive();
    return { result, signal: arrived };
  } finally {
    for (const signal of FORWARDED_SIGNALS) process.off(signal, recordSignal);
  }
};

const readCommandAfterDashes = (args: string[]): string[] | undefined => {
  if (args[0] !== "run" || args[1] !== "--" || args.length <= 2) return undefined;
  return args.slice(2);
};

const exitCodeOfEnd = (code: number | null, signal: NodeJS.Signals | null): number => {
  if (signal === null) return code ?? 1;
  return SIGNAL_EXIT_BASE + osConstants.signals[signal];
};

const waitForChildToEnd = (child: ChildProcess): Promise<number> =>
  new Promise((resolve) => {
    child.once("error", (error) => {
      console.error(`LK RUN FAILED: ${error.message}`);
      resolve(SPAWN_FAILED_EXIT);
    });
    child.once("close", (code, signal) => resolve(exitCodeOfEnd(code, signal)));
  });

/** The child gets the signal and ends, and only then does this process release and exit. */
const forwardSignalsTo = (child: ChildProcess): (() => void) => {
  const handlers = FORWARDED_SIGNALS.map((signal) => {
    const handler = (): void => {
      child.kill(signal);
    };
    process.on(signal, handler);
    return { signal, handler };
  });
  return () => {
    for (const { signal, handler } of handlers) process.off(signal, handler);
  };
};

const runCommandUnderLock = async (
  commandLine: string[],
  repositoryRoot: string,
): Promise<number> => {
  const { lockFolder } = readMachineSettings(repositoryRoot, process.env);
  const release = await acquireSharedDatabaseLock({ lockFolder, command: commandLine.join(" ") });
  try {
    const [executable = "", ...args] = commandLine;
    const child = spawn(executable, args, { stdio: "inherit", env: process.env });
    const stopForwarding = forwardSignalsTo(child);
    try {
      return await waitForChildToEnd(child);
    } finally {
      stopForwarding();
    }
  } finally {
    release();
  }
};

const main = async (): Promise<void> => {
  const commandLine = readCommandAfterDashes(process.argv.slice(2));
  if (commandLine === undefined) {
    console.error(USAGE);
    process.exitCode = USAGE_EXIT;
    return;
  }
  try {
    process.exitCode = await runCommandUnderLock(commandLine, process.cwd());
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) void main();
