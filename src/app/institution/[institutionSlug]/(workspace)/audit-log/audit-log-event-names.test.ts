// @vitest-environment node

// Every event a service writes to the activity log of an institution has a name in both
// languages. The codes are read from the services, so a new one without a name fails here.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUDIT_LOG_WORDS } from "@/lib/language/words/audit-log-words";
import { auditEventName, auditEventSummary } from "./audit-event-display";

const SERVER_ROOT = path.join(process.cwd(), "src/server");
const MANUAL_ACTIONS_TABLE = /MANUAL_REPOST_AUDIT_ACTIONS = \{([\s\S]*?)\} as const/;

const serviceSources = (): { file: string; source: string }[] =>
  readdirSync(SERVER_ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.includes(".test."))
    .map((file) => ({ file, source: readFileSync(path.join(SERVER_ROOT, file), "utf8") }));

const quotedIn = (text: string): string[] =>
  Array.from(text.matchAll(/"([^"]+)"/g), (match) => match[1] ?? "");

/** The codes one insert can write, or null when the insert is of a shape this cannot read. */
const codesOfInsert = (source: string, start: number): string[] | null => {
  const block = source.slice(start, source.indexOf("});", start));
  const literal = /\baction: "([^"]+)"/.exec(block)?.[1];
  if (literal !== undefined) return [literal];

  const constant = /\baction: ([A-Z_]+),/.exec(block)?.[1];
  if (constant !== undefined) {
    const value = new RegExp(`const ${constant} = "([^"]+)"`).exec(source)?.[1];
    return value === undefined ? null : [value];
  }

  if (!/\baction,/.test(block)) return null;
  const unions = [...source.slice(0, start).matchAll(/\baction: ((?:"[^"]+"(?: \| )?)+),/g)];
  const union = unions.at(-1)?.[1];
  if (union !== undefined) return quotedIn(union);

  const table = MANUAL_ACTIONS_TABLE.exec(source)?.[1];
  return table === undefined ? null : quotedIn(table);
};

const eventsOfServices = (): { codes: string[]; unreadable: string[] } => {
  const codes = new Set<string>();
  const unreadable: string[] = [];
  for (const { file, source } of serviceSources()) {
    for (const match of source.matchAll(/insert\(institutionAuditLogs\)/g)) {
      const written = codesOfInsert(source, match.index);
      if (written === null) unreadable.push(file);
      for (const code of written ?? []) codes.add(code);
    }
  }
  return { codes: [...codes].sort(), unreadable };
};

const { codes, unreadable } = eventsOfServices();

describe("the events the services write to the activity log", () => {
  it("are read from every insert", () => {
    expect(unreadable).toEqual([]);
    expect(codes.length).toBeGreaterThanOrEqual(24);
    expect(codes).toContain("host_check.withdrawn");
    expect(codes).toContain("repost.claimed");
  });

  it("take a manual repost action from the one table", () => {
    const passed = serviceSources().flatMap(({ source }) =>
      Array.from(
        source.matchAll(/(?<!const )writeManualAuditRow\(\s*(?:\{[^}]*\}|\w+),\s*([\w.[\]]+)/g),
        (match) => match[1] ?? "",
      ),
    );

    expect(passed.length).toBeGreaterThan(0);
    for (const action of passed) expect(action).toMatch(/^MANUAL_REPOST_AUDIT_ACTIONS\b/);
  });

  it.each(codes)("names %s in both languages", (code) => {
    for (const language of ["id", "en"] as const) {
      expect(Object.keys(AUDIT_LOG_WORDS[language].eventNames)).toContain(code);
    }
  });

  it.each([
    [
      "host_check.withdrawn",
      "Permintaan pemeriksaan ditarik",
      "Check request withdrawn",
      "Draf lomba bisa diubah lagi.",
      "The competition draft can be edited again.",
    ],
    [
      "repost.claimed",
      "Repost diklaim",
      "Repost claimed",
      "Klaim penyelenggara atas repost ini disetujui.",
      "The organizer's claim on this repost was approved.",
    ],
  ])("words %s and its summary", (code, idName, enName, idSummary, enSummary) => {
    expect(auditEventName(code, "id")).toBe(idName);
    expect(auditEventName(code, "en")).toBe(enName);
    expect(auditEventSummary(code, {}, null, "id")).toBe(idSummary);
    expect(auditEventSummary(code, {}, null, "en")).toBe(enSummary);
  });
});
