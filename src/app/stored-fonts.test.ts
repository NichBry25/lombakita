// @vitest-environment node

import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sourceFilesUnderSrc = (): string[] =>
  readdirSync(resolve(process.cwd(), "src"), { encoding: "utf8", recursive: true })
    .filter((relative) => /\.tsx?$/.test(relative) && !/\.test\.tsx?$/.test(relative))
    .map((relative) => `src/${relative}`);

const readProjectFile = (projectPath: string): string =>
  readFileSync(resolve(process.cwd(), projectPath), "utf8");

const sha256Of = (projectPath: string): string =>
  createHash("sha256")
    .update(readFileSync(resolve(process.cwd(), projectPath)))
    .digest("hex");

describe("the stored fonts", () => {
  it("are asked of Google by no source file", () => {
    const sourceFiles = sourceFilesUnderSrc();

    const askingFiles = sourceFiles.filter((file) =>
      readProjectFile(file).includes("next/font/google"),
    );

    expect(sourceFiles.length).toBeGreaterThan(100);
    expect(askingFiles).toEqual([]);
  });

  it.each([
    ["dm-sans-latin.woff2", "468d56b6b25b05b70190b6c233d773f6f1770e8579827ce022a57f03fa8002fb"],
    ["dm-sans-latin-ext.woff2", "219b02c7d8884817d3d6ad4c8771f2c000ce4c5669a67ef4e2e5617ffa25c4cc"],
    ["young-serif-latin.woff2", "a46a84bfaa83dea2fa2d034dbf9b8f119a0872d78d28aa2cfe06ced9c1d2ef9e"],
    [
      "young-serif-latin-ext.woff2",
      "3d956f419542b44a9b33e7143923e86a9b0ae9b6e98f220e496b0160180750b0",
    ],
  ])("keep %s byte for byte", (fileName, expectedHash) => {
    expect(sha256Of(`src/app/fonts/${fileName}`)).toBe(expectedHash);
  });

  it.each([
    ["--font-display", "young-serif"],
    ["--font-body", "dm-sans"],
    ["--font-data", "dm-sans"],
  ])("name the latin-ext file before the latin file in %s", (stackName, family) => {
    const tokens = readProjectFile("src/styles/brand-tokens.css");

    const stack = new RegExp(`${stackName}:([^;]*);`).exec(tokens)?.[1] ?? "";

    expect(stack.trim()).toMatch(
      new RegExp(`^var\\(--font-${family}-ext\\), var\\(--font-${family}\\),`),
    );
  });
});
