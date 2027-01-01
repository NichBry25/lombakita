// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAuthenticatedSession, services } = vi.hoisted(() => ({
  requireAuthenticatedSession: vi.fn(),
  services: {
    getDb: vi.fn(),
    requireAdminInstitutionBySlug: vi.fn(),
    assertMayCreateCompetitions: vi.fn(),
    createCompetitionDraft: vi.fn(),
    createDocumentRequest: vi.fn(),
    createDocumentRequestsForRegistrations: vi.fn(),
    reviewDocumentRequest: vi.fn(),
    extendDocumentRequestDeadline: vi.fn(),
    cancelDocumentRequest: vi.fn(),
    resolveRequestFileUrlForInstitution: vi.fn(),
    resolveSubmissionFileUrlForInstitution: vi.fn(),
    verifyManualPaymentProof: vi.fn(),
    rejectManualPaymentProof: vi.fn(),
    generateManualProofViewUrl: vi.fn(),
    removeParticipant: vi.fn(),
    undoParticipantRemoval: vi.fn(),
    publishResult: vi.fn(),
    upsertResultDraft: vi.fn(),
    unpublishResult: vi.fn(),
    publishCabangResults: vi.fn(),
    updateRegistrationReview: vi.fn(),
    enqueueResultPublished: vi.fn(),
    finishAfterResponse: vi.fn(),
  },
}));

vi.mock("@/server/auth/session", () => ({ requireAuthenticatedSession }));
vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDb: services.getDb }));
vi.mock("@/server/institution-members/member-service", () => ({
  requireAdminInstitutionBySlug: services.requireAdminInstitutionBySlug,
}));
vi.mock("@/server/auth/recruiter-tier", async (importActual) => ({
  ...(await importActual<typeof import("@/server/auth/recruiter-tier")>()),
  assertMayCreateCompetitions: services.assertMayCreateCompetitions,
}));
vi.mock("@/server/competitions/competition-service", () => ({
  createCompetitionDraft: services.createCompetitionDraft,
}));
vi.mock("@/server/competitions/competition-public-service", () => ({
  listPublicCompetitions: vi.fn(),
}));
vi.mock("@/server/registration-documents/registration-document-service", () => ({
  createDocumentRequest: services.createDocumentRequest,
  createDocumentRequestsForRegistrations: services.createDocumentRequestsForRegistrations,
  listDocumentRequestsForCompetition: vi.fn(),
  reviewDocumentRequest: services.reviewDocumentRequest,
  extendDocumentRequestDeadline: services.extendDocumentRequestDeadline,
  cancelDocumentRequest: services.cancelDocumentRequest,
  resolveRequestFileUrlForInstitution: services.resolveRequestFileUrlForInstitution,
}));
vi.mock("@/server/participants/submission-file-service", async (importActual) => ({
  ...(await importActual<typeof import("@/server/participants/submission-file-service")>()),
  resolveSubmissionFileUrlForInstitution: services.resolveSubmissionFileUrlForInstitution,
}));
vi.mock("@/server/finance/manual-payment-proof-service", async (importActual) => ({
  ...(await importActual<typeof import("@/server/finance/manual-payment-proof-service")>()),
  verifyManualPaymentProof: services.verifyManualPaymentProof,
  rejectManualPaymentProof: services.rejectManualPaymentProof,
  generateManualProofViewUrl: services.generateManualProofViewUrl,
}));
vi.mock("@/server/participants/participant-removal-service", () => ({
  removeParticipant: services.removeParticipant,
  undoParticipantRemoval: services.undoParticipantRemoval,
}));
vi.mock("@/server/participants/result-service", async (importActual) => ({
  ...(await importActual<typeof import("@/server/participants/result-service")>()),
  publishResult: services.publishResult,
  upsertResultDraft: services.upsertResultDraft,
  unpublishResult: services.unpublishResult,
  publishCabangResults: services.publishCabangResults,
}));
vi.mock("@/server/participants/review-service", async (importActual) => ({
  ...(await importActual<typeof import("@/server/participants/review-service")>()),
  updateRegistrationReview: services.updateRegistrationReview,
}));
vi.mock("@/server/async/enqueue", () => ({
  enqueueResultPublished: services.enqueueResultPublished,
}));
vi.mock("@/server/async/finish-after-response", () => ({
  finishAfterResponse: services.finishAfterResponse,
}));

