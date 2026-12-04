/**
 * Claims a folder for one controller session: one folder never has two controllers.
 *
 * Run: npm run lk:controller-claim
 *
 * The claim is the file `.work/.controller.json` of the folder the command runs in. It holds the pid
 * of the controller's session process, which is the nearest ancestor of this command whose command
 * line starts with a program named `claude`. A claim whose pid is alive and belongs to another
 * session is refused. A claim whose pid is dead is replaced.
 *
 * Process ancestry is read with `ps`, so the claim is not enforced on win32.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

const REFUSED = "LK REFUSED: ";
const SESSION_PROGRAM = "claude";
const WORK_FOLDER_NAME = ".work";
const CLAIM_FILE_NAME = ".controller.json";
const MAX_ANCESTORS = 64;

export interface ProcessEntry {
  pid: number;
  command: string;
}

export interface ClaimResult {
  exitCode: 0 | 1;
  lines: string[];
}

export interface ClaimInput {
  folder: string;
  currentPid: number;
  /** The ancestors of the given pid, its parent first. */
  readAncestry: (pid: number) => ProcessEntry[];
  isAlive: (pid: number) => boolean;
}

interface Claim {
  pid: number;
  startedAt: string;
  folder: string;
}

const refusal = (message: string): ClaimResult => ({
  exitCode: 1,
  lines: [`${REFUSED}${message}`],
});

const isSessionCommand = (command: string): boolean => {
  const program = command.trim().split(/\s+/)[0] ?? "";
  return basename(program) === SESSION_PROGRAM;
};

const parseClaim = (text: string): Claim | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const { pid, startedAt, folder } = parsed as Record<string, unknown>;
  if (typeof pid !== "number" || typeof startedAt !== "string" || typeof folder !== "string") {
    return undefined;
  }
  return { pid, startedAt, folder };
};

const writeClaim = (
  workFolder: string,
  claimPath: string,
  claim: Claim,
  writerPid: number,
): void => {
  mkdirSync(workFolder, { recursive: true });
  const temporaryPath = join(workFolder, `${CLAIM_FILE_NAME}.${writerPid}.tmp`);
  writeFileSync(temporaryPath, `${JSON.stringify(claim, null, 2)}\n`);
  renameSync(temporaryPath, claimPath);
};

export const claimController = (input: ClaimInput): ClaimResult => {
  const { folder, currentPid, readAncestry, isAlive } = input;
  const session = readAncestry(currentPid).find((entry) => isSessionCommand(entry.command));
  if (session === undefined) return refusal("no Claude session found above this process");

  const workFolder = join(folder, WORK_FOLDER_NAME);
  const claimPath = join(workFolder, CLAIM_FILE_NAME);
  const lines: string[] = [];
  if (existsSync(claimPath)) {
    const existing = parseClaim(readFileSync(claimPath, "utf8"));
    if (existing === undefined) {
      return refusal(
        `${claimPath} cannot be read; remove it by hand after checking no controller runs`,
      );
    }
    const heldByAnotherSession = existing.pid !== session.pid && isAlive(existing.pid);
    if (heldByAnotherSession) {
      return refusal(
        `a controller already runs in ${folder} (pid ${existing.pid} since ${existing.startedAt})`,
      );
    }
    if (existing.pid !== session.pid) {
      lines.push(`LK STALE CLAIM REPLACED: pid ${existing.pid} is not running`);
    }
  }

  const claim: Claim = { pid: session.pid, startedAt: new Date().toISOString(), folder };
  writeClaim(workFolder, claimPath, claim, currentPid);
  lines.push(`LK CONTROLLER CLAIM: pid ${session.pid} in ${folder}`);
  return { exitCode: 0, lines };
};

interface PsRow {
  parentPid: number;
  command: string;
}

const readPsRow = (pid: number): PsRow | undefined => {
  const outcome = spawnSync("ps", ["-o", "ppid=,command=", "-p", String(pid)], {
    encoding: "utf8",
  });
  if (outcome.status !== 0) return undefined;
  const match = /^\s*(\d+)\s+(.*)$/.exec(outcome.stdout.split("\n")[0] ?? "");
  if (match === null) return undefined;
  return { parentPid: Number(match[1]), command: match[2] ?? "" };
};

export const readAncestryWithPs = (pid: number): ProcessEntry[] => {
  const chain: ProcessEntry[] = [];
  let ancestorPid = readPsRow(pid)?.parentPid;
  while (ancestorPid !== undefined && ancestorPid > 1 && chain.length < MAX_ANCESTORS) {
    const row = readPsRow(ancestorPid);
    if (row === undefined) break;
    chain.push({ pid: ancestorPid, command: row.command });
    ancestorPid = row.parentPid;
  }
  return chain;
};

export const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
};

const topLevelFolderOfCurrentDirectory = (): string =>
  execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();

const runCommand = (): ClaimResult => {
  if (process.platform === "win32") {
    const line = "LK CONTROLLER CLAIM NOT ENFORCED: process ancestry is not read on win32";
    return { exitCode: 0, lines: [line] };
  }
  return claimController({
    folder: topLevelFolderOfCurrentDirectory(),
    currentPid: process.pid,
    readAncestry: readAncestryWithPs,
    isAlive: isProcessAlive,
  });
};

const main = (): void => {
  try {
    const result = runCommand();
    const print = result.exitCode === 0 ? console.log : console.error;
    for (const line of result.lines) print(line);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
