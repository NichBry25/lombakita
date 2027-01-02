// @vitest-environment node

import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";

const STAND_IN_NODE_SCRIPT = `#!/bin/sh
trap 'echo got SIGTERM; exit 0' TERM
echo ready
tenths=0
while [ "$tenths" -lt 50 ]; do
  sleep 0.1
  tenths=$((tenths + 1))
done
exit 1
`;

const readWorkerStartCommand = (): string => {
  const packageJsonText = readFileSync("package.json", "utf8");
  const packageJson = JSON.parse(packageJsonText) as { scripts: { "worker:start": string } };

  return packageJson.scripts["worker:start"];
};

describe("worker:start", () => {
  // The host signals the process that npm starts, which is sh. dash stays as the parent of node and
  // does not pass SIGTERM on, so the script needs exec to put node in its place. The fault shows
  // only where sh is dash, as on the host and on GitHub. On macOS this test is green with and
  // without exec.
  it("the stop signal of the host reaches the worker process", async () => {
    const standInDirectory = mkdtempSync(join(tmpdir(), "lombakita-worker-start-"));

    try {
      writeFileSync(join(standInDirectory, "node"), STAND_IN_NODE_SCRIPT, { mode: 0o755 });

      const shell = spawn("sh", ["-c", readWorkerStartCommand()], {
        env: { ...process.env, PATH: `${standInDirectory}${delimiter}${process.env.PATH}` },
        stdio: ["ignore", "pipe", "inherit"],
      });
      // "close" waits for every holder of the output pipe, so a stand-in left behind by the shell
      // has ended too.
      const ended = new Promise<number | null>((resolve, reject) => {
        shell.once("error", reject);
        shell.once("close", resolve);
      });
      const outputLines = createInterface({ input: shell.stdout })[Symbol.asyncIterator]();

      const readyLine = await outputLines.next();
      shell.kill("SIGTERM");
      const signalLine = await outputLines.next();
      const exitCode = await ended;

      expect(readyLine.value).toBe("ready");
      expect(signalLine.value).toBe("got SIGTERM");
      expect(exitCode).toBe(0);
    } finally {
      rmSync(standInDirectory, { recursive: true, force: true });
    }
  });
});
