// @vitest-environment node

/**
 * The settings reader, run over a throwaway repository root so the committed file and the local
 * file are the ones a real machine would have.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readLkSettings } from "./lk-settings";

const COMMITTED_FILE_TEXT = `${JSON.stringify({ lockFolder: "~/.lombakita/locks" }, null, 2)}\n`;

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