import { POST as createCompetition } from "@/app/api/v1/competitions/route";
import { PATCH as changeDocumentRequest } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/[requestId]/route";
import { GET as openDocumentFile } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/[requestId]/files/[fileId]/route";
import { POST as requestDocumentBatch } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/route";
import { PATCH as decidePaymentProof } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/payment-proofs/[proofId]/route";
import { POST as openPaymentProof } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/payment-proofs/[proofId]/view/route";
import { POST as requestDocument } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/document-requests/route";
import { POST as removeEntrant } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/removal/route";
import { POST as undoRemoval } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/removal/undo/route";
import { POST as publishOneResult } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/publish/route";
import { PUT as saveResultDraft } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/route";
import { POST as unpublishOneResult } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/result/unpublish/route";
import { PATCH as updateReview } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/review/route";
import { GET as openSubmissionFile } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/submission/file/route";
import { POST as publishCabang } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/results/publish/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const SESSION_ACCOUNT = "user_1";
const OTHER_ACCOUNT = "user_2";

const competitionParams = { institutionSlug: "lk-univ", competitionId: "comp_1" };
const registrationParams = { ...competitionParams, registrationId: "reg_1" };
const proofParams = { ...competitionParams, proofId: "proof_1" };
const requestParams = { ...competitionParams, requestId: "request_1" };
const fileParams = { ...requestParams, fileId: "file_1" };

type OrganizerRequest = {
  name: string;
  method: "GET" | "POST" | "PUT" | "PATCH";
  body?: Record<string, unknown>;
  send: (request: Request) => Promise<Response>;
  reaches: keyof typeof services;
};

