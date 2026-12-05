// @vitest-environment node

/**
 * The protected snapshot inside a linked worktree, where `.git` is a file and the config and the
 * hooks live in the main repository. The repositories are built with git in temporary folders.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { diffSnapshots, snapshotProtectedPaths, type SnapshotEntry } from "./protected-snapshot";

const PROTECTED_SET = [".git/config", ".git/hooks/"];
const PERMISSION_BITS = 0o7777;
const GIT_ENVIRONMENT_NAMES = [
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
] as const;

const savedEnvironment = new Map<string, string | undefined>();
let configHome: string;
let root: string;
let mainRepository: string;
let worktreeFolder: string;

const git = (cwd: string, ...args: string[]): void => {
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
};

const sha256Of = (path: string): string =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

const isolateGitFromThisMachine = (): void => {
  configHome = realpathSync(mkdtempSync(join(tmpdir(), "lk-snapshot-gitconfig-")));
  const emptyConfig = join(configHome, "gitconfig");
  writeFileSync(emptyConfig, "");
  const isolated: Record<(typeof GIT_ENVIRONMENT_NAMES)[number], string> = {
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  };
  for (const name of GIT_ENVIRONMENT_NAMES) {
    savedEnvironment.set(name, process.env[name]);
    process.env[name] = isolated[name];
  }
};

const restoreGitEnvironment = (): void => {
  for (const name of GIT_ENVIRONMENT_NAMES) {
    const saved = savedEnvironment.get(name);
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
  rmSync(configHome, { recursive: true, force: true });
};

const entryOfRealPath = (path: string, absolute: string): SnapshotEntry => {
  const stats = lstatSync(absolute);
  const mode = stats.mode & PERMISSION_BITS;
  if (stats.isDirectory()) return { path, kind: "folder", mode };
  return { path, kind: "file", mode, sha256: sha256Of(absolute) };
};

const expectedEntriesOf = (repository: string): SnapshotEntry[] => {
  const gitFolder = join(repository, ".git");
  const hooksFolder = join(gitFolder, "hooks");
  const hookEntries = readdirSync(hooksFolder)
    .sort()
    .map((name) => entryOfRealPath(`.git/hooks/${name}`, join(hooksFolder, name)));
  return [
    entryOfRealPath(".git", gitFolder),
    entryOfRealPath(".git/config", join(gitFolder, "config")),
    entryOfRealPath(".git/hooks/", hooksFolder),
    ...hookEntries,
  ];
};

const entryAtPath = (entries: SnapshotEntry[], path: string): SnapshotEntry | undefined =>
  entries.find((entry) => entry.path === path);

beforeAll(isolateGitFromThisMachine);
afterAll(restoreGitEnvironment);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "lk-snapshot-")));
  mainRepository = join(root, "main");
  worktreeFolder = join(root, "linked");
  git(root, "init", "--initial-branch=main", mainRepository);
  writeFileSync(join(mainRepository, "README.md"), "fixture\n");
  git(mainRepository, "add", "README.md");
  git(mainRepository, "commit", "-m", "first commit");
  writeFileSync(join(mainRepository, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 0\n");
  git(mainRepository, "worktree", "add", "-b", "linked", worktreeFolder);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("snapshotProtectedPaths in a linked worktree", () => {
  it("a worktree's .git/config and hooks are read from the common folder", () => {
    const before = snapshotProtectedPaths(worktreeFolder, PROTECTED_SET);

    const gitEntry = entryAtPath(before, ".git");
    expect(gitEntry?.kind).toBe("file");

    const configEntry = entryAtPath(before, ".git/config");
    expect(configEntry?.kind).toBe("file");
    expect(configEntry?.sha256).toBe(sha256Of(join(mainRepository, ".git", "config")));

    const hookEntry = entryAtPath(before, ".git/hooks/pre-commit");
    expect(hookEntry?.kind).toBe("file");
    expect(hookEntry?.sha256).toBe(sha256Of(join(mainRepository, ".git", "hooks", "pre-commit")));

    appendFileSync(join(mainRepository, ".git", "config"), "[lk]\n\tchanged = true\n");
    const after = snapshotProtectedPaths(worktreeFolder, PROTECTED_SET);

    expect(diffSnapshots(before, after)).toEqual([
      { path: ".git/config", change: "changed", kind: "file" },
    ]);
  });
});

describe("snapshotProtectedPaths in a repository whose .git is a folder", () => {
  it("a repository whose .git is a folder reads as before", () => {
    const entries = snapshotProtectedPaths(mainRepository, PROTECTED_SET);

    expect(entries).toEqual(expectedEntriesOf(mainRepository));
  });
});
