/**
 * Lists the branches other work may still be building on, for the schema lane and the merge check.
 *
 * A branch is open when a worktree of this machine has it checked out, or when it is a
 * remote-tracking branch of origin. A local branch that no worktree has checked out is not open:
 * old local branches linger after a rebase and would hold the schema lane forever. A branch that is
 * both local and on origin is one branch, read through its local ref. `main` and the `HEAD` of
 * origin are never open.
 */

import { canonical, listWorktrees, runGit } from "./workspace";

const LOCAL_PREFIX = "refs/heads/";
const ORIGIN_PREFIX = "refs/remotes/origin/";
const NEVER_OPEN = new Set(["HEAD", "main"]);

export interface OpenBranch {
  name: string;
  /** The full ref to read the branch by: the local branch when a worktree has it checked out. */
  ref: string;
  /** Whether the worktree at `repositoryRoot` has this branch checked out. */
  checkedOutHere: boolean;
}

const isOpenName = (name: string): boolean => !NEVER_OPEN.has(name);

const originBranchNames = (repositoryRoot: string): string[] => {
  const refs = runGit(repositoryRoot, ["for-each-ref", "--format=%(refname)", ORIGIN_PREFIX]);
  return refs
    .split("\n")
    .filter((ref) => ref !== "")
    .map((ref) => ref.slice(ORIGIN_PREFIX.length))
    .filter(isOpenName);
};

const branchesCheckedOutInWorktrees = (repositoryRoot: string): OpenBranch[] => {
  const here = canonical(repositoryRoot);
  const open: OpenBranch[] = [];
  for (const worktree of listWorktrees(repositoryRoot)) {
    const name = worktree.branch;
    if (name === undefined || !isOpenName(name)) continue;
    const checkedOutHere = canonical(worktree.folder) === here;
    open.push({ name, ref: `${LOCAL_PREFIX}${name}`, checkedOutHere });
  }
  return open;
};

export const listOpenBranches = (repositoryRoot: string): OpenBranch[] => {
  const byName = new Map<string, OpenBranch>();
  for (const branch of branchesCheckedOutInWorktrees(repositoryRoot)) {
    byName.set(branch.name, branch);
  }
  for (const name of originBranchNames(repositoryRoot)) {
    if (byName.has(name)) continue;
    byName.set(name, { name, ref: `${ORIGIN_PREFIX}${name}`, checkedOutHere: false });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
};
