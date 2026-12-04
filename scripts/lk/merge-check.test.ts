// @vitest-environment node

/**
 * The merge check, run over throwaway repositories with a bare origin. Each case builds its
 * branches through real git commands and calls the exported check, which fetches origin itself.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createBranchFixture, FIRST_MIGRATION, type BranchFixture } from "./branch-fixture";
import { checkMerge } from "./merge-check";

const NOT_BEHIND_LINE = "LK MERGE CHECK: ws-a is 0 commits behind origin/main";
const CLEAN_LINE = "LK MERGE CHECK CLEAN: no file of ws-a is changed on another open branch";

let fixture: BranchFixture;

beforeEach(() => {
  fixture = createBranchFixture();
});

afterEach(() => {
  fixture.dispose();
});

describe("checkMerge", () => {
  it("names a file another open branch also changed, the branch, and the rerun line", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    const folderB = fixture.addBranchWorktree("ws-b");
    fixture.commitFile(folderA, "src/x.ts", "export const x = 'a';\n");
    fixture.commitFile(folderB, "src/x.ts", "export const x = 'b';\n");
    fixture.git(folderB, "push", "origin", "ws-b");

    const result = checkMerge({ folder: folderA });

    expect(result.exitCode).toBe(0);
    expect(result.lines).toEqual([
      NOT_BEHIND_LINE,
      "LK OVERLAP: src/x.ts also changed on ws-b",
      "LK RERUN: npx vitest related --run src/x.ts",
    ]);
  });

  it("a change that reached main by squash merge is not an overlap", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    const folderB = fixture.addBranchWorktree("ws-b");
    fixture.commitFile(folderB, "src/y.ts", "export const y = 1;\n");
    fixture.commitFileToMainAndPush("src/y.ts", "export const y = 1;\n");
    fixture.commitFile(folderA, "src/y.ts", "export const y = 1;\n");

    const result = checkMerge({ folder: folderA });

    const namesWsB = result.lines.filter(
      (line) => line.includes("src/y.ts") && line.includes("ws-b"),
    );
    expect(namesWsB).toEqual([]);
    expect(result.lines.at(-1)).toBe(CLEAN_LINE);
  });

  it("a squash-merged change that main later changed again is not an overlap", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    const folderB = fixture.addBranchWorktree("ws-b");
    fixture.commitFile(folderB, "notes-b.txt", "work in progress\n");
    fixture.commitFile(folderB, "p.json", '{ "version": 1 }\n');
    fixture.git(folderB, "push", "origin", "ws-b");
    fixture.commitFileToMainAndPush("p.json", '{ "version": 1 }\n');
    fixture.commitFileToMainAndPush("p.json", '{ "version": 2 }\n');
    fixture.commitFile(folderA, "p.json", '{ "version": 3 }\n');

    const result = checkMerge({ folder: folderA });

    const namesWsB = result.lines.filter((line) => line.includes("ws-b"));
    expect(namesWsB).toEqual([]);
    expect(result.lines.at(-1)).toBe(CLEAN_LINE);
  });

  it("reports how far behind main the branch is", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    fixture.commitFileToMainAndPush("src/m1.ts", "export {};\n");
    fixture.commitFileToMainAndPush("src/m2.ts", "export {};\n");

    const result = checkMerge({ folder: folderA });

    expect(result.exitCode).toBe(0);
    expect(result.lines[0]).toBe(
      "LK MERGE CHECK: ws-a is 2 commits behind origin/main; merge it into the branch before the pull request",
    );
  });

  it("says commit, not commits, for one commit behind", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    fixture.commitFileToMainAndPush("src/m1.ts", "export {};\n");

    const result = checkMerge({ folder: folderA });

    expect(result.lines[0]).toBe(
      "LK MERGE CHECK: ws-a is 1 commit behind origin/main; merge it into the branch before the pull request",
    );
  });

  it("leaves a file this branch deleted out of the rerun line", () => {
    fixture.commitFileToMainAndPush("src/gone.ts", "export const gone = 1;\n");
    fixture.commitFileToMainAndPush("src/kept.ts", "export const kept = 1;\n");
    const folderA = fixture.addBranchWorktree("ws-a");
    const folderB = fixture.addBranchWorktree("ws-b");
    fixture.git(folderA, "rm", "src/gone.ts");
    fixture.git(folderA, "commit", "-m", "delete src/gone.ts");
    fixture.commitFile(folderA, "src/kept.ts", "export const kept = 'a';\n");
    fixture.commitFile(folderB, "src/gone.ts", "export const gone = 'b';\n");
    fixture.commitFile(folderB, "src/kept.ts", "export const kept = 'b';\n");
    fixture.git(folderB, "push", "origin", "ws-b");

    const result = checkMerge({ folder: folderA });

    expect(result.lines).toEqual([
      NOT_BEHIND_LINE,
      "LK OVERLAP: src/gone.ts also changed on ws-b",
      "LK OVERLAP: src/kept.ts also changed on ws-b",
      "LK RERUN: npx vitest related --run src/kept.ts",
    ]);
  });

  it("refuses a dirty working tree", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    const originFolder = fixture.git(fixture.main, "remote", "get-url", "origin");
    fixture.git(originFolder, "branch", "late", "main");
    writeFileSync(join(folderA, FIRST_MIGRATION), "an edit that is not committed\n");

    const result = checkMerge({ folder: folderA });

    const fetchedRefs = fixture.git(folderA, "for-each-ref", "refs/remotes/origin/late");
    expect(fetchedRefs).toBe("");
    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([
      `LK REFUSED: commit or undo the changes in ${folderA} before the merge check`,
    ]);
  });

  it("clean when nothing overlaps", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    const folderB = fixture.addBranchWorktree("ws-b");
    fixture.commitFile(folderA, "src/only-a.ts", "export {};\n");
    fixture.commitFile(folderB, "src/only-b.ts", "export {};\n");

    const result = checkMerge({ folder: folderA });

    expect(result).toEqual({ exitCode: 0, lines: [NOT_BEHIND_LINE, CLEAN_LINE] });
  });
});
