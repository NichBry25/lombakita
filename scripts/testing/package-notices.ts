/**
 * Fails when npm holds a security notice that the known list does not.
 *
 *   npm run verify:package-notices
 *
 * The packages the site and the worker run on are judged at every severity. All other packages are
 * judged at high and critical only. Exit code 1 is a notice that is not known, or one known for test
 * packages that the live site now has. Exit code 2 is a report that cannot be trusted, which is
 * never a pass.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { KNOWN_PACKAGE_NOTICES } from "./known-package-notices";

export type KnownNotice = {
  readonly advisory: string;
  readonly packageName: string;
  /** False while only the test and build packages have the notice. */
  readonly onLiveSite: boolean;
  readonly reason: string;
};

/** The text npm printed for each of the two readings, absent when it printed nothing. */
export type AuditReports = {
  readonly live: string | undefined;
  readonly all: string | undefined;
};

type Severity = "info" | "low" | "moderate" | "high" | "critical";

type Notice = {
  readonly advisory: string;
  readonly packageName: string;
  readonly severity: Severity;
  readonly title: string;
  readonly url: string;
};

type PlacedNotice = Notice & { readonly onLiveSite: boolean };

export type Verdict =
  | { readonly outcome: "refused"; readonly refusal: string }
  | {
      readonly outcome: "judged";
      readonly unknown: readonly PlacedNotice[];
      readonly reachedLiveSite: readonly PlacedNotice[];
      readonly toRemove: readonly KnownNotice[];
    };

/**
 * The flags outrank the settings of the machine: npm set to offline reports no notices, and
 * NODE_ENV=production leaves the test packages out.
 */
export const NPM_AUDIT_ARGUMENTS: {
  readonly live: readonly string[];
  readonly all: readonly string[];
} = {
  live: ["audit", "--offline=false", "--omit=dev", "--json"],
  all: ["audit", "--offline=false", "--include=dev", "--json"],
};

const SEVERITIES: readonly Severity[] = ["info", "low", "moderate", "high", "critical"];
const SEVERITIES_COUNTED_OFF_THE_LIVE_SITE: readonly Severity[] = ["high", "critical"];
const ADVISORY_AT_END_OF_URL = /GHSA(-[0-9a-z]{4}){3}$/;
const LIVE_REPORT_NAME = "the live packages";
const ALL_REPORT_NAME = "all packages";

class UnreadableReport extends Error {}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const identityOf = (notice: { advisory: string; packageName: string }): string =>
  `${notice.advisory} ${notice.packageName}`;

const noticeOf = (entry: unknown): Notice => {
  if (!isObject(entry)) throw new UnreadableReport("holds a notice that is not an object");

  const { url, name, severity, title } = entry;
  const advisory = typeof url === "string" ? ADVISORY_AT_END_OF_URL.exec(url)?.[0] : undefined;
  if (typeof url !== "string" || advisory === undefined) {
    throw new UnreadableReport("holds a notice without an advisory id");
  }
  if (typeof name !== "string" || name === "") {
    throw new UnreadableReport(`holds a notice without a package name: ${advisory}`);
  }
  const knownSeverity = SEVERITIES.find((candidate) => candidate === severity);
  if (knownSeverity === undefined) {
    throw new UnreadableReport(`holds a notice without a known severity: ${advisory}`);
  }

  return {
    advisory,
    packageName: name,
    severity: knownSeverity,
    title: typeof title === "string" ? title : "",
    url,
  };
};

const parsedReport = (text: string | undefined): unknown => {
  if (text === undefined || text.trim() === "") throw new UnreadableReport("is missing");

  try {
    return JSON.parse(text);
  } catch {
    throw new UnreadableReport("is no JSON");
  }
};

/** A string in a via list points at another package of the report, so it is not a notice. */
const noticesOfPackage = (
  vulnerability: unknown,
  packagesOfReport: Record<string, unknown>,
): Notice[] => {
  if (!isObject(vulnerability) || !Array.isArray(vulnerability.via)) {
    throw new UnreadableReport("holds a package without a via list");
  }
  if (vulnerability.via.length === 0) {
    throw new UnreadableReport("holds a package with an empty via list");
  }
  const pointers = vulnerability.via.filter((entry) => typeof entry === "string");
  const lost = pointers.find((pointer) => !Object.hasOwn(packagesOfReport, pointer));
  if (lost !== undefined) {
    throw new UnreadableReport(`holds a via list that names a package it lacks: ${lost}`);
  }

  return vulnerability.via.filter((entry) => typeof entry !== "string").map(noticeOf);
};

const noticesOfReport = (text: string | undefined): Notice[] => {
  const report = parsedReport(text);
  if (isObject(report) && "error" in report) throw new UnreadableReport("holds the key error");
  if (!isObject(report) || !isObject(report.vulnerabilities)) {
    throw new UnreadableReport("holds no vulnerabilities object");
  }
  if (report.auditReportVersion !== 2) {
    throw new UnreadableReport("is not of audit report version 2");
  }

  const packages = report.vulnerabilities;
  return Object.values(packages).flatMap((entry) => noticesOfPackage(entry, packages));
};