const ORGANIZER_REQUESTS: OrganizerRequest[] = [
  {
    name: "POST competitions",
    method: "POST",
    body: { institutionSlug: "lk-univ", title: "Lomba Coding 2026", topics: ["law"] },
    send: (request) => createCompetition(request),
    reaches: "createCompetitionDraft",
  },
  {
    name: "PATCH document-requests/[requestId] review",
    method: "PATCH",
    body: { action: "review", verdict: "accept" },
    send: (request) => changeDocumentRequest(request, { params: Promise.resolve(requestParams) }),
    reaches: "reviewDocumentRequest",
  },
  {
    name: "PATCH document-requests/[requestId] extend",
    method: "PATCH",
    body: { action: "extend", dueAt: "2099-01-01T00:00:00.000Z" },
    send: (request) => changeDocumentRequest(request, { params: Promise.resolve(requestParams) }),
    reaches: "extendDocumentRequestDeadline",
  },
  {
    name: "PATCH document-requests/[requestId] cancel",
    method: "PATCH",
    body: { action: "cancel" },
    send: (request) => changeDocumentRequest(request, { params: Promise.resolve(requestParams) }),
    reaches: "cancelDocumentRequest",
  },
  {
    name: "GET document-requests/[requestId]/files/[fileId]",
    method: "GET",
    send: (request) => openDocumentFile(request, { params: Promise.resolve(fileParams) }),
    reaches: "resolveRequestFileUrlForInstitution",
  },
  {
    name: "POST document-requests",
    method: "POST",
    body: { registrationIds: ["reg_1"], title: "KTM", dueAt: "2099-01-01T00:00:00.000Z" },
    send: (request) =>
      requestDocumentBatch(request, { params: Promise.resolve(competitionParams) }),
    reaches: "createDocumentRequestsForRegistrations",
  },
  {
    name: "PATCH payment-proofs/[proofId] verify",
    method: "PATCH",
    body: { action: "verify" },
    send: (request) => decidePaymentProof(request, { params: Promise.resolve(proofParams) }),
    reaches: "verifyManualPaymentProof",
  },
  {
    name: "PATCH payment-proofs/[proofId] reject",
    method: "PATCH",
    body: { action: "reject", reason: "Bukti tidak terbaca" },
    send: (request) => decidePaymentProof(request, { params: Promise.resolve(proofParams) }),
    reaches: "rejectManualPaymentProof",
  },
  {
    name: "POST payment-proofs/[proofId]/view",
    method: "POST",
    body: {},
    send: (request) => openPaymentProof(request, { params: Promise.resolve(proofParams) }),
    reaches: "generateManualProofViewUrl",
  },
  {
    name: "POST registrations/[registrationId]/document-requests",
    method: "POST",
    body: { title: "KTM", dueAt: "2099-01-01T00:00:00.000Z" },
    send: (request) => requestDocument(request, { params: Promise.resolve(registrationParams) }),
    reaches: "createDocumentRequest",
  },
  {
    name: "POST registrations/[registrationId]/removal",
    method: "POST",
    body: { reason: "Pendaftaran ganda", confirmWholeTeam: false },
    send: (request) => removeEntrant(request, { params: Promise.resolve(registrationParams) }),
    reaches: "removeParticipant",
  },
  {
    name: "POST registrations/[registrationId]/removal/undo",
    method: "POST",
    body: {},
    send: (request) => undoRemoval(request, { params: Promise.resolve(registrationParams) }),
    reaches: "undoParticipantRemoval",
  },
  {
    name: "POST registrations/[registrationId]/result/publish",
    method: "POST",
    body: {},
    send: (request) => publishOneResult(request, { params: Promise.resolve(registrationParams) }),
    reaches: "publishResult",
  },
  {
    name: "PUT registrations/[registrationId]/result",
    method: "PUT",
    body: { resultLabel: "Juara 1", resultNotes: null, isWinner: false },
    send: (request) => saveResultDraft(request, { params: Promise.resolve(registrationParams) }),
    reaches: "upsertResultDraft",
  },
  {
    name: "POST registrations/[registrationId]/result/unpublish",
    method: "POST",
    body: {},
    send: (request) => unpublishOneResult(request, { params: Promise.resolve(registrationParams) }),
    reaches: "unpublishResult",
  },
  {
    name: "PATCH registrations/[registrationId]/review",
    method: "PATCH",
    body: { internalNotes: "Catatan" },
    send: (request) => updateReview(request, { params: Promise.resolve(registrationParams) }),
    reaches: "updateRegistrationReview",
  },
  {
    name: "GET registrations/[registrationId]/submission/file",
    method: "GET",
    send: (request) => openSubmissionFile(request, { params: Promise.resolve(registrationParams) }),
    reaches: "resolveSubmissionFileUrlForInstitution",
  },
  {
    name: "POST results/publish",
    method: "POST",
    body: { categoryId: "cat_1" },
    send: (request) => publishCabang(request, { params: Promise.resolve(competitionParams) }),
    reaches: "publishCabangResults",
  },
];

const requestNaming = (account: string, { method, body }: OrganizerRequest): Request =>
  new Request("http://localhost/api/v1", {
    method,
    headers: { "content-type": "application/json", [SESSION_USER_HEADER]: account },
    body: body && JSON.stringify(body),
  });

describe("an organizer request sent for another account", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    requireAuthenticatedSession.mockResolvedValue({
      user: { id: SESSION_ACCOUNT, role: "recruiter", email: "staff@example.com" },
      expires: "2099-01-01T00:00:00.000Z",
    });
    services.requireAdminInstitutionBySlug.mockResolvedValue({
      institutionId: "inst_1",
      actorMembershipId: "membership_1",
    });
    services.publishResult.mockResolvedValue({ result: {}, teamId: null, publishedAt: new Date() });
    services.publishCabangResults.mockResolvedValue({
      entries: [],
      skippedWithoutLabelCount: 0,
      publishedAt: new Date(),
    });
    services.enqueueResultPublished.mockResolvedValue({});
  });

  it.each(ORGANIZER_REQUESTS)("$name refuses it and calls no service", async (sent) => {
    const response = await sent.send(requestNaming(OTHER_ACCOUNT, sent));

    const calledServices = Object.entries(services)
      .filter(([, service]) => service.mock.calls.length > 0)
      .map(([name]) => name);
    expect(calledServices).toEqual([]);
    expect(response.status).toBe(409);
    const payload = await response.json();
    expect(payload.error.code).toBe("session_user_mismatch");
  });

  // Without this, a body that a route refuses on its own would leave the services uncalled too.
  it.each(ORGANIZER_REQUESTS)("$name reaches its service for the own account", async (sent) => {
    await sent.send(requestNaming(SESSION_ACCOUNT, sent));

    expect(services[sent.reaches]).toHaveBeenCalled();
  });
});

