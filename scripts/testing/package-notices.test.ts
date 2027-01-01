import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { KNOWN_PACKAGE_NOTICES } from "./known-package-notices";
import { judgeReports, NPM_AUDIT_ARGUMENTS, outputOf, type KnownNotice } from "./package-notices";

type AuditReport = { vulnerabilities: Record<string, { via: unknown[] }> };
type Fixture = { live: AuditReport; all: AuditReport };

const FIXTURE = JSON.parse(
  readFileSync(resolve(process.cwd(), "scripts/testing/fixtures/package-notices.json"), "utf8"),
) as Fixture;

const knownNotice = (advisory: string, packageName: string, onLiveSite = true): KnownNotice => ({
  advisory,
  packageName,
  onLiveSite,
  reason: "Known in this test.",
});

// Every notice of the live cut, and every high or critical one of the cut of all packages.
const KNOWN: readonly KnownNotice[] = [
  knownNotice("GHSA-r9w7-75q6-r884", "cron-parser"),
  knownNotice("GHSA-rfgr-cjwv-66j6", "semver"),
  knownNotice("GHSA-wp8c-jm64-5g84", "parse5", false),
  knownNotice("GHSA-5gmw-xhrv-c9v3", "tinypool", false),
  knownNotice("GHSA-85c8-ppgw-ccpr", "tinypool", false),
];

const NEW_URL = "https://github.com/advisories/GHSA-2222-3333-4444";

const newNotice = (severity: string) => ({
  name: "left-pad",
  title: "A notice that nobody has read",
  url: NEW_URL,
  severity,
});

const withNotice = (report: AuditReport, notice: unknown): AuditReport => ({
  ...report,
  vulnerabilities: { ...report.vulnerabilities, "left-pad": { via: [notice] } },
});

const judge = (fixture: Fixture, known: readonly KnownNotice[] = KNOWN) => {
  const reports = { live: JSON.stringify(fixture.live), all: JSON.stringify(fixture.all) };
  return outputOf(judgeReports(reports, known));
};

describe("a report with only known notices", () => {
  it("passes", () => {
    const { exitCode, lines } = judge(FIXTURE);

    expect(lines).toEqual(["PASS: every counted notice is known."]);
    expect(exitCode).toBe(0);
  });
});

describe("a notice that is not known", () => {
  it("fails at moderate on a live package and is named", () => {
    const live = withNotice(FIXTURE.live, newNotice("moderate"));
    const all = withNotice(FIXTURE.all, newNotice("moderate"));

    const { exitCode, lines } = judge({ live, all });

    expect(exitCode).toBe(1);
    expect(lines).toEqual([
      "FAIL: 1 notice(s) that the known list does not hold.",
      "  left-pad, moderate, on the live site",
      "    A notice that nobody has read",
      `    ${NEW_URL}`,
    ]);
  });

  it("passes at moderate outside the live packages", () => {
    const all = withNotice(FIXTURE.all, newNotice("moderate"));

    expect(judge({ live: FIXTURE.live, all }).exitCode).toBe(0);
  });

  it.each(["high", "critical"])("fails at %s outside the live packages", (severity) => {
    const all = withNotice(FIXTURE.all, newNotice(severity));

    const { exitCode, lines } = judge({ live: FIXTURE.live, all });

    expect(exitCode).toBe(1);
    expect(lines).toContain(`  left-pad, ${severity}, not on the live site`);
    expect(lines).toContain(`    ${NEW_URL}`);
  });

  it.each(["info", "low"])("fails at %s on a live package", (severity) => {
    const live = withNotice(FIXTURE.live, newNotice(severity));

    expect(judge({ live, all: FIXTURE.all }).exitCode).toBe(1);
  });

  it("fails when its advisory id is known under another package name", () => {
    const known = KNOWN.map((entry) =>
      entry.packageName === "semver" ? { ...entry, packageName: "semver-fork" } : entry,
    );

    const { exitCode, lines } = judge(FIXTURE, known);

    expect(exitCode).toBe(1);
    expect(lines).toContain("  semver, moderate, on the live site");
  });
});

describe("a known entry that no report holds", () => {
  it("is named as one to remove and the check passes", () => {
    const known = [...KNOWN, knownNotice("GHSA-5555-6666-7777", "gone-package")];

    const { exitCode, lines } = judge(FIXTURE, known);

    expect(lines).toContain("Remove from the known list: GHSA-5555-6666-7777 gone-package");
    expect(exitCode).toBe(0);
  });

  it("is not named while a report holds it at an uncounted severity", () => {
    const known = [...KNOWN, knownNotice("GHSA-82fw-gwwq-j7x9", "@vitest/mocker")];

    expect(judge(FIXTURE, known).lines).toEqual(["PASS: every counted notice is known."]);
  });
});

