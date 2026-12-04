// @vitest-environment node

/**
 * The workspace command, run against repositories built in temporary folders: a bare repository as
 * origin and a main checkout cloned from it. Nothing touches the network or this repository.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { readLkSettings, type LkSettings } from "./lk-settings";
import { checkMerge } from "./merge-check";
import { readPortOfThisWorkspace } from "./workspace-dev";
import {
  checkWorkspace,
  listWorkspaces,
  newWorkspace,
  removeWorkspace,
  type WorkspaceResult,
} from "./workspace";

const GIT_ENVIRONMENT_NAMES = [
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
] as const;

const IGNORED_PATHS = [
  "/docs",
  "/.claude",
  "/CLAUDE.md",
  "/AGENTS.md",
  ".env*",
  "/.lk-workspace.json",
  "/lk.settings.local.json",
  "/.work/",
  "/node_modules",
  "/.next",
  "/.handoff/",
  "/out/",
  "/next-env.d.ts",
  "*.tsbuildinfo",
  ".DS_Store",
];

const SECRET_TEXT = "fixture-secret";

const EMPTY_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };

interface Fixture {
  root: string;
  main: string;
  workspaceFolder: string;
  settings: LkSettings;
  installedFolders: string[];
  install: (folder: string) => void;
}

const savedEnvironment = new Map<string, string | undefined>();
let configHome: string;
let fixture: Fixture;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const sha256OfFile = (path: string): string =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

const isolateGitFromThisMachine = (): void => {
  configHome = realpathSync(mkdtempSync(join(tmpdir(), "lk-workspace-gitconfig-")));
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

const writeDocsFolder = (main: string): void => {
  mkdirSync(join(main, "docs", ".claude"), { recursive: true });
  writeFileSync(join(main, "docs", "CLAUDE.md"), "rules\n");
  writeFileSync(join(main, "docs", "AGENTS.md"), "agents\n");
  writeFileSync(join(main, "docs", ".claude", "settings.json"), "{}\n");
  symlinkSync("docs/.claude", join(main, ".claude"));
  symlinkSync("docs/CLAUDE.md", join(main, "CLAUDE.md"));
  symlinkSync("docs/AGENTS.md", join(main, "AGENTS.md"));
  writeFileSync(join(main, ".env.local"), SECRET_TEXT);
};

const commitFirstFiles = (main: string, workspaceFolder: string): void => {
  writeFileSync(join(main, "README.md"), "fixture\n");
  writeFileSync(join(main, ".gitignore"), `${IGNORED_PATHS.join("\n")}\n`);
  const settingsFile = {
    lockFolder: "~/.lombakita/locks",
    workspaceFolder,
    maxWorkspaces: 3,
    mainPort: 3000,
    extraPorts: [3001, 3002],
  };
  writeFileSync(join(main, "lk.settings.json"), JSON.stringify(settingsFile));
  git(main, "add", "README.md", ".gitignore", "lk.settings.json");
  git(main, "commit", "-m", "first commit");
  git(main, "push", "origin", "main");
};

const buildFixture = (): Fixture => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lk-workspace-")));
  const origin = join(root, "origin.git");
  const main = join(root, "main");
  const workspaceFolder = join(root, "workspaces");
  git(root, "init", "--bare", "--initial-branch=main", origin);
  git(root, "clone", origin, main);
  commitFirstFiles(main, workspaceFolder);
  writeDocsFolder(main);
  const installedFolders: string[] = [];
  const install = (folder: string): void => {
    installedFolders.push(folder);
  };
  return {
    root,
    main,
    workspaceFolder,
    settings: readLkSettings(main, EMPTY_ENV),
    installedFolders,
    install,
  };
};

const makeWorkspace = (name: string): WorkspaceResult =>
  newWorkspace({
    mainRoot: fixture.main,
    settings: fixture.settings,
    name,
    install: fixture.install,
  });

const removeFromMain = (name: string): WorkspaceResult =>
  removeWorkspace({
    mainRoot: fixture.main,
    settings: fixture.settings,
    name,
    currentFolder: fixture.main,
  });

const folderOf = (name: string): string => join(fixture.workspaceFolder, name);

const lastLineOf = (result: WorkspaceResult): string => result.lines[result.lines.length - 1] ?? "";

const branchNames = (): string[] =>
  git(fixture.main, "branch", "--format=%(refname:short)").split("\n").sort();

const worktreeListing = (): string => git(fixture.main, "worktree", "list", "--porcelain");

const expectRefused = (result: WorkspaceResult, line: string): void => {
  expect(result.exitCode).toBe(1);
  expect(result.lines).toEqual([`LK REFUSED: ${line}`]);
};

const expectLinksAndRecordStillThere = (folder: string): void => {
  for (const path of ["docs", ".claude", "CLAUDE.md", "AGENTS.md", ".env.local"]) {
    expect(lstatSync(join(folder, path)).isSymbolicLink(), path).toBe(true);
  }
  expect(existsSync(join(folder, ".lk-workspace.json"))).toBe(true);
};

const commitInWorkspace = (name: string, fileName: string): void => {
  const folder = folderOf(name);
  writeFileSync(join(folder, fileName), `${fileName}\n`);
  git(folder, "add", fileName);
  git(folder, "commit", "-m", `add ${fileName}`);
};

beforeAll(isolateGitFromThisMachine);
afterAll(restoreGitEnvironment);

beforeEach(() => {
  fixture = buildFixture();
});

afterEach(() => {
  rmSync(fixture.root, { recursive: true, force: true });
});

describe("new", () => {
  it("new makes a linked worktree on its own branch and port", () => {
    const result = makeWorkspace("trial-a");
    const folder = folderOf("trial-a");

    expect(result.exitCode).toBe(0);
    expect(worktreeListing()).toContain(`worktree ${folder}\n`);
    expect(worktreeListing()).toContain("branch refs/heads/trial-a");

    const expectedLinks: Record<string, string> = {
      docs: join(fixture.main, "docs"),
      ".claude": "docs/.claude",
      "CLAUDE.md": "docs/CLAUDE.md",
      "AGENTS.md": "docs/AGENTS.md",
      ".env.local": join(fixture.main, ".env.local"),
    };
    for (const [path, target] of Object.entries(expectedLinks)) {
      expect(lstatSync(join(folder, path)).isSymbolicLink()).toBe(true);
      expect(readlinkSync(join(folder, path))).toBe(target);
    }

    const url = "http://localhost:3001";
    expect(readFileSync(join(folder, ".env.development.local"), "utf8")).toBe(
      `APP_BASE_URL=${url}\nAUTH_URL=${url}\nNEXT_PUBLIC_APP_URL=${url}\nNEXTAUTH_URL=${url}\n`,
    );
    const record: unknown = JSON.parse(readFileSync(join(folder, ".lk-workspace.json"), "utf8"));
    expect(record).toEqual({ name: "trial-a", port: 3001, mainCheckout: fixture.main });

    expect(readFileSync(join(fixture.main, ".git", "info", "exclude"), "utf8")).toContain(
      "\n/.lk-workspace.json\n",
    );
    expect(fixture.installedFolders).toEqual([folder]);
    expect(lastLineOf(result)).toBe(
      `LK WORKSPACE READY: trial-a at ${folder} on branch trial-a, port 3001`,
    );
  });

  it("new refuses a bad name, a taken name and a full machine", () => {
    const branchesBefore = branchNames();

    expectRefused(
      makeWorkspace("Trial1"),
      "workspace name Trial1 must be lowercase words joined by hyphens",
    );
    expect(existsSync(folderOf("Trial1"))).toBe(false);
    expect(branchNames()).toEqual(branchesBefore);

    expect(makeWorkspace("trial-a").exitCode).toBe(0);
    const taken = makeWorkspace("trial-a");
    expect(taken.exitCode).toBe(1);
    expect(taken.lines).toEqual([`LK REFUSED: folder ${folderOf("trial-a")} already exists`]);
    expect(branchNames()).toEqual([...branchesBefore, "trial-a"].sort());

    expect(makeWorkspace("trial-b").exitCode).toBe(0);
    const full = makeWorkspace("trial-c");
    expect(existsSync(folderOf("trial-c"))).toBe(false);
    expect(branchNames()).not.toContain("trial-c");
    expectRefused(full, "3 workspaces exist and the limit is 3");
  });

  it("new refuses a full machine even when a port is still free", () => {
    const localSettings = { extraPorts: [3001, 3002, 3003] };
    writeFileSync(join(fixture.main, "lk.settings.local.json"), JSON.stringify(localSettings));
    fixture.settings = readLkSettings(fixture.main, EMPTY_ENV);
    makeWorkspace("trial-a");
    makeWorkspace("trial-b");

    const third = makeWorkspace("trial-c");

    expect(existsSync(folderOf("trial-c"))).toBe(false);
    expect(branchNames()).not.toContain("trial-c");
    expectRefused(third, "3 workspaces exist and the limit is 3");
  });

  it("new refuses a name whose branch already exists locally or on origin", () => {
    git(fixture.main, "branch", "local-only");
    expectRefused(makeWorkspace("local-only"), "branch local-only already exists");
    expect(existsSync(folderOf("local-only"))).toBe(false);

    git(fixture.main, "push", "origin", "main:refs/heads/remote-only");
    expectRefused(makeWorkspace("remote-only"), "branch origin/remote-only already exists");
    expect(existsSync(folderOf("remote-only"))).toBe(false);
    expect(branchNames()).not.toContain("remote-only");
  });

  it("new picks the next free port and refuses when none is free", () => {
    writeFileSync(
      join(fixture.main, "lk.settings.local.json"),
      JSON.stringify({ extraPorts: [3001] }),
    );
    fixture.settings = readLkSettings(fixture.main, EMPTY_ENV);

    const first = makeWorkspace("trial-a");
    expect(lastLineOf(first)).toContain("port 3001");

    const second = makeWorkspace("trial-b");
    expectRefused(second, "no free port in 3001");
    expect(existsSync(folderOf("trial-b"))).toBe(false);
    expect(branchNames()).not.toContain("trial-b");
  });

  it("a branch without the ignore line still reads clean", () => {
    const withoutRecordLine = IGNORED_PATHS.filter((line) => line !== "/.lk-workspace.json");
    writeFileSync(join(fixture.main, ".gitignore"), `${withoutRecordLine.join("\n")}\n`);
    git(fixture.main, "add", ".gitignore");
    git(fixture.main, "commit", "-m", "drop the record ignore line");
    git(fixture.main, "push", "origin", "main");

    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");

    const listed = listWorkspaces({ mainRoot: fixture.main, settings: fixture.settings });
    expect(listed.lines[1]).toBe(["trial-a", "trial-a", folder, "3001", "clean"].join("\t"));
    const mergeCheck = checkMerge({ folder });
    expect(mergeCheck.exitCode).toBe(0);
    expect(removeFromMain("trial-a").exitCode).toBe(0);
  });

  it("a failed install leaves the workspace and deletes nothing", () => {
    const failing = newWorkspace({
      mainRoot: fixture.main,
      settings: fixture.settings,
      name: "trial-a",
      install: () => {
        throw new Error("npm ci ended with status 1");
      },
    });

    expectRefused(failing, `install failed in ${folderOf("trial-a")}`);
    expect(existsSync(folderOf("trial-a"))).toBe(true);
    expect(branchNames()).toContain("trial-a");
  });
});

describe("check", () => {
  it("check passes in a new workspace and names each broken link", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");

    expect(checkWorkspace({ folder })).toEqual({
      exitCode: 0,
      lines: ["LK WORKSPACE OK: trial-a"],
    });
    expect(checkWorkspace({ folder: fixture.main })).toEqual({
      exitCode: 0,
      lines: ["LK WORKSPACE OK: main"],
    });

    unlinkSync(join(folder, "docs"));
    const withoutDocs = checkWorkspace({ folder });
    expect(withoutDocs.exitCode).toBe(1);
    expect(withoutDocs.lines).toContain("LK REFUSED: missing or broken link docs");

    renameSync(join(fixture.main, ".env.local"), join(fixture.main, ".env.local.moved"));
    makeWorkspace("trial-b");
    const withoutSecrets = checkWorkspace({ folder: folderOf("trial-b") });
    expect(withoutSecrets).toEqual({
      exitCode: 1,
      lines: ["LK REFUSED: missing or broken link .env.local"],
    });
  });

  it("check refuses an extra workspace that has no record file", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    unlinkSync(join(folder, ".lk-workspace.json"));

    expect(checkWorkspace({ folder })).toEqual({
      exitCode: 1,
      lines: ["LK REFUSED: missing or broken link .lk-workspace.json"],
    });
  });

  it("lk:dev reads the port of a workspace and refuses one without a record", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");

    expect(readPortOfThisWorkspace(fixture.main)).toBe(3000);
    expect(readPortOfThisWorkspace(folder)).toBe(3001);

    unlinkSync(join(folder, ".lk-workspace.json"));
    expect(() => readPortOfThisWorkspace(folder)).toThrow(
      "LK REFUSED: no .lk-workspace.json in this workspace, so its port is unknown",
    );
  });

  it("check names a record that cannot be parsed", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    writeFileSync(join(folder, ".lk-workspace.json"), JSON.stringify({ name: "trial-a" }));

    expect(checkWorkspace({ folder })).toEqual({
      exitCode: 1,
      lines: ["LK REFUSED: missing or broken link .lk-workspace.json"],
    });
  });
});

describe("remove", () => {
  it("remove refuses uncommitted work, files in .work and unpushed commits", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");

    writeFileSync(join(folder, "README.md"), "edited\n");
    const dirty = removeFromMain("trial-a");
    expect(existsSync(folder)).toBe(true);
    expect(readFileSync(join(folder, "README.md"), "utf8")).toBe("edited\n");
    expect(lstatSync(join(folder, "docs")).isSymbolicLink()).toBe(true);
    expectRefused(dirty, "trial-a holds files that are not committed: README.md");
    writeFileSync(join(folder, "README.md"), "fixture\n");

    const noteFolder = join(folder, ".work", "x");
    mkdirSync(noteFolder, { recursive: true });
    writeFileSync(join(noteFolder, "note.md"), "keep me\n");
    const withNotes = removeFromMain("trial-a");
    expect(existsSync(join(noteFolder, "note.md"))).toBe(true);
    expectRefused(withNotes, "trial-a holds files that are not committed: .work/x/note.md");
    unlinkSync(join(noteFolder, "note.md"));

    commitInWorkspace("trial-a", "unpushed.txt");
    const unpushed = removeFromMain("trial-a");
    expect(existsSync(folder)).toBe(true);
    expect(existsSync(join(folder, "unpushed.txt"))).toBe(true);
    expectLinksAndRecordStillThere(folder);
    expectRefused(unpushed, "branch trial-a has commits that are not on origin");
  });

  it("remove refuses an untracked file hidden by the git config", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    git(folder, "config", "status.showUntrackedFiles", "no");
    writeFileSync(join(folder, "a.ts"), "export {};\n");

    const refused = removeFromMain("trial-a");

    expect(existsSync(folder)).toBe(true);
    expect(existsSync(join(folder, "a.ts"))).toBe(true);
    expectRefused(refused, "trial-a holds files that are not committed: a.ts");
  });

  it("remove refuses ignored local work", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    mkdirSync(join(folder, ".handoff"));
    mkdirSync(join(folder, "out"));
    writeFileSync(join(folder, ".handoff", "notes.md"), "keep me\n");
    writeFileSync(join(folder, "out", "x.txt"), "keep me too\n");

    const refused = removeFromMain("trial-a");

    expect(existsSync(join(folder, ".handoff", "notes.md"))).toBe(true);
    expect(existsSync(join(folder, "out", "x.txt"))).toBe(true);
    expectRefused(
      refused,
      "trial-a holds files that are not committed: .handoff/notes.md, out/x.txt",
    );
  });

  it("remove refuses a changed port file", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    const portFile = join(folder, ".env.development.local");
    writeFileSync(portFile, `${readFileSync(portFile, "utf8")}MY_OWN_SETTING=1\n`);

    const refused = removeFromMain("trial-a");

    expect(existsSync(portFile)).toBe(true);
    expectRefused(refused, "trial-a holds files that are not committed: .env.development.local");
  });

  it("remove deletes a clean workspace with installed packages", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    mkdirSync(join(folder, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(folder, "node_modules", "pkg", "index.js"), "module.exports = 1;\n");
    mkdirSync(join(folder, ".next"));
    writeFileSync(join(folder, ".next", "build-id"), "abc\n");

    const result = removeFromMain("trial-a");

    expect(result).toEqual({
      exitCode: 0,
      lines: ["LK WORKSPACE REMOVED: trial-a; branch trial-a kept"],
    });
    expect(existsSync(folder)).toBe(false);
  });

  it("remove deletes regenerated build files", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    writeFileSync(join(folder, "next-env.d.ts"), '/// <reference types="next" />\n');
    writeFileSync(join(folder, "tsconfig.tsbuildinfo"), "{}\n");
    writeFileSync(join(folder, ".DS_Store"), "x");

    const result = removeFromMain("trial-a");

    expect(result).toEqual({
      exitCode: 0,
      lines: ["LK WORKSPACE REMOVED: trial-a; branch trial-a kept"],
    });
    expect(existsSync(folder)).toBe(false);
  });

  it("remove refuses a detached HEAD with a commit", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    git(folder, "push", "origin", "trial-a");
    git(folder, "switch", "--detach");
    commitInWorkspace("trial-a", "detached.txt");
    const detachedCommit = git(folder, "rev-parse", "HEAD");

    const refused = removeFromMain("trial-a");

    expect(existsSync(folder)).toBe(true);
    expect(git(folder, "cat-file", "-t", detachedCommit)).toBe("commit");
    expect(existsSync(join(folder, "detached.txt"))).toBe(true);
    expectLinksAndRecordStillThere(folder);
    expectRefused(refused, "trial-a has a detached HEAD checked out, not branch trial-a");
  });

  it("remove refuses a switched branch", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    git(folder, "switch", "-c", "other");
    commitInWorkspace("trial-a", "other.txt");

    const refused = removeFromMain("trial-a");

    expect(existsSync(folder)).toBe(true);
    expect(existsSync(join(folder, "other.txt"))).toBe(true);
    expectLinksAndRecordStillThere(folder);
    expectRefused(refused, "trial-a has other checked out, not branch trial-a");
  });

  it("a failed git remove restores the links and the record", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    const recordBefore = readFileSync(join(folder, ".lk-workspace.json"), "utf8");
    const portFileBefore = readFileSync(join(folder, ".env.development.local"), "utf8");
    const targetsBefore = Object.fromEntries(
      ["docs", ".claude", "CLAUDE.md", "AGENTS.md", ".env.local"].map((path) => [
        path,
        readlinkSync(join(folder, path)),
      ]),
    );
    git(fixture.main, "worktree", "lock", folder);

    try {
      const refused = removeFromMain("trial-a");

      expect(refused.exitCode).toBe(1);
      expect(refused.lines).toHaveLength(1);
      expect(refused.lines[0]).toMatch(
        /^LK REFUSED: git worktree remove failed: .+; the links and the record are restored$/,
      );
      for (const [path, target] of Object.entries(targetsBefore)) {
        expect(lstatSync(join(folder, path)).isSymbolicLink()).toBe(true);
        expect(readlinkSync(join(folder, path))).toBe(target);
      }
      expect(readFileSync(join(folder, ".lk-workspace.json"), "utf8")).toBe(recordBefore);
      expect(readFileSync(join(folder, ".env.development.local"), "utf8")).toBe(portFileBefore);
    } finally {
      git(fixture.main, "worktree", "unlock", folder);
    }
  });

  it("a failed git remove that left no folder restores nothing", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    const gitRemovesFolderThenFails = (): string => {
      rmSync(folder, { recursive: true, force: true });
      throw Object.assign(new Error("fatal: remove stopped half way\nsecond line"), {
        stderr: "fatal: remove stopped half way\nsecond line\n",
      });
    };

    const refused = removeWorkspace({
      mainRoot: fixture.main,
      settings: fixture.settings,
      name: "trial-a",
      currentFolder: fixture.main,
      gitRunner: gitRemovesFolderThenFails,
    });

    expectRefused(
      refused,
      "git worktree remove failed: fatal: remove stopped half way; the folder is gone, so nothing was restored",
    );
    expect(existsSync(folder)).toBe(false);
  });

  it("remove deletes the worktree and never what its links point at", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    commitInWorkspace("trial-a", "pushed.txt");
    git(folder, "push", "origin", "trial-a");

    const watched = [
      join(fixture.main, "docs", "CLAUDE.md"),
      join(fixture.main, "docs", ".claude", "settings.json"),
      join(fixture.main, ".env.local"),
    ];
    const hashesBefore = watched.map(sha256OfFile);

    const result = removeFromMain("trial-a");

    expect(result).toEqual({
      exitCode: 0,
      lines: ["LK WORKSPACE REMOVED: trial-a; branch trial-a kept"],
    });
    expect(existsSync(folder)).toBe(false);
    expect(branchNames()).toContain("trial-a");
    expect(worktreeListing()).not.toContain("trial-a");
    expect(watched.map(sha256OfFile)).toEqual(hashesBefore);
    expect(readFileSync(join(fixture.main, ".env.local"), "utf8")).toBe(SECRET_TEXT);
  });

  it("remove leaves a link position that holds a real file alone", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    unlinkSync(join(folder, ".env.local"));
    writeFileSync(join(folder, ".env.local"), "a copy of the secrets");

    expectRefused(removeFromMain("trial-a"), ".env.local in trial-a is not a symbolic link");
    expect(readFileSync(join(folder, ".env.local"), "utf8")).toBe("a copy of the secrets");
    expect(lstatSync(join(folder, "docs")).isSymbolicLink()).toBe(true);
  });

  it("remove refuses main, an unknown name and the folder it runs in", () => {
    expectRefused(removeFromMain("main"), "main is the main checkout and is never removed");
    expectRefused(removeFromMain("nope"), "nope is not an extra workspace");

    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");
    mkdirSync(join(folder, "sub"));
    const inside = removeWorkspace({
      mainRoot: fixture.main,
      settings: fixture.settings,
      name: "trial-a",
      currentFolder: join(folder, "sub"),
    });
    expectRefused(inside, "the current folder is inside trial-a");
    expect(existsSync(folder)).toBe(true);
  });
});

describe("list", () => {
  it("list names main and each workspace with branch, port and state", () => {
    makeWorkspace("trial-a");
    const folder = folderOf("trial-a");

    const clean = listWorkspaces({ mainRoot: fixture.main, settings: fixture.settings });
    expect(clean.exitCode).toBe(0);
    expect(clean.lines).toEqual([
      ["main", "main", fixture.main, "3000", "clean"].join("\t"),
      ["trial-a", "trial-a", folder, "3001", "clean"].join("\t"),
    ]);

    writeFileSync(join(folder, "README.md"), "edited\n");
    const dirty = listWorkspaces({ mainRoot: fixture.main, settings: fixture.settings });
    expect(dirty.lines[1]).toBe(["trial-a", "trial-a", folder, "3001", "dirty"].join("\t"));
  });
});
