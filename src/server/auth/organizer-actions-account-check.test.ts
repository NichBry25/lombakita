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
import { POST as publishCabang } from "@/app/api/v1/institutions/[institutionSlug]/competitions/[competitionId]/results/publish/route";
import { SESSION_USER_HEADER } from "@/lib/session/session-fetch";

const SESSION_ACCOUNT = "user_1";
const OTHER_ACCOUNT = "user_2";

const competitionParams = { institutionSlug: "lk-univ", competitionId: "comp_1" };
const registrationParams = { ...competitionParams, registrationId: "reg_1" };
const proofParams = { ...competitionParams, proofId: "proof_1" };
const requestParams = { ...competitionParams, requestId: "request_1" };

type ChangingFunction = {
  name: string;
  method: "POST" | "PUT" | "PATCH";
  body: Record<string, unknown>;
  send: (request: Request) => Promise<Response>;
  reaches: keyof typeof services;
};

const CHANGING_FUNCTIONS: ChangingFunction[] = [
  {
    name: "POST competitions",
    method: "POST",
    body: { institutionSlug: "lk-univ", title: "Lomba Coding 2026", topics: ["law"] },
    send: (request) => createCompetition(request),
    reaches: "createCompetitionDraft",
  },
  {
    name: "PATCH document-requests/[requestId]",
    method: "PATCH",
    body: { action: "cancel" },
    send: (request) => changeDocumentRequest(request, { params: Promise.resolve(requestParams) }),
    reaches: "cancelDocumentRequest",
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
    name: "PATCH payment-proofs/[proofId]",
    method: "PATCH",
    body: { action: "verify" },
    send: (request) => decidePaymentProof(request, { params: Promise.resolve(proofParams) }),
    reaches: "verifyManualPaymentProof",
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
    name: "POST results/publish",
    method: "POST",
    body: { categoryId: "cat_1" },
    send: (request) => publishCabang(request, { params: Promise.resolve(competitionParams) }),
    reaches: "publishCabangResults",
  },
];

const requestNaming = (account: string, { method, body }: ChangingFunction): Request =>
  new Request("http://localhost/api/v1", {
    method,
    headers: { "content-type": "application/json", [SESSION_USER_HEADER]: account },
    body: JSON.stringify(body),
  });

describe("an organizer action sent for another account", () => {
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

  it.each(CHANGING_FUNCTIONS)("$name refuses it and calls no service", async (changing) => {
    const response = await changing.send(requestNaming(OTHER_ACCOUNT, changing));

    const calledServices = Object.entries(services)
      .filter(([, service]) => service.mock.calls.length > 0)
      .map(([name]) => name);
    expect(calledServices).toEqual([]);
    expect(response.status).toBe(409);
    const payload = await response.json();
    expect(payload.error.code).toBe("session_user_mismatch");
  });

  // Without this, a body that a route refuses on its own would leave the services uncalled too.
  it.each(CHANGING_FUNCTIONS)("$name reaches its service for the own account", async (changing) => {
    await changing.send(requestNaming(SESSION_ACCOUNT, changing));

    expect(services[changing.reaches]).toHaveBeenCalled();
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

const changesSomething = (source: ts.SourceFile): boolean =>
  source.statements.flatMap(exportedNamesOf).some((name) => CHANGING_METHODS.includes(name));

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

const isChecked = (source: ts.SourceFile): boolean => {
  const names = importedNamesOf(source, { [CHECK_MODULE]: [CHECK], ...CHECKING_HELPERS });
  return callsOneOf(source, names);
};

describe("every changing route of institutions and competitions", () => {
  const changingRoutes = ROUTE_ROOTS.flatMap(routeFilesUnder).filter((path) =>
    changesSomething(parseSource(path)),
  );

  it("checks the account of the page, itself or through a named helper", () => {
    const unchecked = changingRoutes.filter(
      (path) => !EXCEPTIONS[path] && !isChecked(parseSource(path)),
    );

    expect(changingRoutes.length).toBeGreaterThanOrEqual(CHANGING_FUNCTIONS.length);
    expect(unchecked).toEqual([]);
  });

  it.each(Object.keys(CHECKING_HELPERS))("finds the check inside the helper %s", (helper) => {
    const path = `${helper.replace("@/", "src/")}.ts`;
    const source = parseSource(path);
    const names = importedNamesOf(source, { [CHECK_MODULE]: [CHECK] });

    expect(callsOneOf(source, names)).toBe(true);
  });
});
