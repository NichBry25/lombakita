// @vitest-environment node

// A file goes to storage through sendFileToStorage, which reports progress and fetch does not. So a
// fetch, or a wrapper of it, may carry no body but a JSON one, and the other ways a browser sends a
// file are refused.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPOSITORY_ROOT = join(__dirname, "../../..");
const SCANNED_FOLDERS = ["src/app", "src/components", "src/lib"];

const FETCH_HOSTS = new Set(["window", "globalThis", "self"]);

// The one file that may use XMLHttpRequest.
const STORAGE_SENDER = "src/lib/media/send-file-to-storage.ts";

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
  reason:
    | "file body"
    | "unreadable options"
    | "unreadable request"
    | "held request"
    | "XMLHttpRequest"
    | "beacon body"
    | "form with a file"
    | "renamed fetch";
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

const heldRequestNameIn = (node: ts.Node): string | null => {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    const holdsRequest = node.initializer !== undefined && isNewRequest(node.initializer);
    return holdsRequest ? node.name.text : null;
  }
  const isAssignment =
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  if (!isAssignment || !ts.isIdentifier(node.left) || !isNewRequest(node.right)) return null;
  return node.left.text;
};

const heldRequestNamesIn = (tree: ts.SourceFile): Set<string> => {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    const name = heldRequestNameIn(node);
    if (name !== null) names.add(name);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return names;
};

const isTypeOnlyUse = (node: ts.Node): boolean =>
  ts.isTypeReferenceNode(node.parent) || ts.isTypeQueryNode(node.parent);

const usesXmlHttpRequest = (node: ts.Node, file: string): boolean => {
  if (file === STORAGE_SENDER) return false;
  return ts.isIdentifier(node) && node.text === "XMLHttpRequest" && !isTypeOnlyUse(node);
};

const sendsBeaconBody = (node: ts.Node): boolean => {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
  if (node.expression.name.text !== "sendBeacon") return false;
  return node.arguments.length > 1 || node.arguments.some(ts.isSpreadElement);
};

const attributeOf = (
  element: ts.JsxOpeningLikeElement,
  name: string,
): ts.JsxAttribute | undefined =>
  element.attributes.properties
    .filter(ts.isJsxAttribute)
    .find((attribute) => attribute.name.getText() === name);

// Null for a value that cannot be read from the source.
const textOfAttribute = (attribute: ts.JsxAttribute): string | null => {
  const value = attribute.initializer;
  if (value === undefined) return null;
  if (ts.isStringLiteral(value)) return value.text;
  if (!ts.isJsxExpression(value) || value.expression === undefined) return null;
  return ts.isStringLiteral(value.expression) ? value.expression.text : null;
};

// An action, or a method that carries a body, makes the browser send the form without a script.
const postsByItself = (form: ts.JsxOpeningLikeElement): boolean => {
  if (attributeOf(form, "action") !== undefined) return true;
  const method = attributeOf(form, "method");
  if (method === undefined) return false;
  const methodName = textOfAttribute(method)?.toLowerCase();
  return methodName !== "get" && methodName !== "dialog";
};

const isFileInput = (node: ts.Node): boolean => {
  if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return false;
  const type = attributeOf(node, "type");
  return type !== undefined && textOfAttribute(type) === "file";
};

// A formAction makes the browser send the form to that address without a script.
const hasFormAction = (node: ts.Node): boolean => {
  if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return false;
  return attributeOf(node, "formAction") !== undefined;
};

const holds = (node: ts.Node, isWanted: (node: ts.Node) => boolean): boolean =>
  isWanted(node) || (ts.forEachChild(node, (child) => holds(child, isWanted)) ?? false);

const isSelfPostingFileForm = (node: ts.Node): boolean => {
  if (!ts.isJsxElement(node) || node.openingElement.tagName.getText() !== "form") return false;
  const posts = postsByItself(node.openingElement) || holds(node, hasFormAction);
  return posts && holds(node, isFileInput);
};

