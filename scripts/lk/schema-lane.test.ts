// @vitest-environment node

/**
 * The schema lane, run over throwaway repositories with a bare origin. Each case builds its
 * branches through real git commands and calls the exported check, which fetches origin itself.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createBranchFixture, type BranchFixture } from "./branch-fixture";
import { checkSchemaLane } from "./schema-lane";

const NEW_MIGRATION = "drizzle/0002_a.sql";

let fixture: BranchFixture;

beforeEach(() => {
  fixture = createBranchFixture();
});

afterEach(() => {
  fixture.dispose();
});

const committerDateOfLastCommit = (cwd: string): string =>
  fixture.git(cwd, "log", "-1", "--format=%cI");

describe("checkSchemaLane", () => {
  it("free when no open branch adds a migration", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    fixture.commitFile(folderA, "src/x.ts", "export {};\n");

    const result = checkSchemaLane({ folder: fixture.main });

    expect(result).toEqual({ exitCode: 0, lines: ["LK SCHEMA LANE FREE"] });
  });

  it("held by another branch, refused with its name, date and file", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    fixture.commitFile(folderA, NEW_MIGRATION, "create table a;\n");
    const date = committerDateOfLastCommit(folderA);

    const result = checkSchemaLane({ folder: fixture.main });

    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([
      `LK REFUSED: schema lane held by ws-a since ${date}: ${NEW_MIGRATION}`,
    ]);
  });

  it("held by this branch only", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    fixture.commitFile(folderA, NEW_MIGRATION, "create table a;\n");
    const date = committerDateOfLastCommit(folderA);

    const result = checkSchemaLane({ folder: folderA });

    expect(result.exitCode).toBe(0);
    expect(result.lines).toEqual([`LK SCHEMA LANE HELD BY THIS BRANCH: ws-a since ${date}`]);
  });

  it("an idle local branch with a migration holds nothing", () => {
    const folderIdle = fixture.addBranchWorktree("idle");
    fixture.commitFile(folderIdle, "drizzle/0009_old.sql", "create table old;\n");
    fixture.git(fixture.main, "worktree", "remove", folderIdle);

    const result = checkSchemaLane({ folder: fixture.main });

    expect(result).toEqual({ exitCode: 0, lines: ["LK SCHEMA LANE FREE"] });
  });

  it("the lane frees itself once the migration is on main", () => {
    const folderA = fixture.addBranchWorktree("ws-a");
    fixture.commitFile(folderA, NEW_MIGRATION, "create table a;\n");
    const heldResult = checkSchemaLane({ folder: fixture.main });
    expect(heldResult.exitCode).toBe(1);

    fixture.commitFileToMainAndPush(NEW_MIGRATION, "create table a;\n");
    const result = checkSchemaLane({ folder: fixture.main });

    expect(fixture.git(fixture.main, "branch", "--list", "ws-a")).toContain("ws-a");
    expect(result).toEqual({ exitCode: 0, lines: ["LK SCHEMA LANE FREE"] });
  });
});
