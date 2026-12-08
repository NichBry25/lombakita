import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/public-winners-read");

import { and, eq, ne } from "drizzle-orm";
import {
  legalVersionCoversPublicWinners,
  publicWinnerNameFor,
} from "@/lib/competitions/public-winner-rules";
import { getDb, type Database } from "@/server/db/client";
import {
  candidateProfiles,
  competitionRegistrations,
  competitionResults,
  teams,
  users,
} from "@/server/db/schema";

export type PublicWinnerLine =
  | { kind: "individual"; resultLabel: string; name: string }
  | { kind: "team"; resultLabel: string; teamName: string; memberNames: string[] };

const labelCollator = new Intl.Collator("id", { numeric: true });

const selectPublishedRegistrationRows = (db: Database, competitionId: string) =>
  db
    .select({
      registrationId: competitionRegistrations.id,
      categoryId: competitionRegistrations.categoryId,
      teamId: competitionRegistrations.teamId,
      teamName: teams.name,
      resultLabel: competitionResults.resultLabel,
      isWinner: competitionResults.isWinner,
      firstPublishedAt: competitionResults.firstPublishedAt,
      legalVersion: competitionRegistrations.legalVersion,
      accountStatus: users.status,
      fullName: candidateProfiles.fullName,
      dateOfBirth: candidateProfiles.dateOfBirth,
    })
    .from(competitionResults)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, competitionResults.registrationId),
    )
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .leftJoin(candidateProfiles, eq(candidateProfiles.userId, users.id))
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .where(
      and(
        eq(competitionResults.competitionId, competitionId),
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionResults.resultStatus, "published"),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

type PublishedRow = Awaited<ReturnType<typeof selectPublishedRegistrationRows>>[number];

type WinnerEntry = {
  categoryId: string;
  teamId: string | null;
  teamName: string | null;
  rows: PublishedRow[];
};

const groupRowsIntoEntries = (rows: PublishedRow[]): WinnerEntry[] => {
  const entries: WinnerEntry[] = [];
  const entryByTeamId = new Map<string, WinnerEntry>();

  for (const row of rows) {
    if (row.teamId === null) {
      entries.push({ categoryId: row.categoryId, teamId: null, teamName: null, rows: [row] });
      continue;
    }

    const teamEntry = entryByTeamId.get(row.teamId);
    if (teamEntry) {
      teamEntry.rows.push(row);
      continue;
    }

    const newTeamEntry = {
      categoryId: row.categoryId,
      teamId: row.teamId,
      teamName: row.teamName,
      rows: [row],
    };
    entryByTeamId.set(row.teamId, newTeamEntry);
    entries.push(newTeamEntry);
  }

  return entries;
};

const isMarkedWinnerEntry = (entry: WinnerEntry): boolean =>
  entry.rows.every((row) => row.isWinner);

type PassingRow = PublishedRow & { fullName: string; dateOfBirth: string };

const passesIndividualRules = (row: PublishedRow): row is PassingRow => {
  if (!legalVersionCoversPublicWinners(row.legalVersion)) return false;
  if (row.accountStatus === "deactivated") return false;
  if (row.fullName === null || row.dateOfBirth === null) return false;
  return true;
};

const publicNameOf = (row: PassingRow): string =>
  publicWinnerNameFor(row.fullName, row.dateOfBirth, row.firstPublishedAt);

const compareIds = (first: string, second: string): number => {
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
};

const compareTimesNullLast = (first: Date | null, second: Date | null): number => {
  if (first === null && second === null) return 0;
  if (first === null) return 1;
  if (second === null) return -1;
  return first.getTime() - second.getTime();
};

const compareRows = (first: PublishedRow, second: PublishedRow): number => {
  const byLabel = labelCollator.compare(first.resultLabel ?? "", second.resultLabel ?? "");
  if (byLabel !== 0) return byLabel;
  const byTime = compareTimesNullLast(first.firstPublishedAt, second.firstPublishedAt);
  if (byTime !== 0) return byTime;
  return compareIds(first.registrationId, second.registrationId);
};

const earliestFirstPublishedAt = (rows: PublishedRow[]): Date | null =>
  rows
    .map((row) => row.firstPublishedAt)
    .reduce<Date | null>((earliest, time) => {
      return compareTimesNullLast(earliest, time) <= 0 ? earliest : time;
    }, null);

const lowestRegistrationId = (rows: PublishedRow[]): string =>
  rows.map((row) => row.registrationId).reduce((lowest, id) => (id < lowest ? id : lowest));

const compareEntries = (first: WinnerEntry, second: WinnerEntry): number => {
  const byLabel = labelCollator.compare(
    first.rows[0]!.resultLabel ?? "",
    second.rows[0]!.resultLabel ?? "",
  );
  if (byLabel !== 0) return byLabel;
  const byTime = compareTimesNullLast(
    earliestFirstPublishedAt(first.rows),
    earliestFirstPublishedAt(second.rows),
  );
  if (byTime !== 0) return byTime;
  return compareIds(lowestRegistrationId(first.rows), lowestRegistrationId(second.rows));
};

const toIndividualLine = (resultLabel: string, name: string): PublicWinnerLine => ({
  kind: "individual",
  resultLabel,
  name,
});

const toTeamLine = (
  resultLabel: string,
  teamName: string,
  memberNames: string[],
): PublicWinnerLine => ({
  kind: "team",
  resultLabel,
  teamName,
  memberNames,
});

const toLineOrNull = (entry: WinnerEntry): PublicWinnerLine | null => {
  const resultLabel = entry.rows[0]!.resultLabel ?? "";

  if (entry.teamId === null) {
    const [row] = entry.rows;
    if (!row || !passesIndividualRules(row)) return null;
    return toIndividualLine(resultLabel, publicNameOf(row));
  }

  if (entry.teamName === null) return null;
  const passingRows = entry.rows.filter(passesIndividualRules);
  if (passingRows.length === 0) return null;
  const memberNames = passingRows.map(publicNameOf).sort(labelCollator.compare);
  return toTeamLine(resultLabel, entry.teamName, memberNames);
};

/**
 * The winner lines of a competition's cabang, keyed by cabang id, with every privacy rule applied
 * here so that a caller can only receive display strings. The caller has already shown the
 * competition public, so this read applies no visibility rule of its own.
 */
export const loadPublicWinnerLines = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<Record<string, PublicWinnerLine[]>> => {
  const rows = await selectPublishedRegistrationRows(db, competitionId);
  const entries = groupRowsIntoEntries(rows).filter(isMarkedWinnerEntry);
  for (const entry of entries) entry.rows.sort(compareRows);
  entries.sort(compareEntries);

  const linesByCategoryId: Record<string, PublicWinnerLine[]> = {};
  for (const entry of entries) {
    const line = toLineOrNull(entry);
    if (line === null) continue;
    linesByCategoryId[entry.categoryId] ??= [];
    linesByCategoryId[entry.categoryId]!.push(line);
  }
  return linesByCategoryId;
};
