// @vitest-environment node

/**
 * The open branches of a throwaway repository: worktree branches and origin branches, never idle
 * local branches.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createBranchFixture, type BranchFixture } from "./branch-fixture";
import { listOpenBranches } from "./open-branches";

let fixture: BranchFixture;

beforeEach(() => {
  fixture = createBranchFixture();
});

afterEach(() => {
  fixture.dispose();
});

describe("listOpenBranches", () => {
  it("open branches are worktree branches and origin branches, never idle local branches", () => {
    fixture.git(fixture.main, "branch", "idle", "origin/main");
    const folderA = fixture.addBranchWorktree("ws-a");
    fixture.git(fixture.main, "push", "origin", "origin/main:refs/heads/pushed-b");
    const folderC = fixture.addBranchWorktree("ws-c");
    fixture.git(folderC, "push", "origin", "ws-c");

    const open = listOpenBranches(folderA);

    const names = open.map((branch) => branch.name).sort();
    expect(names).toEqual(["pushed-b", "ws-a", "ws-c"]);
    expect(names).not.toContain("idle");
    expect(names).not.toContain("main");

    const refOf = (name: string): string | undefined =>
      open.find((branch) => branch.name === name)?.ref;
    expect(refOf("ws-a")).toBe("refs/heads/ws-a");
    expect(refOf("ws-c")).toBe("refs/heads/ws-c");
    expect(refOf("pushed-b")).toBe("refs/remotes/origin/pushed-b");

    const hereNames = open.filter((branch) => branch.checkedOutHere).map((branch) => branch.name);
    expect(hereNames).toEqual(["ws-a"]);
  });
});