describe("a notice known for test packages", () => {
  it("fails and is named when the live packages have it", () => {
    const parse5 = FIXTURE.all.vulnerabilities.parse5!;
    const vulnerabilities = { ...FIXTURE.live.vulnerabilities, parse5 };
    const live = { ...FIXTURE.live, vulnerabilities };

    const { exitCode, lines } = judge({ live, all: FIXTURE.all });

    expect(exitCode).toBe(1);
    expect(lines).toContain("  parse5, high, on the live site");
  });

  it("passes while only the report of all packages holds it", () => {
    expect(judge(FIXTURE).exitCode).toBe(0);
  });
});

describe("reports that hold none of the known notices", () => {
  const empty = { auditReportVersion: 2, vulnerabilities: {} };

  it("are refused while the known list holds an entry", () => {
    expect(judge({ live: empty, all: empty }).exitCode).toBe(2);
  });

  it("pass when the known list is empty", () => {
    expect(judge({ live: empty, all: empty }, []).exitCode).toBe(0);
  });

  it("are refused for an empty live report beside a good report of all packages", () => {
    const { exitCode, lines } = judge({ live: empty, all: FIXTURE.all });

    expect(exitCode).toBe(2);
    expect(lines.join("\n")).toContain("the report of the live packages");
  });

  it("are refused for an empty report of all packages beside a good live report", () => {
    const { exitCode, lines } = judge({ live: FIXTURE.live, all: empty });

    expect(exitCode).toBe(2);
    expect(lines.join("\n")).toContain("the report of all packages");
  });

  it("pass for an empty live report while no known notice is on the live site", () => {
    const knownOffTheLiveSite = KNOWN.filter((entry) => !entry.onLiveSite);

    expect(judge({ live: empty, all: FIXTURE.all }, knownOffTheLiveSite).exitCode).toBe(0);
  });
});

describe("the two calls of npm", () => {
  it("ask the registry, as JSON, for the live packages and then for all packages", () => {
    const { live, all } = NPM_AUDIT_ARGUMENTS;

    expect(live).toContain("--offline=false");
    expect(live).toContain("--json");
    expect(live).toContain("--omit=dev");
    expect(all).toContain("--offline=false");
    expect(all).toContain("--json");
    expect(all).toContain("--include=dev");
  });
});

describe("the nightly job", () => {
  const workflow = readFileSync(
    resolve(process.cwd(), ".github/workflows/nightly-probes.yml"),
    "utf8",
  );

  /** The lines of one job: everything under its key that is indented deeper than the key. */
  const jobLines = (jobKey: string): string[] => {
    const lines = workflow.split("\n");
    const start = lines.indexOf(`  ${jobKey}:`);
    if (start === -1) return [];

    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => /^ {0,2}\S/.test(line));
    const body = end === -1 ? rest : rest.slice(0, end);
    return body.map((line) => line.trim());
  };

  it("holds the job and its command", () => {
    const job = jobLines("package-notices");

    expect(job).toContain("name: package notices");
    expect(job).toContain("run: npm run verify:package-notices");
  });

  it("can neither be skipped nor fail without turning the run red", () => {
    const job = jobLines("package-notices");

    expect(job.filter((line) => /^(- )?if:/.test(line))).toEqual([]);
    expect(job.filter((line) => /^(- )?continue-on-error:/.test(line))).toEqual([]);
  });
});

