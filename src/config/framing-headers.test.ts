// @vitest-environment node
//
// The headers of next.config.ts, read from a built server. The server is a small app that holds the
// site's own next.config.ts and a few empty pages, so that the build takes seconds and not the whole
// site's time.

import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SITE_ROOT = path.resolve(__dirname, "../..");
// Inside the site, so that the app finds the installed packages. git ignores the folder.
const APP_ROOT = path.join(SITE_ROOT, ".next", "framing-headers-test");
const NEXT_BIN = path.join(SITE_ROOT, "node_modules", "next", "dist", "bin", "next");
const BUILD_TIMEOUT_MS = 5 * 60 * 1000;

const PAGE = "export default function Page() {\n  return null;\n}\n";
const APP_FILES: Record<string, string> = {
  "package.json": '{ "private": true, "type": "module" }\n',
  "next.config.ts": 'export { default } from "../../next.config";\n',
  "app/layout.js":
    "export default function Layout({ children }) {\n" +
    "  return <html><body>{children}</body></html>;\n}\n",
  "app/oauth/authorize/page.js": PAGE,
  "app/oauth/other/page.js": PAGE,
  "app/auth/reset-password/page.js": PAGE,
};

const writeApp = async (): Promise<void> => {
  await rm(APP_ROOT, { recursive: true, force: true });
  for (const [name, content] of Object.entries(APP_FILES)) {
    const file = path.join(APP_ROOT, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
};

const startNext = (args: string[]): ChildProcess =>
  spawn(process.execPath, [NEXT_BIN, ...args], {
    cwd: APP_ROOT,
    env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });

const outputOf = (child: ChildProcess): (() => string) => {
  let output = "";
  child.stdout!.on("data", (chunk) => {
    output += String(chunk);
  });
  child.stderr!.on("data", (chunk) => {
    output += String(chunk);
  });
  return () => output;
};

const build = async (): Promise<void> => {
  const child = startNext(["build"]);
  const output = outputOf(child);
  const exitCode = await new Promise<number | null>((resolve) => child.on("close", resolve));
  if (exitCode !== 0) throw new Error(`next build failed:\n${output()}`);
};

const findFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

let server: ChildProcess | null = null;
let origin = "";

const serve = async (): Promise<void> => {
  const port = await findFreePort();
  server = startNext(["start", "-p", String(port), "-H", "127.0.0.1"]);
  origin = `http://127.0.0.1:${port}`;
  const output = outputOf(server);
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const isAnswering = await fetch(origin).then(
      () => true,
      () => false,
    );
    if (isAnswering) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`next start did not answer:\n${output()}`);
};

const stopServer = async (): Promise<void> => {
  if (!server || server.exitCode !== null) return;
  const closed = new Promise((resolve) => server!.on("close", resolve));
  server.kill("SIGKILL");
  await closed;
};

beforeAll(async () => {
  await writeApp();
  await build();
  await serve();
}, BUILD_TIMEOUT_MS);

afterAll(async () => {
  try {
    await stopServer();
  } finally {
    await rm(APP_ROOT, { recursive: true, force: true });
  }
}, BUILD_TIMEOUT_MS);

const framingHeadersOf = async (address: string) => {
  const response = await fetch(`${origin}${address}`, { redirect: "manual" });
  expect(response.status).toBe(200);
  return {
    policy: response.headers.get("content-security-policy"),
    frameOptions: response.headers.get("x-frame-options"),
  };
};

describe("the framing headers of a built server", () => {
  it.each(["/oauth/authorize", "/oauth/authorize?client_id=x&state=y"])(
    "refuses a frame around %s",
    async (address) => {
      expect(await framingHeadersOf(address)).toEqual({
        policy: "frame-ancestors 'none'",
        frameOptions: "DENY",
      });
    },
  );

  it("sends neither header for another path", async () => {
    expect(await framingHeadersOf("/oauth/other")).toEqual({ policy: null, frameOptions: null });
  });
});

describe("the referrer header of a built server", () => {
  const referrerPolicyOf = async (address: string) => {
    const response = await fetch(`${origin}${address}`, { redirect: "manual" });
    expect(response.status).toBe(200);
    return response.headers.get("referrer-policy");
  };

  it.each(["/auth/reset-password", "/auth/reset-password?token=abc"])(
    "sends no referrer from %s",
    async (address) => {
      expect(await referrerPolicyOf(address)).toBe("no-referrer");
    },
  );

  it("sends no referrer header for another path", async () => {
    expect(await referrerPolicyOf("/oauth/other")).toBeNull();
  });
});
