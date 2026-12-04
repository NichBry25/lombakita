/**
 * Before a pull request, tells how far the current branch is behind origin/main and which of its
 * files other open branches also change.
 *
 * Run: npm run lk:merge-check
 *
 * It reads only: it fetches origin and never merges, commits or switches anything. A file counts as
 * changed on another open branch when that branch differs from origin/main in it and the branch's
 * version of it appears nowhere in the history of origin/main, so a change that reached
 * origin/main through a squash merge is not an overlap, even after main changed the file again.
 */

import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { listOpenBranches, type OpenBranch } from "./open-branches";
import { MAIN_BRANCH_REF, runGit } from "./workspace";

const REFUSED = "LK REFUSED: ";
const MERGE_ADVICE = "merge it into the branch before the pull request";

export interface MergeCheckResult {
  exitCode: 0 | 1;
  lines: string[];
}

const namesOf = (listing: string): string[] => listing.split("\0").filter((path) => path !== "");

const filesChangedSinceMain = (folder: string, ref: string): string[] =>
  namesOf(runGit(folder, ["diff", "--name-only", "-z", `${MAIN_BRANCH_REF}...${ref}`]));

const differsFromMain = (folder: string, ref: string, file: string): boolean => {
  const outcome = spawnSync(
    "git",
    ["--literal-pathspecs", "diff", "--quiet", MAIN_BRANCH_REF, ref, "--", file],
    { cwd: folder, stdio: "ignore" },
  );
  return outcome.status === 1;
};

const blobOfFileOrUndefined = (folder: string, ref: string, file: string): string | undefined => {
  const listing = runGit(folder, [
    "--literal-pathspecs",
    "ls-tree",
    "--format=%(objectname)",
    ref,
    "--",
    file,
  ]);
  return listing === "" ? undefined : listing;
};

const mainHistoryHasBlobOfFile = (folder: string, blob: string, file: string): boolean => {
  const commit = runGit(folder, [
    "--literal-pathspecs",
    "log",
    "-1",
    "--format=%H",
    `--find-object=${blob}`,
    MAIN_BRANCH_REF,
    "--",
    file,
  ]);
  return commit !== "";
};

/** A deleted file has no blob to look for in main's history, so it counts by the first two tests alone. */
const changeOfFileIsNotOnMain = (folder: string, ref: string, file: string): boolean => {
  const blob = blobOfFileOrUndefined(folder, ref, file);
  if (blob === undefined) return true;
  return !mainHistoryHasBlobOfFile(folder, blob, file);
};

const filesWithChangeNotOnMain = (
  folder: string,
  branch: OpenBranch,
  ownFiles: string[],
): string[] => {
  const changedThere = new Set(filesChangedSinceMain(folder, branch.ref));
  return ownFiles.filter(
    (file) =>
      changedThere.has(file) &&
      differsFromMain(folder, branch.ref, file) &&
      changeOfFileIsNotOnMain(folder, branch.ref, file),
  );
};

const branchesChangingEachFile = (
  folder: string,
  ownFiles: string[],
  others: OpenBranch[],
): Map<string, string[]> => {
  const byFile = new Map<string, string[]>();
  for (const branch of others) {
    for (const file of filesWithChangeNotOnMain(folder, branch, ownFiles)) {
      byFile.set(file, [...(byFile.get(file) ?? []), branch.name]);
    }
  }
  return byFile;
};

const behindLineOf = (folder: string, branchName: string): string => {
  const behind = Number(runGit(folder, ["rev-list", "--count", `HEAD..${MAIN_BRANCH_REF}`]));
  const commits = behind === 1 ? "commit" : "commits";
  const line = `LK MERGE CHECK: ${branchName} is ${behind} ${commits} behind ${MAIN_BRANCH_REF}`;
  return behind > 0 ? `${line}; ${MERGE_ADVICE}` : line;
};

const filesDeletedSinceMain = (folder: string): Set<string> =>
  new Set(
    namesOf(
      runGit(folder, ["diff", "--name-only", "--diff-filter=D", "-z", `${MAIN_BRANCH_REF}...HEAD`]),
    ),
  );

/** A deleted file cannot be rerun, so it is named in an overlap line but left out of the rerun line. */
const overlapLinesOf = (byFile: Map<string, string[]>, deleted: Set<string>): string[] => {
  const files = [...byFile.keys()].sort();
  const overlaps = files.map(
    (file) => `LK OVERLAP: ${file} also changed on ${byFile.get(file)?.join(", ")}`,
  );
  if (files.length === 0) return [];
  const rerunnable = files.filter((file) => !deleted.has(file));
  if (rerunnable.length === 0) return overlaps;
  return [...overlaps, `LK RERUN: npx vitest related --run ${rerunnable.join(" ")}`];
};

const checkMergeAfterFetch = (folder: string): MergeCheckResult => {
  const branchName = runGit(folder, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const ownFiles = filesChangedSinceMain(folder, "HEAD");
  const others = listOpenBranches(folder).filter((branch) => branch.name !== branchName);
  const byFile = branchesChangingEachFile(folder, ownFiles, others);
  const overlapLines = overlapLinesOf(byFile, filesDeletedSinceMain(folder));
  const verdictLines =
    overlapLines.length > 0
      ? overlapLines
      : [`LK MERGE CHECK CLEAN: no file of ${branchName} is changed on another open branch`];
  return { exitCode: 0, lines: [behindLineOf(folder, branchName), ...verdictLines] };
};

export const checkMerge = (input: { folder: string }): MergeCheckResult => {
  const { folder } = input;
  if (runGit(folder, ["status", "--porcelain"]) !== "") {
    const line = `${REFUSED}commit or undo the changes in ${folder} before the merge check`;
    return { exitCode: 1, lines: [line] };
  }
  try {
    runGit(folder, ["fetch", "--prune", "origin"]);
  } catch (error) {
    const reason = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
    return { exitCode: 1, lines: [`${REFUSED}git fetch origin failed: ${reason}`] };
  }
  return checkMergeAfterFetch(folder);
};

const main = (): void => {
  try {
    const folder = runGit(process.cwd(), ["rev-parse", "--show-toplevel"]);
    const result = checkMerge({ folder });
    const print = result.exitCode === 0 ? console.log : console.error;
    for (const line of result.lines) print(line);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
