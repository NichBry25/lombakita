/**
 * Reads the settings the lk scripts share: `lk.settings.json` at the repository root, then the
 * optional per-machine `lk.settings.local.json` next to it, then the environment.
 *
 * Each key a later source holds replaces the same key of an earlier one. The only key is
 * `lockFolder`, the folder that holds this machine's locks. A value that starts with `~/` is
 * resolved against the home folder, so one committed file serves every machine.
 *
 * The files are read strictly. A key this file does not know, a file that is not a JSON object and
 * a `lockFolder` that is not a non-empty string are refused with an Error whose message starts
 * `LK SETTINGS: ` and names the file and the key, so a typo stops a run instead of being ignored.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SETTINGS_FILE = "lk.settings.json";
const LOCAL_SETTINGS_FILE = "lk.settings.local.json";
const LOCK_FOLDER_ENV_VARIABLE = "LK_LOCK_FOLDER";
const KNOWN_KEYS = ["lockFolder"] as const;
const HOME_PREFIX = "~/";

export interface LkSettings {
  /** Absolute path of the folder that holds this machine's locks. */
  lockFolder: string;
}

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

const requireNonEmptyString = (value: unknown, source: string): string => {
  if (typeof value !== "string" || value === "") {
    return refuseSettings(`${source} key lockFolder must be a non-empty string`);
  }
  return value;
};

const expandHomePrefix = (folder: string): string => {
  if (!folder.startsWith(HOME_PREFIX)) return folder;
  return join(homedir(), folder.slice(HOME_PREFIX.length));
};

export const readLkSettings = (repositoryRoot: string, env: NodeJS.ProcessEnv): LkSettings => {
  const committed = readSettingsFile(join(repositoryRoot, SETTINGS_FILE), SETTINGS_FILE);
  let lockFolder = requireNonEmptyString(committed.lockFolder, SETTINGS_FILE);

  const localPath = join(repositoryRoot, LOCAL_SETTINGS_FILE);
  if (existsSync(localPath)) {
    const local = readSettingsFile(localPath, LOCAL_SETTINGS_FILE);
    if ("lockFolder" in local) {
      lockFolder = requireNonEmptyString(local.lockFolder, LOCAL_SETTINGS_FILE);
    }
  }

  const fromEnv = env[LOCK_FOLDER_ENV_VARIABLE];
  if (fromEnv !== undefined && fromEnv !== "") {
    lockFolder = fromEnv;
  }

  return { lockFolder: expandHomePrefix(lockFolder) };
};
