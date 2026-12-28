// @vitest-environment node

// NO SEND IS STARTED AND LEFT ON ITS OWN.
//
// A send that nothing waits for is lost when the function is paused after the answer, and nothing is
// logged. Resolved against the syntax tree: whether a promise is dropped depends on what encloses
// the call, which is not a textual property.
//
// Covers every call of a function whose name begins with `enqueue`, and every call of the stored
// sends named below, in the non-test files of the folders below. A promise passed on by a function
// of any other name is not followed. A function
// named `enqueue...` that is declared to return void is not a send itself, and the calls inside it
// are covered. A shape this file cannot classify fails it.

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const COVERED_FOLDERS = ["src/server", "src/app/api"] as const;

const HANDOVERS = new Set(["finishAfterResponse", "after"]);
const PROMISE_JOINS = new Set(["all", "allSettled"]);
const PROMISE_CHAINS = new Set(["then", "catch", "finally"]);
const MAPPERS = new Set(["map", "flatMap"]);
// Properties that hold a send for later. A call of one is judged like the send itself.
const STORED_SENDS = new Set(["tellAfterCommit"]);

type Verdict = "handled" | "dropped" | "unclassified";

const isSendName = (name: string): boolean => name.startsWith("enqueue") || STORED_SENDS.has(name);

const calleeName = (call: ts.CallExpression): string => {
  if (ts.isIdentifier(call.expression)) return call.expression.text;
  if (ts.isPropertyAccessExpression(call.expression)) return call.expression.name.text;
  return "";
};

// The wrappers whose value is the value of the node inside them.
const passesValueOn = (parent: ts.Node, node: ts.Node): boolean =>
  ts.isParenthesizedExpression(parent) ||
  ts.isAsExpression(parent) ||
  ts.isSatisfiesExpression(parent) ||
  ts.isNonNullExpression(parent) ||
  ts.isArrayLiteralExpression(parent) ||
  (ts.isConditionalExpression(parent) && parent.condition !== node);

// The call that a .then, .catch or .finally on the node makes, when the node is followed by one.
const chainedCallOn = (node: ts.Node): ts.CallExpression | null => {
  const access = node.parent;
  if (!ts.isPropertyAccessExpression(access) || !PROMISE_CHAINS.has(access.name.text)) return null;
  const call = access.parent;
  return ts.isCallExpression(call) && call.expression === access ? call : null;
};

const callReceivingFunction = (node: ts.Node): ts.CallExpression | null => {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return null;
  const call = node.parent;
  return ts.isCallExpression(call) && call.arguments.includes(node) ? call : null;
};

// forEach throws away what its callback returns, so nothing waits for a send that ends there.
const isForEachCallback = (node: ts.Node): boolean => {
  const call = callReceivingFunction(node);
  return call !== null && calleeName(call) === "forEach";
};

// Only what map builds can wait for its callback, so a map nothing waits for drops the send.
const isCallbackOfDroppedMap = (node: ts.Node): boolean => {
  const call = callReceivingFunction(node);
  if (call === null || !MAPPERS.has(calleeName(call))) return false;
  return verdictOfValue(call) === "dropped";
};

const verdictOfWait = (wait: ts.Node): Verdict => {
  const waiter = ts.findAncestor(wait, ts.isFunctionLike);
  if (!waiter) return "handled";
  return isForEachCallback(waiter) || isCallbackOfDroppedMap(waiter) ? "dropped" : "handled";
};

const verdictOfArrowBody = (arrow: ts.ArrowFunction): Verdict => {
  if (isForEachCallback(arrow)) return "dropped";

  const holder = arrow.parent;
  // An arrow kept in a variable counts as handled where it is declared. Its calls are judged only
  // when the variable has a send name.
  if (ts.isVariableDeclaration(holder)) return "handled";
  if (ts.isPropertyAssignment(holder)) {
    return STORED_SENDS.has(holder.name.getText()) ? "handled" : "unclassified";
  }
  if (!ts.isCallExpression(holder)) return "unclassified";

  const receiver = calleeName(holder);
  if (MAPPERS.has(receiver) || PROMISE_CHAINS.has(receiver)) return verdictOfValue(holder);
  if (HANDOVERS.has(receiver) || isSendName(receiver)) return "handled";
  return "unclassified";
};

const verdictOfArgument = (call: ts.CallExpression): Verdict => {
  const receiver = calleeName(call);
  if (HANDOVERS.has(receiver)) return "handled";
  if (PROMISE_JOINS.has(receiver)) return verdictOfValue(call);
  return "unclassified";
};

const verdictOfValue = (node: ts.Expression): Verdict => {
  const chained = chainedCallOn(node);
  if (chained) return verdictOfValue(chained);

  const parent = node.parent;
  if (ts.isAwaitExpression(parent) || ts.isReturnStatement(parent)) return verdictOfWait(parent);
  if (ts.isExpressionStatement(parent) || ts.isVoidExpression(parent)) return "dropped";
  if (passesValueOn(parent, node)) return verdictOfValue(parent as ts.Expression);
  if (ts.isArrowFunction(parent) && parent.body === node) return verdictOfArrowBody(parent);
  if (ts.isCallExpression(parent) && parent.arguments.includes(node)) {
    return verdictOfArgument(parent);
  }
  return "unclassified";
};

const parseSource = (file: string, text: string): ts.SourceFile =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

const forEachNode = (node: ts.Node, visit: (node: ts.Node) => void): void => {
  visit(node);
  ts.forEachChild(node, (child) => forEachNode(child, visit));
};

