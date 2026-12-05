// @vitest-environment node

/**
 * The settings reader, run over a throwaway repository root so the committed file and the local
 * file are the ones a real machine would have.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readLkSettings, readMachineSettings } from "./lk-settings";

const COMMITTED_SETTINGS = {
  lockFolder: "~/.lombakita/locks",
  workspaceFolder: "../lombakita-ws",
  maxWorkspaces: 3,
  mainPort: 3000,
  extraPorts: [3001, 3002],
};

const COMMITTED_FILE_TEXT = `${JSON.stringify(COMMITTED_SETTINGS, null, 2)}\n`;

const WRONG_TYPE_CASES: ReadonlyArray<readonly [string, unknown]> = [
  ["workspaceFolder", 5],
  ["workspaceFolder", ""],
  ["maxWorkspaces", "3"],
  ["maxWorkspaces", 0],
  ["mainPort", "3000"],
  ["mainPort", 70000],
  ["extraPorts", 3001],
  ["extraPorts", [3001, "3002"]],
];

const EMPTY_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };

let repositoryRoot: string;

beforeEach(() => {
  repositoryRoot = mkdtempSync(join(tmpdir(), "lk-settings-"));
  writeFileSync(join(repositoryRoot, "lk.settings.json"), COMMITTED_FILE_TEXT);
});

afterEach(() => {
  rmSync(repositoryRoot, { recursive: true, force: true });
});

const writeLocalFile = (content: object): void => {
  writeFileSync(join(repositoryRoot, "lk.settings.local.json"), JSON.stringify(content));
};

const messageOfRefusal = (): string => {
  try {
    readLkSettings(repositoryRoot, EMPTY_ENV);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected the settings to be refused");
};

describe("readLkSettings", () => {
  it("reads the committed lock folder and expands the home prefix", () => {
    const settings = readLkSettings(repositoryRoot, EMPTY_ENV);

    expect(settings.lockFolder).toBe(join(homedir(), ".lombakita", "locks"));
  });

  it("a local file and LK_LOCK_FOLDER override in that order", () => {
    const folderA = join(tmpdir(), "lk-settings-folder-a");
    const folderB = join(tmpdir(), "lk-settings-folder-b");
    writeLocalFile({ lockFolder: folderA });

    expect(readLkSettings(repositoryRoot, EMPTY_ENV).lockFolder).toBe(folderA);
    expect(
      readLkSettings(repositoryRoot, { ...EMPTY_ENV, LK_LOCK_FOLDER: folderB }).lockFolder,
    ).toBe(folderB);
  });

  it("reads the committed workspace defaults and resolves the workspace folder against the root", () => {
    const settings = readLkSettings(repositoryRoot, EMPTY_ENV);

    expect(settings.workspaceFolder).toBe(resolve(repositoryRoot, "../lombakita-ws"));
    expect(settings.maxWorkspaces).toBe(3);
    expect(settings.mainPort).toBe(3000);
    expect(settings.extraPorts).toEqual([3001, 3002]);
  });

  it("a local file overrides each workspace key", () => {
    const absoluteFolder = join(tmpdir(), "lk-settings-workspaces");
    writeLocalFile({ workspaceFolder: absoluteFolder });
    expect(readLkSettings(repositoryRoot, EMPTY_ENV).workspaceFolder).toBe(absoluteFolder);

    writeLocalFile({ workspaceFolder: "sibling-ws" });
    expect(readLkSettings(repositoryRoot, EMPTY_ENV).workspaceFolder).toBe(
      resolve(repositoryRoot, "sibling-ws"),
    );

    writeLocalFile({ maxWorkspaces: 2 });
    expect(readLkSettings(repositoryRoot, EMPTY_ENV).maxWorkspaces).toBe(2);

    writeLocalFile({ mainPort: 4000 });
    expect(readLkSettings(repositoryRoot, EMPTY_ENV).mainPort).toBe(4000);

    writeLocalFile({ extraPorts: [4001] });
    expect(readLkSettings(repositoryRoot, EMPTY_ENV).extraPorts).toEqual([4001]);
  });

  it.each(WRONG_TYPE_CASES)("refuses %s set to %j in the local file", (key, value) => {
    writeLocalFile({ [key]: value });
    const message = messageOfRefusal();

    expect(message.startsWith("LK SETTINGS:")).toBe(true);
    expect(message).toContain("lk.settings.local.json");
    expect(message).toContain(key);
  });

  it("refuses an unknown key and a wrong type", () => {
    writeLocalFile({ port: 3001 });
    const unknownKeyMessage = messageOfRefusal();

    expect(unknownKeyMessage.startsWith("LK SETTINGS:")).toBe(true);
    expect(unknownKeyMessage).toContain("lk.settings.local.json");
    expect(unknownKeyMessage).toContain("port");

    writeLocalFile({ lockFolder: 5 });
    const wrongTypeMessage = messageOfRefusal();

    expect(wrongTypeMessage.startsWith("LK SETTINGS:")).toBe(true);
    expect(wrongTypeMessage).toContain("lockFolder");
  });
});

const git = (cwd: string, ...args: string[]): void => {
  const identity = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid"];
  execFileSync("git", [...identity, ...args], { cwd, stdio: "ignore" });
};

describe("readMachineSettings", () => {
  it("a workspace reads the main checkout's settings", () => {
    const main = join(realpathSync(repositoryRoot), "main");
    const worktree = join(realpathSync(repositoryRoot), "worktree");
    git(repositoryRoot, "init", "--initial-branch=main", main);
    writeFileSync(join(main, "lk.settings.json"), COMMITTED_FILE_TEXT);
    git(main, "add", "lk.settings.json");
    git(main, "commit", "-m", "first commit");
    git(main, "worktree", "add", "-b", "trial-a", worktree);
    const lockFolder = join(tmpdir(), "lk-settings-main-lock-folder");
    writeFileSync(join(main, "lk.settings.local.json"), JSON.stringify({ lockFolder }));

    expect(readMachineSettings(worktree, EMPTY_ENV).lockFolder).toBe(lockFolder);
  });

  it("a folder outside any repository reads its own files", () => {
    expect(readMachineSettings(repositoryRoot, EMPTY_ENV).mainPort).toBe(3000);
  });

  it("a git failure that is not a missing repository is refused", () => {
    const missingBinary = Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" });
    const unknownOption = Object.assign(new Error("Command failed: git rev-parse"), {
      status: 129,
      stderr: "error: unknown option `path-format'\n",
    });

    const failures: ReadonlyArray<readonly [Error, string]> = [
      [missingBinary, "spawn git ENOENT"],
      [unknownOption, "error: unknown option `path-format'"],
    ];

    for (const [failure, gitError] of failures) {
      const runFailingGit = (): string => {
        throw failure;
      };
      let message = "";
      try {
        readMachineSettings(repositoryRoot, EMPTY_ENV, runFailingGit);
      } catch (error) {
        message = (error as Error).message;
      }

      expect(message.startsWith("LK SETTINGS:")).toBe(true);
      expect(message).toContain(gitError);
    }
  });

  it("git saying the folder is not a repository falls back to the folder", () => {
    const notARepository = Object.assign(new Error("Command failed: git rev-parse"), {
      status: 128,
      stderr: "fatal: not a git repository (or any of the parent directories): .git\n",
    });
    const runGitOutsideRepository = (): string => {
      throw notARepository;
    };

    const settings = readMachineSettings(repositoryRoot, EMPTY_ENV, runGitOutsideRepository);

    expect(settings.mainPort).toBe(3000);
  });
});
