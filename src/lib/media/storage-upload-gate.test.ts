// @vitest-environment node

// A file goes to storage through sendFileToStorage, which reports progress and fetch does not. So a
// fetch may carry no body but a JSON one.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPOSITORY_ROOT = join(__dirname, "../../..");
const SCANNED_FOLDERS = ["src/app", "src/components", "src/lib"];

const OPTIONS_PASSED_ON: Readonly<Record<string, string>> = {
  "src/lib/session/session-fetch.ts": "adds the session header to the options of its caller",
  "src/components/reposts/repost-api-fetch.ts": "passes the options of its caller on to fetch",
};

const FETCH_HOSTS = new Set(["window", "globalThis", "self"]);

type Refusal = { file: string; line: number; reason: "file body" | "unreadable options" };

const isFetchCall = (call: ts.CallExpression): boolean => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text === "fetch";
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return false;
  return FETCH_HOSTS.has(callee.expression.text) && callee.name.text === "fetch";
};

const isJsonStringifyCall = (value: ts.Expression): boolean =>
  ts.isCallExpression(value) &&
  ts.isPropertyAccessExpression(value.expression) &&
  value.expression.getText() === "JSON.stringify";

// Null for a property whose name cannot be read from the source.
const nameOfProperty = (property: ts.ObjectLiteralElementLike): string | null => {
  const name = property.name;
  if (name === undefined) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
};

const refusalReasonOf = (call: ts.CallExpression): Refusal["reason"] | null => {
  if (call.arguments.some(ts.isSpreadElement)) return "unreadable options";
  const options = call.arguments[1];
  if (options === undefined) return null;
  if (!ts.isObjectLiteralExpression(options)) return "unreadable options";
  for (const property of options.properties) {
    const name = nameOfProperty(property);
    if (name === null) return "unreadable options";
    if (name !== "body") continue;
    const isJson = ts.isPropertyAssignment(property) && isJsonStringifyCall(property.initializer);
    if (!isJson) return "file body";
  }
  return null;
};

const scanSource = (file: string, source: string) => {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const refusals: Refusal[] = [];
  let fetchCallCount = 0;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isFetchCall(node)) {
      fetchCallCount += 1;
      const reason = refusalReasonOf(node);
      const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
      if (reason !== null) refusals.push({ file, line: line + 1, reason });
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return { refusals, fetchCallCount };
};

const sourceFilesUnder = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sourceFilesUnder(path);
    const isSource = /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name);
    return isSource ? [path] : [];
  });

const isExcused = (refusal: Refusal): boolean =>
  refusal.reason === "unreadable options" && refusal.file in OPTIONS_PASSED_ON;

const describeRefusal = ({ file, line, reason }: Refusal): string => `${file}:${line} ${reason}`;

describe("no file goes to storage through fetch", () => {
  const files = SCANNED_FOLDERS.flatMap((folder) =>
    sourceFilesUnder(join(REPOSITORY_ROOT, folder)),
  );
  const scans = files.map((path) =>
    scanSource(relative(REPOSITORY_ROOT, path), readFileSync(path, "utf8")),
  );
  const refusals = scans.flatMap((scan) => scan.refusals);

  it("reads a population of source files that call fetch", () => {
    const fetchCallCount = scans.reduce((sum, scan) => sum + scan.fetchCallCount, 0);

    expect(files.length).toBeGreaterThan(0);
    expect(fetchCallCount).toBeGreaterThan(0);
  });

  it("finds no fetch with a body other than JSON and none with unreadable options", () => {
    const found = refusals.filter((refusal) => !isExcused(refusal)).map(describeRefusal);

    expect(found).toEqual([]);
  });

  it("still needs each file that is named for passing its options on", () => {
    const excusedFiles = refusals.filter(isExcused).map((refusal) => refusal.file);

    expect([...new Set(excusedFiles)].sort()).toEqual(Object.keys(OPTIONS_PASSED_ON).sort());
  });

  it.each([
    ["a file", `await fetch(uploadUrl, { method: "PUT", body: file });`, "file body"],
    ["a shorthand body", `await window.fetch(uploadUrl, { method: "PUT", body });`, "file body"],
    ["options held in a variable", `await fetch(uploadUrl, options);`, "unreadable options"],
    ["spread options", `await fetch(uploadUrl, { ...options });`, "unreadable options"],
    ["spread arguments", `await fetch(...request);`, "unreadable options"],
  ])("refuses a planted fetch with %s", (_case, source, reason) => {
    const planted = scanSource("planted.ts", source);

    expect(planted.refusals.map(describeRefusal)).toEqual([`planted.ts:1 ${reason}`]);
  });

  it.each([
    ["a JSON body", `await fetch(url, { method: "POST", body: JSON.stringify(values) });`],
    ["no options", `await fetch(url);`],
  ])("accepts a planted fetch with %s", (_case, source) => {
    expect(scanSource("planted.ts", source).refusals).toEqual([]);
  });
});
