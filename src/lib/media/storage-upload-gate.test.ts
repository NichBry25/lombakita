// @vitest-environment node

// A file goes to storage through sendFileToStorage, which reports progress and fetch does not. So a
// fetch, or a wrapper of it, may carry no body but a JSON one.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPOSITORY_ROOT = join(__dirname, "../../..");
const SCANNED_FOLDERS = ["src/app", "src/components", "src/lib"];

const FETCH_HOSTS = new Set(["window", "globalThis", "self"]);

// Where each function takes its options. The address stands directly before them.
const OPTIONS_POSITION = new Map([
  ["fetch", 1],
  ["sessionFetch", 2],
  ["repostApiFetch", 2],
  ["ownerFetch", 2],
]);

type Refusal = {
  file: string;
  line: number;
  reason: "file body" | "unreadable options" | "unreadable request";
};

// Refused calls that send no file. `calls` counts the calls of the file refused for that reason.
const CALLS_THAT_SEND_NO_FILE: Readonly<
  Record<string, { refusedAs: Refusal["reason"]; calls: number; because: string }>
> = {
  "src/lib/session/session-fetch.ts": {
    refusedAs: "unreadable options",
    calls: 1,
    because: "sessionFetch adds the session header to the options of its caller",
  },
  "src/components/reposts/repost-api-fetch.ts": {
    refusedAs: "unreadable options",
    calls: 2,
    because: "repostApiFetch passes the options of its caller on to sessionFetch or fetch",
  },
  "src/app/profile/edit/profile-file-upload.ts": {
    refusedAs: "unreadable options",
    calls: 1,
    because: "ownerFetch passes the options of its caller on to sessionFetch",
  },
  "src/app/competitions/[institutionSlug]/[slug]/registration/team-section.tsx": {
    refusedAs: "unreadable options",
    calls: 1,
    because: "sendTeamRequest passes on options that hold a JSON body or none",
  },
  "src/components/institution/institution-competition-detail-shell.tsx": {
    refusedAs: "unreadable options",
    calls: 1,
    because: "requestAction holds its options, with a JSON body or none, in a variable",
  },
  "src/app/profile/edit/profile-collections-editor.tsx": {
    refusedAs: "file body",
    calls: 1,
    because: "mutate writes a JSON body or none, chosen by a condition",
  },
};

const calledNameOf = (call: ts.CallExpression): string | null => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return null;
  const isHostFetch = FETCH_HOSTS.has(callee.expression.text) && callee.name.text === "fetch";
  return isHostFetch ? "fetch" : null;
};

const isNewRequest = (value: ts.Expression): boolean =>
  ts.isNewExpression(value) &&
  ts.isIdentifier(value.expression) &&
  value.expression.text === "Request";

// jsonRequest writes a JSON body.
const isJsonRequestCall = (value: ts.Expression): boolean =>
  ts.isCallExpression(value) && calledNameOf(value) === "jsonRequest";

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

