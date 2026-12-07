// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const ROUTES_DIRECTORY = "src/app/api/platform-ops/reposts";
const STAFF_GATE_ROLES = ["platform_ops"];

const routeFilesUnder = (directory: string): string[] =>
  readdirSync(join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return routeFilesUnder(path);
    return entry.name === "route.ts" ? [path] : [];
  });

const parseText = (path: string, text: string): ts.SourceFile =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const parseSource = (path: string): ts.SourceFile =>
  parseText(path, readFileSync(join(ROOT, path), "utf8"));

const collect = <Node extends ts.Node>(
  root: ts.Node,
  isWanted: (node: ts.Node) => node is Node,
): Node[] => {
  const found: Node[] = [];
  const visit = (node: ts.Node): void => {
    if (isWanted(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
};

const isStaffActorLiteral = (node: ts.Node): node is ts.ObjectLiteralExpression =>
  ts.isObjectLiteralExpression(node) &&
  node.properties.some(
    (property) =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === "kind" &&
      ts.isStringLiteral(property.initializer) &&
      property.initializer.text === "staff",
  );

const isStaffGateCall = (node: ts.Node): node is ts.CallExpression => {
  if (!ts.isCallExpression(node)) return false;
  if (!ts.isIdentifier(node.expression) || node.expression.text !== "requireSessionRole") {
    return false;
  }
  const [roles] = node.arguments;
  if (!roles || !ts.isArrayLiteralExpression(roles)) return false;
  const names = roles.elements.map((element) =>
    ts.isStringLiteral(element) ? element.text : null,
  );
  return JSON.stringify(names) === JSON.stringify(STAFF_GATE_ROLES);
};

const gateFailuresOfSource = (path: string, source: ts.SourceFile): string[] => {
  const actorLiterals = collect(source, isStaffActorLiteral);
  if (actorLiterals.length === 0) return [];
  const gateCalls = collect(source, isStaffGateCall);
  const firstGate = gateCalls[0];
  if (!firstGate) return [`${path} builds a staff reading actor with no platform_ops gate`];
  const firstActor = actorLiterals.reduce((first, next) =>
    next.getStart() < first.getStart() ? next : first,
  );
  if (firstGate.getStart() > firstActor.getStart()) {
    return [`${path} builds a staff reading actor before its platform_ops gate`];
  }
  return [];
};

const gateFailuresOf = (path: string): string[] => gateFailuresOfSource(path, parseSource(path));

describe("the staff reading routes", () => {
  it("every route that builds a staff reading actor calls requireSessionRole(['platform_ops']) before it", () => {
    const failures = routeFilesUnder(ROUTES_DIRECTORY).flatMap(gateFailuresOf);

    expect(failures).toEqual([]);
  });

  it("the reading route and its document grant route are among the routes that build a staff actor", () => {
    const buildersOfStaffActors = routeFilesUnder(ROUTES_DIRECTORY).filter(
      (path) => collect(parseSource(path), isStaffActorLiteral).length > 0,
    );

    expect(buildersOfStaffActors).toEqual(
      expect.arrayContaining([
        `${ROUTES_DIRECTORY}/[competitionId]/reading/route.ts`,
        `${ROUTES_DIRECTORY}/[competitionId]/reading-document-upload-url/route.ts`,
      ]),
    );
  });

  it("reports a staff actor built ahead of its gate and one built with no gate", () => {
    const aheadOfGate = `
      export async function POST() {
        const actor = { kind: "staff", userId: "u" };
        await requireSessionRole(["platform_ops"]);
        return actor;
      }
    `;
    const withoutGate = `
      export async function POST() {
        await requireSessionRole(["candidate"]);
        return { kind: "staff", userId: "u" };
      }
    `;

    expect(gateFailuresOfSource("a.ts", parseText("a.ts", aheadOfGate))).toHaveLength(1);
    expect(gateFailuresOfSource("b.ts", parseText("b.ts", withoutGate))).toHaveLength(1);
  });
});
