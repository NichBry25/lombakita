/**
 * Tells whether another open branch carries a migration that origin/main does not have yet: one
 * branch at a time carries a migration.
 *
 * Run: npm run lk:schema-lane
 *
 * A branch holds the lane when its tree has a `.sql` file under `drizzle/` whose path is not in the
 * tree of origin/main. The lane frees itself once the migration is on origin/main, so a squash
 * merge frees it too. The command reads git refs only: it fetches origin and changes nothing else.
 */

import { pathToFileURL } from "node:url";

import { listOpenBranches, type OpenBranch } from "./open-branches";
import { MAIN_BRANCH_REF, runGit } from "./workspace";

const REFUSED = "LK REFUSED: ";
const MIGRATION_FOLDER = "drizzle";
const MIGRATION_EXTENSION = ".sql";

export interface SchemaLaneResult {
  exitCode: 0 | 1;
  lines: string[];
}

interface LaneHolder {
  branch: string;
  since: string;
  files: string[];
}

const migrationFilesIn = (folder: string, ref: string): string[] => {
  const listing = runGit(folder, [
    "ls-tree",
    "-r",
    "-z",
    "--name-only",
    ref,
    "--",
    MIGRATION_FOLDER,
  ]);
  return listing.split("\0").filter((path) => path.endsWith(MIGRATION_EXTENSION));
};

const filesMainDoesNotHave = (folder: string, ref: string): string[] => {
  const onMain = new Set(migrationFilesIn(folder, MAIN_BRANCH_REF));
  return migrationFilesIn(folder, ref)
    .filter((path) => !onMain.has(path))
    .sort();
};

const committerDateOfOldestAddition = (folder: string, ref: string, files: string[]): string => {
  const dates = runGit(folder, [
    "--literal-pathspecs",
    "log",
    "--no-renames",
    "--diff-filter=A",
    "--reverse",
    "--format=%cI",
    `${MAIN_BRANCH_REF}..${ref}`,
    "--",
    ...files,
  ]);
  return dates.split("\n")[0] ?? "";
};

const holderOf = (folder: string, branch: OpenBranch): LaneHolder | undefined => {
  const files = filesMainDoesNotHave(folder, branch.ref);
  if (files.length === 0) return undefined;
  return {
    branch: branch.name,
    since: committerDateOfOldestAddition(folder, branch.ref, files),
    files,
  };
};

const holdersAmong = (folder: string, branches: OpenBranch[]): LaneHolder[] => {
  const holders: LaneHolder[] = [];
  for (const branch of branches) {
    const holder = holderOf(folder, branch);
    if (holder !== undefined) holders.push(holder);
  }
  return holders;
};

const fetchOrigin = (folder: string): void => {
  runGit(folder, ["fetch", "--prune", "origin"]);
};

const checkSchemaLaneAfterFetch = (folder: string): SchemaLaneResult => {
  const currentBranch = runGit(folder, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const holders = holdersAmong(folder, listOpenBranches(folder));
  const others = holders.filter((holder) => holder.branch !== currentBranch);
  if (others.length > 0) {
    const lines = others.map(
      (holder) =>
        `${REFUSED}schema lane held by ${holder.branch} since ${holder.since}: ${holder.files.join(", ")}`,
    );
    return { exitCode: 1, lines };
  }
  const own = holders.find((holder) => holder.branch === currentBranch);
  if (own !== undefined) {
    return {
      exitCode: 0,
      lines: [`LK SCHEMA LANE HELD BY THIS BRANCH: ${own.branch} since ${own.since}`],
    };
  }
  return { exitCode: 0, lines: ["LK SCHEMA LANE FREE"] };
};

export const checkSchemaLane = (input: { folder: string }): SchemaLaneResult => {
  const { folder } = input;
  try {
    fetchOrigin(folder);
  } catch (error) {
    const reason = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
    return { exitCode: 1, lines: [`${REFUSED}git fetch origin failed: ${reason}`] };
  }
  return checkSchemaLaneAfterFetch(folder);
};

const main = (): void => {
  try {
    const folder = runGit(process.cwd(), ["rev-parse", "--show-toplevel"]);
    const result = checkSchemaLane({ folder });
    const print = result.exitCode === 0 ? console.log : console.error;
    for (const line of result.lines) print(line);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