const refusalReasonOf = (
  call: ts.CallExpression,
  optionsPosition: number,
): Refusal["reason"] | null => {
  if (call.arguments.some(ts.isSpreadElement)) return "unreadable options";
  const address = call.arguments[optionsPosition - 1];
  if (address !== undefined && isNewRequest(address)) return "unreadable request";
  const options = call.arguments[optionsPosition];
  if (options === undefined || isJsonRequestCall(options)) return null;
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
  const recordFetchCall = (call: ts.CallExpression, optionsPosition: number) => {
    fetchCallCount += 1;
    const reason = refusalReasonOf(call, optionsPosition);
    const { line } = tree.getLineAndCharacterOfPosition(call.getStart());
    if (reason !== null) refusals.push({ file, line: line + 1, reason });
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const optionsPosition = OPTIONS_POSITION.get(calledNameOf(node) ?? "");
      if (optionsPosition !== undefined) recordFetchCall(node, optionsPosition);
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

// A named file with one refused call more or less than its count has none of them excused.
const excusedAmong = (refusals: Refusal[]): Refusal[] =>
  refusals.filter((refusal) => {
    const named = CALLS_THAT_SEND_NO_FILE[refusal.file];
    if (named === undefined || named.refusedAs !== refusal.reason) return false;
    const alike = refusals.filter(
      (other) => other.file === refusal.file && other.reason === refusal.reason,
    );
    return alike.length === named.calls;
  });

const describeRefusal = ({ file, line, reason }: Refusal): string => `${file}:${line} ${reason}`;

describe("no file goes to storage through fetch", () => {
  const files = SCANNED_FOLDERS.flatMap((folder) =>
    sourceFilesUnder(join(REPOSITORY_ROOT, folder)),
  );
  const scans = files.map((path) =>
    scanSource(relative(REPOSITORY_ROOT, path), readFileSync(path, "utf8")),
  );
  const refusals = scans.flatMap((scan) => scan.refusals);
  const excused = excusedAmong(refusals);

  it("reads a population of source files that call fetch", () => {
    const fetchCallCount = scans.reduce((sum, scan) => sum + scan.fetchCallCount, 0);

    expect(files.length).toBeGreaterThan(0);
    expect(fetchCallCount).toBeGreaterThan(0);
  });

  it("finds no fetch with a body other than JSON and none with unreadable options", () => {
    const found = refusals.filter((refusal) => !excused.includes(refusal)).map(describeRefusal);

    expect(found).toEqual([]);
  });

  it("still needs each file that is named as holding a call that sends no file", () => {
    const excusedFiles = excused.map((refusal) => refusal.file);

    expect([...new Set(excusedFiles)].sort()).toEqual(Object.keys(CALLS_THAT_SEND_NO_FILE).sort());
  });

  it("excuses no call of a named file that has one refused call more than its count", () => {
    const source = `await fetch(url, held);\nawait fetch(url, other);`;
    const planted = scanSource("src/lib/session/session-fetch.ts", source);

    expect(planted.refusals).toHaveLength(2);
    expect(excusedAmong(planted.refusals)).toEqual([]);
  });

  it.each([
    ["a file", `await fetch(uploadUrl, { method: "PUT", body: file });`, "file body"],
    ["a shorthand body", `await window.fetch(uploadUrl, { method: "PUT", body });`, "file body"],
    ["options held in a variable", `await fetch(uploadUrl, options);`, "unreadable options"],
    ["spread options", `await fetch(uploadUrl, { ...options });`, "unreadable options"],
    ["spread arguments", `await fetch(...request);`, "unreadable options"],
    [
      "a file through sessionFetch",
      `await sessionFetch(userId, uploadUrl, { method: "PUT", body: file });`,
      "file body",
    ],
    [
      "a file through repostApiFetch",
      `await repostApiFetch(userId, uploadUrl, { method: "PUT", body: file });`,
      "file body",
    ],
    [
      "a file through ownerFetch",
      `await ownerFetch(userId, path, { method: "PUT", body: file }, fallback);`,
      "file body",
    ],
    ["a new Request", `await fetch(new Request(uploadUrl, { body: file }));`, "unreadable request"],
    [
      "a new Request through sessionFetch",
      `await sessionFetch(userId, new Request(uploadUrl, { body: file }));`,
      "unreadable request",
    ],
  ])("refuses a planted fetch with %s", (_case, source, reason) => {
    const planted = scanSource("planted.ts", source);

    expect(planted.refusals.map(describeRefusal)).toEqual([`planted.ts:1 ${reason}`]);
  });

  it.each([
    ["a JSON body", `await fetch(url, { method: "POST", body: JSON.stringify(values) });`],
    ["no options", `await fetch(url);`],
    ["options from jsonRequest", `await sessionFetch(userId, url, jsonRequest("POST", values));`],
  ])("accepts a planted fetch with %s", (_case, source) => {
    expect(scanSource("planted.ts", source).refusals).toEqual([]);
  });
});