const declaredSendOf = (node: ts.Node): { name: string; returnsVoid: boolean } | null => {
  const isArrowDeclaration =
    ts.isVariableDeclaration(node) && node.initializer && ts.isArrowFunction(node.initializer);
  const declared = isArrowDeclaration ? (node.initializer as ts.ArrowFunction) : node;
  if (!ts.isArrowFunction(declared) && !ts.isFunctionDeclaration(declared)) return null;

  const nameNode = (node as ts.VariableDeclaration | ts.FunctionDeclaration).name;
  if (!nameNode || !ts.isIdentifier(nameNode) || !isSendName(nameNode.text)) return null;
  return { name: nameNode.text, returnsVoid: declared.type?.kind === ts.SyntaxKind.VoidKeyword };
};

// A name is left out only when every declaration of it returns void.
const namesThatReturnNothing = (sources: ts.SourceFile[]): Set<string> => {
  const declarations: Array<{ name: string; returnsVoid: boolean }> = [];
  for (const source of sources) {
    forEachNode(source, (node) => {
      const declared = declaredSendOf(node);
      if (declared) declarations.push(declared);
    });
  }
  const promising = new Set(declarations.filter((d) => !d.returnsVoid).map((d) => d.name));
  return new Set(declarations.map((d) => d.name).filter((name) => !promising.has(name)));
};

const judgeSendCalls = (sources: ts.SourceFile[]): Array<{ at: string; verdict: Verdict }> => {
  const returningNothing = namesThatReturnNothing(sources);
  const judged: Array<{ at: string; verdict: Verdict }> = [];
  for (const source of sources) {
    forEachNode(source, (node) => {
      if (!ts.isCallExpression(node)) return;
      const name = calleeName(node);
      if (!isSendName(name) || returningNothing.has(name)) return;
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      judged.push({ at: `${source.fileName}:${line + 1} ${name}`, verdict: verdictOfValue(node) });
    });
  }
  return judged;
};

const coveredFiles = (): string[] =>
  COVERED_FOLDERS.flatMap((folder) =>
    readdirSync(resolve(process.cwd(), folder), { recursive: true, encoding: "utf8" })
      .filter((entry) => /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry))
      .map((entry) => join(folder, entry)),
  );

const verdictsIn = (text: string): Verdict[] =>
  judgeSendCalls([parseSource("planted.ts", text)]).map((call) => call.verdict);

describe("sends in the server and the API routes", () => {
  it("leaves no send started on its own", () => {
    const sources = coveredFiles().map((file) =>
      parseSource(file, readFileSync(resolve(process.cwd(), file), "utf8")),
    );

    const judged = judgeSendCalls(sources);

    expect(judged.map((call) => call.at.split(":")[0])).toContain(
      "src/server/search/institution-search-resync.ts",
    );
    expect(judged.filter((call) => call.verdict !== "handled")).toEqual([]);
  });

  it.each([
    ["a statement of its own", "enqueueNotice(a);"],
    ["a statement behind .catch", "enqueueNotice(a).catch(log);"],
    ["a statement behind .then", "enqueueNotice(a).then(done);"],
    ["a statement behind .then and .catch", "enqueueNotice(a).then(done).catch(log);"],
    ["a void expression", "void enqueueNotice(a).catch(log);"],
    ["a stored send left on its own", "result.tellAfterCommit();"],
    ["a join that nothing waits for", "Promise.all(list.map((a) => enqueueNotice(a)));"],
    ["an arrow given to forEach", "list.forEach((a) => enqueueNotice(a));"],
    ["a block arrow given to forEach", "list.forEach((a) => { return enqueueNotice(a); });"],
    [
      "an await in an async callback of forEach",
      "list.forEach(async (a) => { await enqueueNotice(a); });",
    ],
    [
      "an await in an async function of forEach",
      "list.forEach(async function (a) { await enqueueNotice(a); });",
    ],
    [
      "an await in an async callback of a map left on its own",
      "list.map(async (a) => { await enqueueNotice(a); });",
    ],
    [
      "a return in a callback of a map left on its own",
      "list.map(async (a) => { return enqueueNotice(a); });",
    ],
  ])("finds %s", (_shape, text) => {
    expect(verdictsIn(text)).toEqual(["dropped"]);
  });

  it.each([
    ["a promise kept in a variable", "const pending = enqueueNotice(a);"],
    ["a promise given to another function", "keep(enqueueNotice(a));"],
    ["a promise put in an object", "const all = { pending: enqueueNotice(a) };"],
    [
      "an arrow kept under an undeclared property",
      "const all = { later: () => enqueueNotice(a) };",
    ],
  ])("refuses %s", (_shape, text) => {
    expect(verdictsIn(text)).toEqual(["unclassified"]);
  });

  it.each([
    ["awaited", "const run = async () => { await enqueueNotice(a).catch(log); };"],
    ["returned", "function run() { return enqueueNotice(a); }"],
    ["returned by an arrow", "const run = () => enqueueNotice(a);"],
    [
      "collected",
      "const run = async () => { await Promise.all(list.map((a) => enqueueNotice(a))); };",
    ],
    [
      "awaited in an async callback of a joined map",
      "const run = async () => { await Promise.all(list.map(async (a) => { await enqueueNotice(a); })); };",
    ],
    [
      "awaited in an async callback of a map that is settled",
      "const run = async () => { await Promise.allSettled(list.map(async (a) => { await enqueueNotice(a); })); };",
    ],
    ["handed to the helper", "finishAfterResponse(enqueueNotice(a).catch(log));"],
    ["handed to after", "after(() => enqueueNotice(a));"],
    [
      "handed to the helper inside forEach",
      "list.forEach((a) => { finishAfterResponse(enqueueNotice(a)); });",
    ],
    ["stored for later", "const result = { tellAfterCommit: () => enqueueNotice(a) };"],
  ])("accepts a send that is %s", (_shape, text) => {
    expect(verdictsIn(text)).toEqual(["handled"]);
  });
});