const readNotices = (reportName: string, text: string | undefined): Notice[] => {
  try {
    return noticesOfReport(text);
  } catch (error) {
    if (!(error instanceof UnreadableReport)) throw error;
    throw new UnreadableReport(`The report of ${reportName} ${error.message}.`);
  }
};

const holdsNoneOf = (notices: readonly Notice[], expected: readonly KnownNotice[]): boolean => {
  if (expected.length === 0) return false;

  const heldIdentities = new Set(notices.map(identityOf));
  return !expected.some((entry) => heldIdentities.has(identityOf(entry)));
};

const noKnownNoticeRefusal = (reportName: string): Verdict => ({
  outcome: "refused",
  refusal:
    `npm reported none of the known notices in the report of ${reportName}, ` +
    "so it probably did not look. " +
    "If they are truly all repaired, empty the known list by hand.",
});

const compareReports = (
  liveNotices: readonly Notice[],
  allNotices: readonly Notice[],
  known: readonly KnownNotice[],
): Verdict => {
  const liveIdentities = new Set(liveNotices.map(identityOf));
  const knownIdentities = new Set(known.map(identityOf));
  const heldIdentities = new Set([...liveNotices, ...allNotices].map(identityOf));
  const knownOnLiveSite = known.filter((entry) => entry.onLiveSite);
  if (holdsNoneOf(liveNotices, knownOnLiveSite)) return noKnownNoticeRefusal(LIVE_REPORT_NAME);
  if (holdsNoneOf(allNotices, known)) return noKnownNoticeRefusal(ALL_REPORT_NAME);

  const countedOffTheLiveSite = allNotices.filter(
    (notice) =>
      !liveIdentities.has(identityOf(notice)) &&
      SEVERITIES_COUNTED_OFF_THE_LIVE_SITE.includes(notice.severity),
  );
  const counted = [...liveNotices, ...countedOffTheLiveSite];
  const countedOnce = new Map(counted.map((notice) => [identityOf(notice), notice]));
  const placed = [...countedOnce.values()].map((notice) => ({
    ...notice,
    onLiveSite: liveIdentities.has(identityOf(notice)),
  }));

  const unknown = placed.filter((notice) => !knownIdentities.has(identityOf(notice)));
  const knownOffTheLiveSite = new Set(known.filter((entry) => !entry.onLiveSite).map(identityOf));
  const reachedLiveSite = placed.filter(
    (notice) => notice.onLiveSite && knownOffTheLiveSite.has(identityOf(notice)),
  );
  const toRemove = known.filter((entry) => !heldIdentities.has(identityOf(entry)));

  return { outcome: "judged", unknown, reachedLiveSite, toRemove };
};

export const judgeReports = (reports: AuditReports, known: readonly KnownNotice[]): Verdict => {
  try {
    const liveNotices = readNotices(LIVE_REPORT_NAME, reports.live);
    const allNotices = readNotices(ALL_REPORT_NAME, reports.all);
    return compareReports(liveNotices, allNotices, known);
  } catch (error) {
    if (!(error instanceof UnreadableReport)) throw error;
    return { outcome: "refused", refusal: error.message };
  }
};

const linesOfNotice = (notice: PlacedNotice): string[] => [
  `  ${notice.packageName}, ${notice.severity}, ${notice.onLiveSite ? "on the live site" : "not on the live site"}`,
  `    ${notice.title}`,
  `    ${notice.url}`,
];

const linesOfFailure = (failure: string, notices: readonly PlacedNotice[]): string[] => {
  if (notices.length === 0) return [];
  return [`FAIL: ${notices.length} notice(s) ${failure}.`, ...notices.flatMap(linesOfNotice)];
};

export const outputOf = (verdict: Verdict): { exitCode: 0 | 1 | 2; lines: string[] } => {
  if (verdict.outcome === "refused") {
    return { exitCode: 2, lines: [`REFUSED: ${verdict.refusal}`] };
  }

  const removalLines = verdict.toRemove.map(
    (entry) => `Remove from the known list: ${entry.advisory} ${entry.packageName}`,
  );
  const failureLines = [
    ...linesOfFailure("that the known list does not hold", verdict.unknown),
    ...linesOfFailure(
      "known for test packages have reached the live site",
      verdict.reachedLiveSite,
    ),
  ];
  if (failureLines.length === 0) {
    return { exitCode: 0, lines: [...removalLines, "PASS: every counted notice is known."] };
  }

  return { exitCode: 1, lines: [...removalLines, ...failureLines] };
};

/** npm ends with code 1 when notices exist, so only the text it prints is read. */
const readNpmAudit = (auditArguments: readonly string[]): string | undefined => {
  const run = spawnSync("npm", [...auditArguments], { encoding: "utf8" });
  return run.stdout ?? undefined;
};

const main = (): void => {
  const reports = {
    live: readNpmAudit(NPM_AUDIT_ARGUMENTS.live),
    all: readNpmAudit(NPM_AUDIT_ARGUMENTS.all),
  };
  const { exitCode, lines } = outputOf(judgeReports(reports, KNOWN_PACKAGE_NOTICES));

  for (const line of lines) console.log(line);
  process.exitCode = exitCode;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
