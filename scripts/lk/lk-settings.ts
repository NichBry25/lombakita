/**
 * Reads the settings the lk scripts share: `lk.settings.json` at the repository root, then the
 * optional per-machine `lk.settings.local.json` next to it, then the environment.
 *
 * Each key a later source holds replaces the same key of an earlier one. The keys are
 * `lockFolder`, the folder that holds this machine's locks, `workspaceFolder`, the folder that
 * holds the extra workspaces, `maxWorkspaces`, `mainPort` and `extraPorts`. A `lockFolder` that
 * starts with `~/` is resolved against the home folder, so one committed file serves every
 * machine. A `workspaceFolder` is resolved against the repository root the settings are read from.
 *
 * The files are read strictly. A key this file does not know, a file that is not a JSON object and
 * a key of the wrong type are refused with an Error whose message starts `LK SETTINGS: ` and names
 * the file and the key, so a typo stops a run instead of being ignored.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SETTINGS_FILE = "lk.settings.json";
const LOCAL_SETTINGS_FILE = "lk.settings.local.json";
const LOCK_FOLDER_ENV_VARIABLE = "LK_LOCK_FOLDER";
const KNOWN_KEYS = [
  "lockFolder",
  "workspaceFolder",
  "maxWorkspaces",
  "mainPort",
  "extraPorts",
] as const;
const HOME_PREFIX = "~/";
const HIGHEST_PORT = 65535;

export interface LkSettings {
  /** Absolute path of the folder that holds this machine's locks. */
  lockFolder: string;
  /** Absolute path of the folder that holds the extra workspaces. */
  workspaceFolder: string;
  /** How many workspaces may exist at once, the main checkout included. */
  maxWorkspaces: number;
  /** The dev server port of the main checkout. */
  mainPort: number;
  /** The dev server ports the extra workspaces take, in the order they are handed out. */
  extraPorts: number[];
}

type SettingKey = (typeof KNOWN_KEYS)[number];

const refuseSettings = (message: string): never => {
  throw new Error(`LK SETTINGS: ${message}`);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isKnownKey = (key: string): boolean => (KNOWN_KEYS as readonly string[]).includes(key);

const parseJsonFile = (path: string, fileName: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return refuseSettings(`${fileName} cannot be read as JSON: ${reason}`);
  }
};

const readSettingsFile = (path: string, fileName: string): Record<string, unknown> => {
  const parsed = parseJsonFile(path, fileName);
  if (!isPlainObject(parsed)) {
    return refuseSettings(`${fileName} must hold a JSON object`);
  }
  for (const key of Object.keys(parsed)) {
    if (!isKnownKey(key)) {
      refuseSettings(`${fileName} has the unknown key ${JSON.stringify(key)}`);
    }
  }
  return parsed;
};

const requireNonEmptyString = (value: unknown, source: string, key: SettingKey): string => {
  if (typeof value !== "string" || value === "") {
    return refuseSettings(`${source} key ${key} must be a non-empty string`);
  }
  return value;
};

const isPort = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= HIGHEST_PORT;

const requirePort = (value: unknown, source: string, key: SettingKey): number => {
  if (!isPort(value)) {
    return refuseSettings(`${source} key ${key} must be a whole number from 1 to ${HIGHEST_PORT}`);
  }
  return value;
};

const requirePortList = (value: unknown, source: string, key: SettingKey): number[] => {
  if (!Array.isArray(value) || !value.every(isPort)) {
    return refuseSettings(
      `${source} key ${key} must be a list of whole numbers from 1 to ${HIGHEST_PORT}`,
    );
  }
  return value;
};

const requireWorkspaceLimit = (value: unknown, source: string, key: SettingKey): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return refuseSettings(`${source} key ${key} must be a whole number of at least 1`);
  }
  return value;
};