describe("a report that cannot be read", () => {
  const readable = JSON.stringify({ auditReportVersion: 2, vulnerabilities: {} });
  const holdingPackage = (vulnerability: unknown): string =>
    JSON.stringify({ auditReportVersion: 2, vulnerabilities: { "left-pad": vulnerability } });
  const holding = (notice: unknown): string => holdingPackage({ via: [notice] });
  const usable = newNotice("moderate");

  const unreadable: [string, string | undefined, string][] = [
    ["no text at all", undefined, "is missing"],
    ["empty text", "", "is missing"],
    ["text that is no JSON", "npm error audit endpoint", "is no JSON"],
    ["the key error", '{"error":{"code":"ENOTFOUND"}}', "holds the key error"],
    [
      "the key error beside vulnerabilities",
      '{"error":{},"vulnerabilities":{}}',
      "holds the key error",
    ],
    ["no vulnerabilities", '{"auditReportVersion":2}', "holds no vulnerabilities object"],
    ["a list", "[]", "holds no vulnerabilities object"],
    [
      "an audit report version other than 2",
      '{"auditReportVersion":3,"vulnerabilities":{}}',
      "is not of audit report version 2",
    ],
    ["a package without a via list", holdingPackage({}), "holds a package without a via list"],
    ["an empty via list", holdingPackage({ via: [] }), "holds a package with an empty via list"],
    [
      "a via string without its package",
      holding("gone-package"),
      "holds a via list that names a package it lacks: gone-package",
    ],
    ["a notice that is a number", holding(7), "holds a notice that is not an object"],
    [
      "a notice without a url",
      holding({ ...usable, url: undefined }),
      "holds a notice without an advisory id",
    ],
    [
      "a url without an advisory id",
      holding({ ...usable, url: "https://github.com/advisories/" }),
      "holds a notice without an advisory id",
    ],
    [
      "a notice without a package name",
      holding({ ...usable, name: undefined }),
      "holds a notice without a package name: GHSA-2222-3333-4444",
    ],
    [
      "a notice without a severity",
      holding({ ...usable, severity: undefined }),
      "holds a notice without a known severity: GHSA-2222-3333-4444",
    ],
    [
      "an unknown severity",
      holding({ ...usable, severity: "severe" }),
      "holds a notice without a known severity: GHSA-2222-3333-4444",
    ],
  ];

  it.each(unreadable)("is refused when the live report has %s", (_case, live, reason) => {
    const output = outputOf(judgeReports({ live, all: readable }, KNOWN));

    expect(output).toEqual({
      exitCode: 2,
      lines: [`REFUSED: The report of the live packages ${reason}.`],
    });
  });

  it.each(unreadable)("is refused when the report of all packages has %s", (_case, all, reason) => {
    const output = outputOf(judgeReports({ live: readable, all }, KNOWN));

    expect(output).toEqual({
      exitCode: 2,
      lines: [`REFUSED: The report of all packages ${reason}.`],
    });
  });
});

describe("the script run as a process of its own", () => {
  const script = resolve(process.cwd(), "scripts/testing/package-notices.ts");
  const folders: string[] = [];

  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  const reportHolding = (entries: readonly KnownNotice[]) => {
    const vulnerabilities: AuditReport["vulnerabilities"] = {};
    for (const { advisory, packageName } of entries) {
      const url = `https://github.com/advisories/${advisory}`;
      const notice = { name: packageName, title: "A known notice", url, severity: "moderate" };
      (vulnerabilities[packageName] ??= { via: [] }).via.push(notice);
    }
    return { auditReportVersion: 2, vulnerabilities };
  };
  const live = reportHolding(KNOWN_PACKAGE_NOTICES.filter((entry) => entry.onLiveSite));
  const all = reportHolding(KNOWN_PACKAGE_NOTICES);

  /** A folder with a program named npm, which prints one text per call and ends as npm does. */
  const folderWithNpmPrinting = (liveText: string, allText: string): string => {
    const folder = mkdtempSync(join(tmpdir(), "package-notices-"));
    folders.push(folder);
    const program = [
      "#!/bin/sh",
      'case "$*" in',
      '  *--omit=dev*) cat "$(dirname "$0")/live.txt" ;;',
      '  *) cat "$(dirname "$0")/all.txt" ;;',
      "esac",
      "exit 1",
    ].join("\n");
    writeFileSync(join(folder, "npm"), program, { mode: 0o755 });
    writeFileSync(join(folder, "live.txt"), liveText);
    writeFileSync(join(folder, "all.txt"), allText);
    return folder;
  };

  const runScript = (liveText: string, allText: string) => {
    const folder = folderWithNpmPrinting(liveText, allText);
    const env = { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}` };
    const run = spawnSync(process.execPath, ["--import", "tsx", script], { env, encoding: "utf8" });
    return { exitCode: run.status, output: run.stdout };
  };

  it("ends with 0 for only known notices", () => {
    const { exitCode } = runScript(JSON.stringify(live), JSON.stringify(all));

    expect(exitCode).toBe(0);
  });

  it("ends with 1 and names a new notice that only the live text holds", () => {
    const liveWithNew = withNotice(live, newNotice("moderate"));

    const { exitCode, output } = runScript(JSON.stringify(liveWithNew), JSON.stringify(all));

    expect(exitCode).toBe(1);
    expect(output).toContain("  left-pad, moderate, on the live site");
  });

  it("ends with 0 for the same notice only in the text of all packages", () => {
    const allWithNew = withNotice(all, newNotice("moderate"));

    const { exitCode } = runScript(JSON.stringify(live), JSON.stringify(allWithNew));

    expect(exitCode).toBe(0);
  });

  it("ends with 2 when npm prints nothing", () => {
    const { exitCode } = runScript("", "");

    expect(exitCode).toBe(2);
  });
});
