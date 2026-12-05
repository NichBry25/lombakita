// @vitest-environment node

/**
 * The controller claim, with the process ancestry and the liveness check injected, plus one test
 * that reads the real ancestry of the test process.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  claimController,
  readAncestryWithPs,
  type ClaimResult,
  type ProcessEntry,
} from "./controller-claim";

const SESSION_PID = 200;
const OTHER_PID = 999;

const ANCESTRY_WITH_SESSION: ProcessEntry[] = [
  { pid: 300, command: "zsh" },
  { pid: SESSION_PID, command: "claude --model x" },
  { pid: 100, command: "login" },
];

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "lk-claim-"));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const claimPath = (): string => join(folder, ".work", ".controller.json");

const writeClaimFile = (text: string): void => {
  mkdirSync(join(folder, ".work"), { recursive: true });
  writeFileSync(claimPath(), text);
};

const claimWith = (ancestry: ProcessEntry[], livePids: number[]): ClaimResult =>
  claimController({
    folder,
    currentPid: 400,
    readAncestry: () => ancestry,
    isAlive: (pid) => livePids.includes(pid),
  });

const claimFileOf = (pid: number): string =>
  JSON.stringify({ pid, startedAt: "2026-12-05T01:00:00.000Z", folder });

describe("claimController", () => {
  it("writes the claim of the nearest claude ancestor", () => {
    const result = claimWith(ANCESTRY_WITH_SESSION, []);

    const written = JSON.parse(readFileSync(claimPath(), "utf8")) as Record<string, unknown>;
    expect(written.pid).toBe(SESSION_PID);
    expect(written.folder).toBe(folder);
    expect(typeof written.startedAt).toBe("string");
    expect(result.exitCode).toBe(0);
    expect(result.lines).toEqual([`LK CONTROLLER CLAIM: pid ${SESSION_PID} in ${folder}`]);
  });

  it("refuses a second live controller", () => {
    writeClaimFile(claimFileOf(OTHER_PID));
    const before = readFileSync(claimPath());

    const result = claimWith(ANCESTRY_WITH_SESSION, [OTHER_PID]);

    expect(readFileSync(claimPath()).equals(before)).toBe(true);
    expect(result.exitCode).toBe(1);
    expect(result.lines).toEqual([
      `LK REFUSED: a controller already runs in ${folder} (pid ${OTHER_PID} since 2026-12-05T01:00:00.000Z)`,
    ]);
  });

  it("the same session claims again", () => {
    writeClaimFile(claimFileOf(SESSION_PID));

    const result = claimWith(ANCESTRY_WITH_SESSION, [SESSION_PID]);

    expect(result.exitCode).toBe(0);
    expect(result.lines).toEqual([`LK CONTROLLER CLAIM: pid ${SESSION_PID} in ${folder}`]);
  });

  it("replaces a dead controller's claim", () => {
    writeClaimFile(claimFileOf(OTHER_PID));

    const result = claimWith(ANCESTRY_WITH_SESSION, []);

    expect(result.exitCode).toBe(0);
    expect(result.lines).toEqual([
      `LK STALE CLAIM REPLACED: pid ${OTHER_PID} is not running`,
      `LK CONTROLLER CLAIM: pid ${SESSION_PID} in ${folder}`,
    ]);
    const written = JSON.parse(readFileSync(claimPath(), "utf8")) as Record<string, unknown>;
    expect(written.pid).toBe(SESSION_PID);
  });

  it("refuses with no claude ancestor and with an unreadable claim file", () => {
    const withoutSession = claimWith([{ pid: 300, command: "zsh" }], []);

    expect(withoutSession.exitCode).toBe(1);
    expect(withoutSession.lines).toEqual([
      "LK REFUSED: no Claude session found above this process",
    ]);

    writeClaimFile("not json");
    const unreadable = claimWith(ANCESTRY_WITH_SESSION, []);

    expect(unreadable.exitCode).toBe(1);
    expect(unreadable.lines).toEqual([
      `LK REFUSED: ${claimPath()} cannot be read; remove it by hand after checking no controller runs`,
    ]);
    expect(readFileSync(claimPath(), "utf8")).toBe("not json");
  });
});

if (process.platform === "win32") {
  console.log("SKIPPED the ps reader test: ps does not exist on win32");
}

describe("readAncestryWithPs", () => {
  it.skipIf(process.platform === "win32")("the ps reader finds this test's real ancestors", () => {
    const chain = readAncestryWithPs(process.pid);

    expect(chain.length).toBeGreaterThan(0);
    expect(chain[0]?.pid).toBe(process.ppid);
    expect(chain[0]?.command).not.toBe("");
  });
});
