/**
 * Makes, checks, lists and removes the extra workspaces of this machine: git worktrees that each
 * build on their own branch and port while sharing the main checkout's docs folder and secrets file.
 *
 * Run: npm run lk:workspace -- new <name> | check | list | remove <name>
 *
 * Every subcommand returns its output lines and an exit code instead of printing, so a test calls
 * it directly. A refusal is one line that starts `LK REFUSED: ` and exit code 1.
 *
 * `remove` never deletes what a link points at, never passes `--force` to git, never deletes the
 * branch and never calls a recursive delete: it unlinks the links itself, deletes the files it
 * wrote, and leaves the rest to `git worktree remove`. It refuses first when git reports any file
 * that is modified, staged, untracked or ignored beyond the installed packages, the build folder,
 * the regenerated build files and the files `new` made.
 */

import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { mainCheckoutRootOf, readLkSettings, type LkSettings } from "./lk-settings";

const WORKSPACE_RECORD_FILE = ".lk-workspace.json";
const ENV_FILE_NAME = ".env.development.local";
const NEXT_ENV_FILE_NAME = "next-env.d.ts";
const RECORD_EXCLUDE_LINE = `/${WORKSPACE_RECORD_FILE}`;
const DELETABLE_FOLDER_NAMES = ["node_modules", ".next"];
const MAX_LISTED_PATHS = 20;
const STATUS_MAX_BUFFER_BYTES = 256 * 1024 * 1024;
const NAME_PATTERN = /^[a-z]+(-[a-z]+)*$/;
const MAIN_NAME = "main";
export const MAIN_BRANCH_REF = "origin/main";
const REFUSED = "LK REFUSED: ";
const START_HINT = "Start the dev server with npm run lk:dev in that folder.";
const LINKED_PATHS = ["docs", ".claude", "CLAUDE.md", "AGENTS.md", ".env.local"] as const;
const USAGE = "usage: npm run lk:workspace -- new <name> | check | list | remove <name>";

export interface WorkspaceResult {
  exitCode: 0 | 1;
  lines: string[];
}

export interface WorkspaceRecord {
  name: string;
  port: number;
  mainCheckout: string;
}

export interface Worktree {
  folder: string;
  branch: string | undefined;
  isMain: boolean;
}

class Refusal extends Error {}

const refuse = (message: string): never => {
  throw new Refusal(message);
};

const succeed = (lines: string[]): WorkspaceResult => ({ exitCode: 0, lines });

const asResult = (action: () => WorkspaceResult): WorkspaceResult => {
  try {
    return action();
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { exitCode: 1, lines: [`${REFUSED}${error.message}`] };
  }
};

const firstLineOf = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error);
  return text.split("\n")[0] ?? text;
};