const isDeclaredName = (node: ts.Identifier): boolean => {
  const parent = node.parent;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return true;
  if (ts.isBindingElement(parent)) return parent.propertyName === undefined;
  const namesItsParent =
    ts.isVariableDeclaration(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isParameter(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isPropertyDeclaration(parent);
  return namesItsParent && parent.name === node;
};

// The expression that hands on a fetch function: its bare name, or `window.fetch` and its kin.
const isFetchReference = (node: ts.Node): boolean => {
  if (ts.isPropertyAccessExpression(node)) {
    const isHost = ts.isIdentifier(node.expression) && FETCH_HOSTS.has(node.expression.text);
    return isHost && node.name.text === "fetch";
  }
  if (!ts.isIdentifier(node) || !OPTIONS_POSITION.has(node.text)) return false;
  const isPropertyName = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node;
  return !isPropertyName && !isDeclaredName(node) && !isTypeOnlyUse(node);
};

const isRenamedImportOfFetch = (node: ts.Node): boolean =>
  ts.isImportSpecifier(node) &&
  node.propertyName !== undefined &&
  OPTIONS_POSITION.has(node.propertyName.text);

const putsFetchUnderAnotherName = (node: ts.Node): boolean => {
  if (isRenamedImportOfFetch(node)) return true;
  if (!isFetchReference(node)) return false;
  const isCalled = ts.isCallExpression(node.parent) && node.parent.expression === node;
  return !isCalled;
};

const NODE_REFUSALS: ReadonlyArray<[Refusal["reason"], (node: ts.Node, file: string) => boolean]> =
  [
    ["XMLHttpRequest", usesXmlHttpRequest],
    ["beacon body", sendsBeaconBody],
    ["form with a file", isSelfPostingFileForm],
    ["renamed fetch", putsFetchUnderAnotherName],
  ];

const refusalReasonOf = (
  call: ts.CallExpression,
  optionsPosition: number,
  heldRequestNames: Set<string>,
): Refusal["reason"] | null => {
  if (call.arguments.some(ts.isSpreadElement)) return "unreadable options";
  const address = call.arguments[optionsPosition - 1];
  if (address !== undefined && isNewRequest(address)) return "unreadable request";
  const isHeld = address !== undefined && ts.isIdentifier(address);
  if (isHeld && heldRequestNames.has(address.text)) return "held request";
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
  const heldRequestNames = heldRequestNamesIn(tree);
  const recordRefusal = (node: ts.Node, reason: Refusal["reason"]) => {
    const { line } = tree.getLineAndCharacterOfPosition(node.getStart());
    refusals.push({ file, line: line + 1, reason });
  };
  const recordFetchCall = (call: ts.CallExpression, optionsPosition: number) => {
    fetchCallCount += 1;
    const reason = refusalReasonOf(call, optionsPosition, heldRequestNames);
    if (reason !== null) recordRefusal(call, reason);
  };
  const visit = (node: ts.Node) => {
    for (const [reason, isRefused] of NODE_REFUSALS) {
      if (isRefused(node, file)) recordRefusal(node, reason);
    }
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

describe("no file goes to storage but through sendFileToStorage", () => {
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

  it("finds no source that the check refuses", () => {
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

describe("the other ways a file could leave the page", () => {
  it.each([
    ["an XMLHttpRequest", "planted.ts", `const request = new XMLHttpRequest();`, "XMLHttpRequest"],
    ["a beacon with a body", "planted.ts", `navigator.sendBeacon(uploadUrl, file);`, "beacon body"],
    [
      "a form with an action and a file input",
      "planted.tsx",
      `const form = <form action={uploadUrl}><input type="file" name="berkas" /></form>;`,
      "form with a file",
    ],
    [
      "a posting form with a file input further down",
      "planted.tsx",
      `const form = <form method="post"><div><FormInput type={"file"} /></div></form>;`,
      "form with a file",
    ],
    [
      "a button with its own address in a form with a file input",
      "planted.tsx",
      `const form = <form onSubmit={send}><input type="file" /><button formAction={url} /></form>;`,
      "form with a file",
    ],
    ["fetch held under another name", "planted.ts", `const send = fetch;`, "renamed fetch"],
    ["window.fetch taken apart", "planted.ts", `const { fetch: send } = window;`, "renamed fetch"],
    [
      "sessionFetch imported under another name",
      "planted.ts",
      `import { sessionFetch as send } from "@/lib/session/session-fetch";`,
      "renamed fetch",
    ],
    [
      "a Request held in a variable",
      "planted.ts",
      `const held = new Request(uploadUrl, { body: file }); await fetch(held);`,
      "held request",
    ],
    [
      "a Request assigned to a variable",
      "planted.ts",
      `let held; held = new Request(uploadUrl, { body: file }); await fetch(held);`,
      "held request",
    ],
  ])("refuses a planted source with %s", (_case, file, source, reason) => {
    const planted = scanSource(file, source);

    expect(planted.refusals.map(describeRefusal)).toEqual([`${file}:1 ${reason}`]);
  });

  it.each([
    [
      "an XMLHttpRequest in the file that sends to storage",
      STORAGE_SENDER,
      `const request = new XMLHttpRequest();`,
    ],
    ["XMLHttpRequest named as a type", "planted.ts", `let current: XMLHttpRequest | null = null;`],
    ["a beacon without a body", "planted.ts", `navigator.sendBeacon(pingUrl);`],
    [
      "a form that a script sends",
      "planted.tsx",
      `const form = <form onSubmit={send}><input type="file" /></form>;`,
    ],
    [
      "a form that posts no file",
      "planted.tsx",
      `const form = <form action={searchUrl}><input type="text" /></form>;`,
    ],
    ["a get form", "planted.tsx", `const form = <form method="get"><input type="file" /></form>;`],
    ["the type of fetch", "planted.ts", `type Fetcher = typeof fetch;`],
    ["a method called fetch", "planted.ts", `const load = repository.fetch;`],
    [
      "sessionFetch imported under its own name",
      "planted.ts",
      `import { sessionFetch } from "@/lib/session/session-fetch";`,
    ],
    [
      "an address held in a variable",
      "planted.ts",
      `const address = new URL(path, origin); await fetch(address);`,
    ],
  ])("accepts a planted source with %s", (_case, file, source) => {
    expect(scanSource(file, source).refusals).toEqual([]);
  });
});
