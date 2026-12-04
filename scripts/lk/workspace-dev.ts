/**
 * Starts the Next.js dev server on the port of this workspace.
 *
 * Run: npm run lk:dev
 *
 * The main checkout, as git names it, takes `mainPort` of `lk.settings.json`. Any other folder takes
 * the `port` of its `.lk-workspace.json` and is refused when it has none. Plain `npm run dev`
 * keeps port 3000 for every machine and for CI.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { constants as osConstants } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { mainCheckoutRootOf, readLkSettings } from "./lk-settings";
import { canonical } from "./workspace";

const WORKSPACE_RECORD_FILE = ".lk-workspace.json";
const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM"] as const;
const SIGNAL_EXIT_BASE = 128;
const SPAWN_FAILED_EXIT = 127;

export const readPortOfThisWorkspace = (folder: string): number => {
  const mainRoot = mainCheckoutRootOf(folder);
  if (canonical(folder) === canonical(mainRoot)) {
    return readLkSettings(mainRoot, process.env).mainPort;
  }
  const recordPath = join(folder, WORKSPACE_RECORD_FILE);
  if (!existsSync(recordPath)) {
    throw new Error(
      `LK REFUSED: no ${WORKSPACE_RECORD_FILE} in this workspace, so its port is unknown`,
    );
  }
  const record: unknown = JSON.parse(readFileSync(recordPath, "utf8"));
  const port = (record as { port?: unknown }).port;
  if (typeof port !== "number") {
    throw new Error(`${WORKSPACE_RECORD_FILE} in ${folder} has no numeric port`);
  }
  return port;
};

/** The next binary of the installed next package, found through the package's own folder. */
const nextBinaryPath = (folder: string): string => {
  const packageJsonPath = join(folder, "node_modules", "next", "package.json");
  const packageJson: unknown = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  const bin = (packageJson as { bin?: string | Record<string, string> }).bin;
  const relativeBinary = typeof bin === "string" ? bin : bin?.next;
  if (relativeBinary === undefined)
    throw new Error("the installed next package has no next binary");
  return join(dirname(packageJsonPath), relativeBinary);
};

const exitCodeOfEnd = (code: number | null, signal: NodeJS.Signals | null): number => {
  if (code !== null) return code;
  const signalNumber = signal === null ? 0 : (osConstants.signals[signal] ?? 0);
  return SIGNAL_EXIT_BASE + signalNumber;
};

const runDevServer = (folder: string, port: number): void => {
  const child = spawn(process.execPath, [nextBinaryPath(folder), "dev", "-p", String(port)], {
    cwd: folder,
    stdio: "inherit",
  });
  for (const signal of FORWARDED_SIGNALS) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    console.error(error.message);
    process.exit(SPAWN_FAILED_EXIT);
  });
  child.on("close", (code, signal) => {
    process.exit(exitCodeOfEnd(code, signal));
  });
};

const main = (): void => {
  const folder = process.cwd();
  try {
    runDevServer(folder, readPortOfThisWorkspace(folder));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
