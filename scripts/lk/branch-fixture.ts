/**
 * A throwaway repository for the tests of the schema lane, the merge check and the open branches:
 * a bare origin, a main checkout cloned from it that holds one migration file, and worktrees on
 * branches cut from it. Git is cut off from this machine's own configuration for as long as the
 * fixture lives, and `dispose` puts that back and deletes the folders.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const FIRST_MIGRATION = "drizzle/0001_init.sql";

const GIT_ENVIRONMENT_NAMES = [
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
] as const;

export interface BranchFixture {
  /** The main checkout, on `main`. */
  main: string;
  git: (cwd: string, ...args: string[]) => string;
  /** Cuts `name` from origin/main into a worktree and returns the worktree's folder. */
  addBranchWorktree: (name: string) => string;
  /** Writes the file, stages it and commits it in the checkout at `cwd`. */
  commitFile: (cwd: string, path: string, content: string) => void;
  /** Commits the file on `main` of the main checkout and pushes it to origin. */
  commitFileToMainAndPush: (path: string, content: string) => void;
  dispose: () => void;
}

const runGit = (cwd: string, args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const isolateGitFromThisMachine = (configHome: string): Map<string, string | undefined> => {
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
  const saved = new Map<string, string | undefined>();
  for (const name of GIT_ENVIRONMENT_NAMES) {
    saved.set(name, process.env[name]);
    process.env[name] = isolated[name];
  }
  return saved;
};

const restoreGitEnvironment = (saved: Map<string, string | undefined>): void => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
};

const writeAndCommit = (cwd: string, path: string, content: string): void => {
  const target = join(cwd, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  runGit(cwd, ["add", path]);
  runGit(cwd, ["commit", "-m", `add ${path}`]);
};

export const createBranchFixture = (): BranchFixture => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lk-branches-")));
  const saved = isolateGitFromThisMachine(root);
  const origin = join(root, "origin.git");
  const main = join(root, "main");
  runGit(root, ["init", "--bare", "--initial-branch=main", origin]);
  runGit(root, ["clone", origin, main]);
  writeAndCommit(main, FIRST_MIGRATION, "create table first;\n");
  runGit(main, ["push", "origin", "main"]);

  return {
    main,
    git: (cwd, ...args) => runGit(cwd, args),
    addBranchWorktree: (name) => {
      const folder = join(root, "worktrees", name);
      runGit(main, ["worktree", "add", "--no-track", "-b", name, folder, "origin/main"]);
      return folder;
    },
    commitFile: writeAndCommit,
    commitFileToMainAndPush: (path, content) => {
      writeAndCommit(main, path, content);
      runGit(main, ["push", "origin", "main"]);
    },
    dispose: () => {
      restoreGitEnvironment(saved);
      rmSync(root, { recursive: true, force: true });
    },
  };
};