const ROOT = process.cwd();
const ROUTE_ROOTS = ["src/app/api/v1/institutions", "src/app/api/v1/competitions"];
const CHANGING_METHODS = ["POST", "PUT", "PATCH", "DELETE"];
const CHECK_MODULE = "@/server/auth/access-core";
const CHECK = "assertSessionMatchesExpectedUser";
const CHECKING_HELPERS: Record<string, readonly string[]> = {
  "@/server/institution-workspace/institution-media-http": [
    "institutionMediaUploadUrl",
    "institutionMediaRecord",
    "institutionMediaDelete",
  ],
};
const SESSION_MODULE = "@/server/auth/session";
const SESSION_READERS = ["requireAuthenticatedSession", "requireSessionRole", "getCurrentSession"];
// A GET that writes a row under the caller's account before it gives the address of a file.
const LOGGED_OPENINGS = [
  "src/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/document-requests/[requestId]/files/[fileId]/route.ts",
  "src/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/registrations/[registrationId]/submission/file/route.ts",
];
// Route file path to the reason it changes something without the check.
const EXCEPTIONS: Record<string, string> = {};

const routeFilesUnder = (directory: string): string[] =>
  readdirSync(join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return routeFilesUnder(path);
    return entry.name === "route.ts" ? [path] : [];
  });

const parseSource = (path: string): ts.SourceFile => {
  const text = readFileSync(join(ROOT, path), "utf8");
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
};

const isExported = (statement: ts.Statement): boolean =>
  ts.canHaveModifiers(statement) &&
  (ts.getModifiers(statement) ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
  );

const bindingNamesOf = (name: ts.BindingName): string[] => {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNamesOf(element.name),
  );
};

// A star re-export names nothing, so it counts as a changing export and the file must be classified.
const exportedNamesOf = (statement: ts.Statement): string[] => {
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    if (!clause || !ts.isNamedExports(clause)) return CHANGING_METHODS;
    return clause.elements.map((element) => element.name.text);
  }
  if (!isExported(statement)) return [];
  if (ts.isFunctionDeclaration(statement)) return statement.name ? [statement.name.text] : [];
  if (!ts.isVariableStatement(statement)) return [];
  return statement.declarationList.declarations.flatMap((declaration) =>
    bindingNamesOf(declaration.name),
  );
};

const changingMethodsOf = (source: ts.SourceFile): string[] =>
  source.statements.flatMap(exportedNamesOf).filter((name) => CHANGING_METHODS.includes(name));

const importedNamesOf = (
  source: ts.SourceFile,
  wanted: Record<string, readonly string[]>,
): Set<string> => {
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = (statement.moduleSpecifier as ts.StringLiteral).text;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      const imported = element.propertyName?.text ?? element.name.text;
      if (wanted[specifier]?.includes(imported)) names.add(element.name.text);
    }
  }
  return names;
};

const callsOneOf = (node: ts.Node, names: Set<string>): boolean => {
  const isWantedCall =
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    names.has(node.expression.text);
  if (isWantedCall) return true;
  return ts.forEachChild(node, (child) => callsOneOf(child, names) || undefined) ?? false;
};

// The function is declared, or written inside a wrapper such as withApiRole. Any other shape of
// export has no body here and counts as unchecked.
const handlerBodyOf = (source: ts.SourceFile, method: string): ts.Block | null => {
  for (const statement of source.statements.filter(isExported)) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === method) {
      return statement.body ?? null;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!ts.isIdentifier(name) || name.text !== method) continue;
      if (!initializer || !ts.isCallExpression(initializer)) return null;
      const handler = initializer.arguments.at(-1);
      if (!handler || !ts.isArrowFunction(handler)) return null;
      return ts.isBlock(handler.body) ? handler.body : null;
    }
  }
  return null;
};