export const runGit = (cwd: string, args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trimEnd();

const gitSucceeds = (cwd: string, args: string[]): boolean =>
  spawnSync("git", args, { cwd, stdio: "ignore" }).status === 0;

const readStatsOrUndefined = (
  path: string,
  readStats: (path: string) => Stats,
): Stats | undefined => {
  try {
    return readStats(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
};

const lstatOrUndefined = (path: string): Stats | undefined => readStatsOrUndefined(path, lstatSync);

const resolvesToFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export const canonical = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

const isInside = (path: string, folder: string): boolean => {
  const inner = canonical(path);
  const outer = canonical(folder);
  return inner === outer || inner.startsWith(outer + sep);
};

const parseWorkspaceRecord = (text: string): WorkspaceRecord | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const { name, port, mainCheckout } = parsed as Record<string, unknown>;
  if (typeof name !== "string" || typeof port !== "number" || typeof mainCheckout !== "string") {
    return undefined;
  }
  return { name, port, mainCheckout };
};

const readWorkspaceRecord = (folder: string): WorkspaceRecord | undefined => {
  const path = join(folder, WORKSPACE_RECORD_FILE);
  if (!resolvesToFile(path)) return undefined;
  return parseWorkspaceRecord(readFileSync(path, "utf8"));
};

const parseWorktreeBlock = (block: string, isMain: boolean): Worktree => {
  const lines = block.split("\n");
  const folderLine = lines.find((line) => line.startsWith("worktree "));
  const branchLine = lines.find((line) => line.startsWith("branch "));
  const branch = branchLine?.slice("branch refs/heads/".length);
  return { folder: (folderLine ?? "worktree ").slice("worktree ".length), branch, isMain };
};

export const listWorktrees = (mainRoot: string): Worktree[] => {
  const output = runGit(mainRoot, ["worktree", "list", "--porcelain"]);
  const blocks = output.split("\n\n").filter((block) => block !== "");
  return blocks.map((block, index) => parseWorktreeBlock(block, index === 0));
};

const folderOfWorkspace = (settings: LkSettings, name: string): string =>
  join(settings.workspaceFolder, name);

const refuseBadName = (name: string): void => {
  if (NAME_PATTERN.test(name)) return;
  refuse(`workspace name ${name} must be lowercase words joined by hyphens`);
};

const fetchOrigin = (mainRoot: string): void => {
  try {
    runGit(mainRoot, ["fetch", "--prune", "origin"]);
  } catch (error) {
    refuse(`git fetch origin failed: ${firstLineOf(error)}`);
  }
};

const refuseFullMachine = (mainRoot: string, settings: LkSettings): void => {
  const count = listWorktrees(mainRoot).length;
  if (count < settings.maxWorkspaces) return;
  refuse(`${count} workspaces exist and the limit is ${settings.maxWorkspaces}`);
};

const refuseTakenName = (mainRoot: string, name: string, folder: string): void => {
  if (lstatOrUndefined(folder) !== undefined) refuse(`folder ${folder} already exists`);
  if (gitSucceeds(mainRoot, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`])) {
    refuse(`branch ${name} already exists`);
  }
  if (gitSucceeds(mainRoot, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${name}`])) {
    refuse(`branch origin/${name} already exists`);
  }
};

const portsHeldByWorkspaces = (mainRoot: string): Set<number> => {
  const held = new Set<number>();
  for (const worktree of listWorktrees(mainRoot)) {
    const record = readWorkspaceRecord(worktree.folder);
    if (record !== undefined) held.add(record.port);
  }
  return held;
};

const pickFreePort = (mainRoot: string, settings: LkSettings): number => {
  const held = portsHeldByWorkspaces(mainRoot);
  const free = settings.extraPorts.find((port) => !held.has(port));
  if (free === undefined) refuse(`no free port in ${settings.extraPorts.join(", ")}`);
  return free as number;
};

const addWorktree = (mainRoot: string, name: string, folder: string): void => {
  try {
    runGit(mainRoot, ["worktree", "add", "--no-track", "-b", name, folder, MAIN_BRANCH_REF]);
  } catch (error) {
    refuse(`git worktree add failed: ${firstLineOf(error)}`);
  }
};

/** A branch whose .gitignore lacks the record file would otherwise read as dirty in every status check. */
const excludeRecordFileFromStatus = (mainRoot: string): void => {
  const commonFolder = runGit(mainRoot, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const excludePath = join(commonFolder, "info", "exclude");
  const current = readTextIfPresent(excludePath) ?? "";
  if (current.split("\n").includes(RECORD_EXCLUDE_LINE)) return;
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  mkdirSync(dirname(excludePath), { recursive: true });
  appendFileSync(excludePath, `${separator}${RECORD_EXCLUDE_LINE}\n`);
};

const linkSharedFiles = (mainRoot: string, folder: string): void => {
  symlinkSync(join(mainRoot, "docs"), join(folder, "docs"));
  symlinkSync("docs/.claude", join(folder, ".claude"));
  symlinkSync("docs/CLAUDE.md", join(folder, "CLAUDE.md"));
  symlinkSync("docs/AGENTS.md", join(folder, "AGENTS.md"));
  const secretsFile = join(mainRoot, ".env.local");
  if (lstatOrUndefined(secretsFile) !== undefined) {
    symlinkSync(secretsFile, join(folder, ".env.local"));
  }
};

const portFileTextFor = (port: number): string => {
  const url = `http://localhost:${port}`;
  const envLines = [
    `APP_BASE_URL=${url}`,
    `AUTH_URL=${url}`,
    `NEXT_PUBLIC_APP_URL=${url}`,
    `NEXTAUTH_URL=${url}`,
  ];
  return `${envLines.join("\n")}\n`;
};

const writePortFiles = (mainRoot: string, folder: string, name: string, port: number): void => {
  writeFileSync(join(folder, ENV_FILE_NAME), portFileTextFor(port));
  const record: WorkspaceRecord = { name, port, mainCheckout: mainRoot };
  writeFileSync(join(folder, WORKSPACE_RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
};

const runInstall = (install: (folder: string) => void, folder: string): void => {
  try {
    install(folder);
  } catch {
    refuse(`install failed in ${folder}`);
  }
};

export interface NewWorkspaceInput {
  mainRoot: string;
  settings: LkSettings;
  name: string;
  install: (folder: string) => void;
}

export const newWorkspace = (input: NewWorkspaceInput): WorkspaceResult =>
  asResult(() => {
    const { mainRoot, settings, name, install } = input;
    refuseBadName(name);
    fetchOrigin(mainRoot);
    refuseFullMachine(mainRoot, settings);
    const folder = folderOfWorkspace(settings, name);
    refuseTakenName(mainRoot, name, folder);
    const port = pickFreePort(mainRoot, settings);
    addWorktree(mainRoot, name, folder);
    excludeRecordFileFromStatus(mainRoot);
    linkSharedFiles(mainRoot, folder);
    writePortFiles(mainRoot, folder, name, port);
    runInstall(install, folder);
    const ready = `LK WORKSPACE READY: ${name} at ${folder} on branch ${name}, port ${port}`;
    return succeed([START_HINT, ready]);
  });

const brokenLinksIn = (folder: string): string[] => {
  const broken: string[] = [];
  if (!resolvesToFile(join(folder, "docs", "CLAUDE.md"))) broken.push("docs");
  if (!resolvesToFile(join(folder, ".claude", "settings.json"))) broken.push(".claude");
  if (!resolvesToFile(join(folder, "CLAUDE.md"))) broken.push("CLAUDE.md");
  if (!resolvesToFile(join(folder, "AGENTS.md"))) broken.push("AGENTS.md");
  return broken;
};

const brokenFilesOfExtraWorkspace = (folder: string): string[] => {
  const broken: string[] = [];
  if (!resolvesToFile(join(folder, ".env.local"))) broken.push(".env.local");
  if (readWorkspaceRecord(folder) === undefined) broken.push(WORKSPACE_RECORD_FILE);
  return broken;
};

const isMainCheckout = (folder: string): boolean =>
  canonical(folder) === canonical(mainCheckoutRootOf(folder));

export const checkWorkspace = (input: { folder: string }): WorkspaceResult => {
  const { folder } = input;
  const isExtra = !isMainCheckout(folder);
  const broken = brokenLinksIn(folder);
  if (isExtra) broken.push(...brokenFilesOfExtraWorkspace(folder));
  if (broken.length > 0) {
    const lines = broken.map((path) => `${REFUSED}missing or broken link ${path}`);
    return { exitCode: 1, lines };
  }
  const name = readWorkspaceRecord(folder)?.name ?? MAIN_NAME;
  return succeed([`LK WORKSPACE OK: ${name}`]);
};

const stateOf = (folder: string): string => {
  if (!existsSync(folder)) return "missing";
  return runGit(folder, ["status", "--porcelain"]) === "" ? "clean" : "dirty";
};

const listLineOf = (worktree: Worktree, settings: LkSettings): string => {
  const name = worktree.isMain ? MAIN_NAME : basename(worktree.folder);
  const record = worktree.isMain ? undefined : readWorkspaceRecord(worktree.folder);
  const port = worktree.isMain ? settings.mainPort : (record?.port ?? "unknown");
  const branch = worktree.branch ?? "(detached)";
  return [name, branch, worktree.folder, port, stateOf(worktree.folder)].join("\t");
};

export const listWorkspaces = (input: {
  mainRoot: string;
  settings: LkSettings;
}): WorkspaceResult => {
  const worktrees = listWorktrees(input.mainRoot);
  return succeed(worktrees.map((worktree) => listLineOf(worktree, input.settings)));
};

const findExtraWorktree = (mainRoot: string, settings: LkSettings, name: string): Worktree => {
  refuseBadName(name);
  const folder = canonical(folderOfWorkspace(settings, name));
  const found = listWorktrees(mainRoot).find(
    (worktree) => !worktree.isMain && canonical(worktree.folder) === folder,
  );
  if (found === undefined) refuse(`${name} is not an extra workspace`);
  return found as Worktree;
};

interface StatusEntry {
  code: string;
  path: string;
}

/** Asked with the untracked setting forced on, because the workspace's own git config may hide untracked files. */
const readStatusEntries = (folder: string): StatusEntry[] => {
  const output = execFileSync(
    "git",
    [
      "-c",
      "status.showUntrackedFiles=all",
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignored",
    ],
    {
      cwd: folder,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: STATUS_MAX_BUFFER_BYTES,
    },
  );
  const fields = output.split("\0");
  const entries: StatusEntry[] = [];
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index] ?? "";
    if (field === "") continue;
    const code = field.slice(0, 2);
    entries.push({ code, path: field.slice(3) });
    if (code.includes("R") || code.includes("C")) index += 1;
  }
  return entries;
};

const isUnderFolder = (path: string, folderName: string): boolean =>
  path === folderName || path.startsWith(`${folderName}/`);

const portFileIsAsNewWroteIt = (folder: string): boolean => {
  const record = readWorkspaceRecord(folder);
  if (record === undefined) return false;
  const path = join(folder, ENV_FILE_NAME);
  if (!resolvesToFile(path)) return false;
  return readFileSync(path, "utf8") === portFileTextFor(record.port);
};

/** Files that the dev server, the type checker and the file manager write again on their own. */
const isRegeneratedBuildFile = (path: string): boolean => {
  const fileName = basename(path);
  return (
    path === NEXT_ENV_FILE_NAME || fileName.endsWith(".tsbuildinfo") || fileName === ".DS_Store"
  );
};

const isLeftoverThatRemoveMayDelete = (folder: string, entry: StatusEntry): boolean => {
  if (entry.code !== "??" && entry.code !== "!!") return false;
  const { path } = entry;
  if (DELETABLE_FOLDER_NAMES.some((folderName) => isUnderFolder(path, folderName))) return true;
  if (isRegeneratedBuildFile(path)) return true;
  if (path === WORKSPACE_RECORD_FILE) return true;
  if (path === ENV_FILE_NAME) return portFileIsAsNewWroteIt(folder);
  const isLinkPosition = (LINKED_PATHS as readonly string[]).includes(path);
  return isLinkPosition && lstatOrUndefined(join(folder, path))?.isSymbolicLink() === true;
};

const describePaths = (paths: string[]): string => {
  const listed = paths.slice(0, MAX_LISTED_PATHS);
  const hidden = paths.length - listed.length;
  return (hidden > 0 ? [...listed, `and ${hidden} more`] : listed).join(", ");
};

const refuseFilesThatAreNotCommitted = (name: string, folder: string): void => {
  const kept = readStatusEntries(folder).filter(
    (entry) => !isLeftoverThatRemoveMayDelete(folder, entry),
  );
  if (kept.length === 0) return;
  const paths = kept.map((entry) => entry.path);
  refuse(`${name} holds files that are not committed: ${describePaths(paths)}`);
};

const refuseWrongCheckedOutBranch = (name: string, folder: string): void => {
  const checkedOut = runGit(folder, ["branch", "--show-current"]);
  if (checkedOut === name) return;
  const described = checkedOut === "" ? "a detached HEAD" : checkedOut;
  refuse(`${name} has ${described} checked out, not branch ${name}`);
};

const refuseUnpushedCommits = (name: string, folder: string): void => {
  const unpushed = runGit(folder, ["rev-list", "HEAD", "--not", "--remotes=origin"]);
  if (unpushed === "") return;
  refuse(`branch ${name} has commits that are not on origin`);
};

const refuseLinkThatIsNotALink = (name: string, folder: string): void => {
  for (const path of LINKED_PATHS) {
    const stats = lstatOrUndefined(join(folder, path));
    if (stats !== undefined && !stats.isSymbolicLink()) {
      refuse(`${path} in ${name} is not a symbolic link`);
    }
  }
};

interface TakenAwayFiles {
  links: Array<{ path: string; target: string }>;
  recordText: string | undefined;
  portFileText: string | undefined;
}

const readTextIfPresent = (path: string): string | undefined =>
  resolvesToFile(path) ? readFileSync(path, "utf8") : undefined;

/** The port file goes only while its bytes are what `new` wrote; any other bytes are the user's. */
const takeAwayLinksAndOwnFiles = (folder: string): TakenAwayFiles => {
  const links: TakenAwayFiles["links"] = [];
  for (const path of LINKED_PATHS) {
    const linkPath = join(folder, path);
    if (!lstatOrUndefined(linkPath)?.isSymbolicLink()) continue;
    links.push({ path, target: readlinkSync(linkPath) });
    unlinkSync(linkPath);
  }
  const portFileText = portFileIsAsNewWroteIt(folder)
    ? readTextIfPresent(join(folder, ENV_FILE_NAME))
    : undefined;
  if (portFileText !== undefined) unlinkSync(join(folder, ENV_FILE_NAME));
  const recordPath = join(folder, WORKSPACE_RECORD_FILE);
  const recordText = readTextIfPresent(recordPath);
  if (recordText !== undefined) unlinkSync(recordPath);
  return { links, recordText, portFileText };
};

const putBackLinksAndOwnFiles = (folder: string, taken: TakenAwayFiles): void => {
  for (const { path, target } of taken.links) {
    if (lstatOrUndefined(join(folder, path)) === undefined) symlinkSync(target, join(folder, path));
  }
  if (taken.portFileText !== undefined) {
    writeFileSync(join(folder, ENV_FILE_NAME), taken.portFileText);
  }
  if (taken.recordText !== undefined) {
    writeFileSync(join(folder, WORKSPACE_RECORD_FILE), taken.recordText);
  }
};

const firstStderrLineOf = (error: unknown): string => {
  const stderr = (error as { stderr?: unknown }).stderr;
  const text = typeof stderr === "string" ? stderr.trim() : "";
  if (text === "") return firstLineOf(error);
  return text.split("\n")[0] ?? text;
};

const removeWorktree = (
  mainRoot: string,
  folder: string,
  taken: TakenAwayFiles,
  gitRunner: typeof runGit,
): void => {
  try {
    gitRunner(mainRoot, ["worktree", "remove", folder]);
  } catch (error) {
    if (!existsSync(folder)) {
      refuse(
        `git worktree remove failed: ${firstStderrLineOf(error)}; the folder is gone, so nothing was restored`,
      );
    }
    putBackLinksAndOwnFiles(folder, taken);
    refuse(
      `git worktree remove failed: ${firstStderrLineOf(error)}; the links and the record are restored`,
    );
  }
};

export interface RemoveWorkspaceInput {
  mainRoot: string;
  settings: LkSettings;
  name: string;
  currentFolder: string;
  /** Runs the final `git worktree remove`; the real git unless a test injects a failure. */
  gitRunner?: typeof runGit;
}

export const removeWorkspace = (input: RemoveWorkspaceInput): WorkspaceResult =>
  asResult(() => {
    const { mainRoot, settings, name, currentFolder, gitRunner = runGit } = input;
    if (name === MAIN_NAME) refuse(`${MAIN_NAME} is the main checkout and is never removed`);
    const { folder } = findExtraWorktree(mainRoot, settings, name);
    if (isInside(currentFolder, folder)) refuse(`the current folder is inside ${name}`);
    refuseLinkThatIsNotALink(name, folder);
    refuseFilesThatAreNotCommitted(name, folder);
    refuseWrongCheckedOutBranch(name, folder);
    refuseUnpushedCommits(name, folder);
    const taken = takeAwayLinksAndOwnFiles(folder);
    removeWorktree(mainRoot, folder, taken, gitRunner);
    return succeed([`LK WORKSPACE REMOVED: ${name}; branch ${name} kept`]);
  });

const installWithNpmCi = (folder: string): void => {
  const outcome = spawnSync("npm", ["ci", "--no-audit", "--no-fund"], {
    cwd: folder,
    stdio: "inherit",
  });
  if (outcome.error !== undefined) throw outcome.error;
  if (outcome.status !== 0) throw new Error(`npm ci ended with status ${outcome.status}`);
};

const runSubcommand = (
  subcommand: string | undefined,
  name: string | undefined,
): WorkspaceResult => {
  const currentFolder = process.cwd();
  const mainRoot = mainCheckoutRootOf(currentFolder);
  const settings = readLkSettings(mainRoot, process.env);
  if (subcommand === "list") return listWorkspaces({ mainRoot, settings });
  if (subcommand === "check") return checkWorkspace({ folder: currentFolder });
  if (subcommand === "new" && name !== undefined) {
    return newWorkspace({ mainRoot, settings, name, install: installWithNpmCi });
  }
  if (subcommand === "remove" && name !== undefined) {
    return removeWorkspace({ mainRoot, settings, name, currentFolder });
  }
  return { exitCode: 1, lines: [`${REFUSED}${USAGE}`] };
};

const main = (): void => {
  const [subcommand, name] = process.argv.slice(2);
  try {
    const result = runSubcommand(subcommand, name);
    const print = result.exitCode === 0 ? console.log : console.error;
    for (const line of result.lines) print(line);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