const checkSettings = (raw: Record<string, unknown>, source: string): Partial<LkSettings> => {
  const checked: Partial<LkSettings> = {};
  if ("lockFolder" in raw)
    checked.lockFolder = requireNonEmptyString(raw.lockFolder, source, "lockFolder");
  if ("workspaceFolder" in raw) {
    checked.workspaceFolder = requireNonEmptyString(raw.workspaceFolder, source, "workspaceFolder");
  }
  if ("maxWorkspaces" in raw) {
    checked.maxWorkspaces = requireWorkspaceLimit(raw.maxWorkspaces, source, "maxWorkspaces");
  }
  if ("mainPort" in raw) checked.mainPort = requirePort(raw.mainPort, source, "mainPort");
  if ("extraPorts" in raw)
    checked.extraPorts = requirePortList(raw.extraPorts, source, "extraPorts");
  return checked;
};

const requireEveryKey = (merged: Partial<LkSettings>): LkSettings => {
  for (const key of KNOWN_KEYS) {
    if (merged[key] === undefined) refuseSettings(`${SETTINGS_FILE} lacks the key ${key}`);
  }
  return merged as LkSettings;
};

const expandHomePrefix = (folder: string): string => {
  if (!folder.startsWith(HOME_PREFIX)) return folder;
  return join(homedir(), folder.slice(HOME_PREFIX.length));
};

export const readLkSettings = (repositoryRoot: string, env: NodeJS.ProcessEnv): LkSettings => {
  const committedFile = readSettingsFile(join(repositoryRoot, SETTINGS_FILE), SETTINGS_FILE);
  const merged = checkSettings(committedFile, SETTINGS_FILE);

  const localPath = join(repositoryRoot, LOCAL_SETTINGS_FILE);
  if (existsSync(localPath)) {
    const localFile = readSettingsFile(localPath, LOCAL_SETTINGS_FILE);
    Object.assign(merged, checkSettings(localFile, LOCAL_SETTINGS_FILE));
  }

  const settings = requireEveryKey(merged);

  const fromEnv = env[LOCK_FOLDER_ENV_VARIABLE];
  const lockFolder = fromEnv !== undefined && fromEnv !== "" ? fromEnv : settings.lockFolder;

  return {
    ...settings,
    lockFolder: expandHomePrefix(lockFolder),
    workspaceFolder: resolve(repositoryRoot, settings.workspaceFolder),
  };
};

/** Runs git in `folder` and returns its output; throws what `execFileSync` throws when git fails. */
export type GitRunner = (folder: string, args: string[]) => string;

const runGitInFolder: GitRunner = (folder, args) =>
  execFileSync("git", args, { cwd: folder, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The folder above the git common folder, from whatever workspace `folder` is. */
export const mainCheckoutRootOf = (folder: string, runGit: GitRunner = runGitInFolder): string => {
  const commonFolder = runGit(folder, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]).trimEnd();
  return dirname(commonFolder);
};

const NOT_A_REPOSITORY_EXIT_CODE = 128;

const isNotARepositoryAnswer = (error: unknown): boolean => {
  const { status, stderr } = error as { status?: unknown; stderr?: unknown };
  return status === NOT_A_REPOSITORY_EXIT_CODE && String(stderr).includes("not a git repository");
};

const describeGitError = (error: unknown): string => {
  const stderr = (error as { stderr?: unknown }).stderr;
  const stderrLine = typeof stderr === "string" ? stderr.trim().split("\n")[0] : "";
  if (stderrLine) return stderrLine;
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0] ?? message;
};

/**
 * The settings of this machine, read from the main checkout so that every workspace sees the same
 * per-machine override. A folder that git says is not in a repository reads its own files. Any
 * other git failure is refused, because falling back would read a different lock folder than the
 * other checkouts do.
 */
export const readMachineSettings = (
  folder: string,
  env: NodeJS.ProcessEnv,
  runGit: GitRunner = runGitInFolder,
): LkSettings => {
  let root = folder;
  try {
    root = mainCheckoutRootOf(folder, runGit);
  } catch (error) {
    if (!isNotARepositoryAnswer(error)) {
      refuseSettings(`git could not name the repository of ${folder}: ${describeGitError(error)}`);
    }
  }
  return readLkSettings(root, env);
};