const containsAwait = (node: ts.Node): boolean => {
  if (ts.isAwaitExpression(node)) return true;
  return ts.forEachChild(node, (child) => containsAwait(child) || undefined) ?? false;
};

// True only for a statement that is the call itself, so a call under a condition does not count.
const isCallOf = (statement: ts.Statement, names: Set<string>): boolean => {
  if (!ts.isExpressionStatement(statement) && !ts.isReturnStatement(statement)) return false;
  let expression = statement.expression;
  if (expression && ts.isAwaitExpression(expression)) expression = expression.expression;
  if (!expression || !ts.isCallExpression(expression)) return false;
  return ts.isIdentifier(expression.expression) && names.has(expression.expression.text);
};

const callsBeforeAnyAwait = (statements: readonly ts.Statement[], names: Set<string>): boolean => {
  const first = statements.find(
    (statement) => isCallOf(statement, names) || containsAwait(statement),
  );
  return first !== undefined && isCallOf(first, names);
};

const readsSession = (statement: ts.Statement, readers: Set<string>): boolean => {
  if (!ts.isVariableStatement(statement)) return false;
  return statement.declarationList.declarations.some(({ initializer }) => {
    if (!initializer || !ts.isAwaitExpression(initializer)) return false;
    return callsOneOf(initializer, readers);
  });
};

// The statements of the same block that follow the read of the session, or null without a read.
const statementsAfterSessionRead = (
  node: ts.Node,
  readers: Set<string>,
): readonly ts.Statement[] | null => {
  if (ts.isBlock(node)) {
    const index = node.statements.findIndex((statement) => readsSession(statement, readers));
    if (index !== -1) return node.statements.slice(index + 1);
  }
  const found = ts.forEachChild(
    node,
    (child) => statementsAfterSessionRead(child, readers) ?? undefined,
  );
  return found ?? null;
};

const isGuarded = (source: ts.SourceFile, body: ts.Block): boolean => {
  const checks = importedNamesOf(source, { [CHECK_MODULE]: [CHECK] });
  const helpers = importedNamesOf(source, CHECKING_HELPERS);
  const readers = importedNamesOf(source, { [SESSION_MODULE]: SESSION_READERS });
  const afterRead = statementsAfterSessionRead(body, readers);
  if (afterRead) return callsBeforeAnyAwait(afterRead, new Set([...checks, ...helpers]));
  // Without a read in this body, a wrapper or the helper reads the session.
  const callsHelper = body.statements.some((statement) => isCallOf(statement, helpers));
  return callsHelper || callsBeforeAnyAwait(body.statements, checks);
};

const uncheckedFunctionsOf = (path: string): string[] => {
  const source = parseSource(path);
  const openings = LOGGED_OPENINGS.includes(path) ? ["GET"] : [];
  const demanded = [...changingMethodsOf(source), ...openings];
  const unchecked = demanded.filter((method) => {
    const body = handlerBodyOf(source, method);
    return body === null || !isGuarded(source, body);
  });
  return unchecked.map((method) => `${method} ${path}`);
};

describe("every changing route of institutions and competitions, and every logged opening", () => {
  const changingRoutes = ROUTE_ROOTS.flatMap(routeFilesUnder).filter(
    (path) => changingMethodsOf(parseSource(path)).length > 0,
  );

  it("checks the account of the page in each function, before it awaits anything else", () => {
    const demandedRoutes = [...changingRoutes, ...LOGGED_OPENINGS];
    const unchecked = demandedRoutes
      .filter((path) => !EXCEPTIONS[path])
      .flatMap(uncheckedFunctionsOf);

    expect(changingRoutes.length).toBeGreaterThanOrEqual(ORGANIZER_REQUESTS.length);
    expect(unchecked).toEqual([]);
  });

  it.each(Object.keys(CHECKING_HELPERS))("finds the check inside the helper %s", (helper) => {
    const path = `${helper.replace("@/", "src/")}.ts`;
    const source = parseSource(path);
    const names = importedNamesOf(source, { [CHECK_MODULE]: [CHECK] });

    expect(callsOneOf(source, names)).toBe(true);
  });
});
