// @vitest-environment node
//
// The smoke script of a deployment, run as its own process against a small server on this machine.

import { execFile } from "node:child_process";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SMOKE_SCRIPT = fileURLToPath(new URL("./smoke.mjs", import.meta.url));

type Answer = (response: ServerResponse) => void;

const pageIn =
  (language: string): Answer =>
  (response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!DOCTYPE html><html lang="${language}"><title>Lombakita</title></html>`);
  };

const redirectTo =
  (location: string): Answer =>
  (response) => {
    response.writeHead(307, { location });
    response.end();
  };

// A healthy answer, so that no run waits for the retry pauses of the health check.
const healthy: Answer = (response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ checks: { database: "ok" } }));
};

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function startSite(englishHome: Answer): Promise<string> {
  const answers: Record<string, Answer> = {
    "/api/health": healthy,
    "/": pageIn("id"),
    "/en": englishHome,
  };
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "", "http://127.0.0.1");
    const answer = answers[pathname];
    if (answer) return answer(response);
    response.writeHead(404).end();
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

// The child runs beside this process, which has to stay free to answer its requests.
function runSmokeAgainst(baseUrl: string): Promise<{ exitCode: unknown; output: string }> {
  const env = { ...process.env, VERCEL_AUTOMATION_BYPASS_SECRET: "" };
  return new Promise((resolve) => {
    execFile(process.execPath, [SMOKE_SCRIPT, baseUrl], { env }, (error, stdout) => {
      resolve({ exitCode: error ? error.code : 0, output: stdout });
    });
  });
}

describe("the smoke of a deployment and the English home page", () => {
  it("is green for a site that answers /en in English", async () => {
    const baseUrl = await startSite(pageIn("en"));

    const { exitCode, output } = await runSmokeAgainst(baseUrl);

    expect(output).toContain("PASS  homepage renders");
    expect(output).toContain("PASS  english homepage");
    expect(output).not.toContain("FAIL");
    expect(exitCode).toBe(0);
  });

  it("is red for a site that sends /en to /", async () => {
    const baseUrl = await startSite(redirectTo("/"));

    const { exitCode, output } = await runSmokeAgainst(baseUrl);

    expect(output).toContain("PASS  homepage renders");
    expect(output).toMatch(/FAIL {2}english homepage +HTTP 200 but the request ended at \/\n/);
    expect(exitCode).toBe(1);
  });

  it("is red for a site that answers /en with an Indonesian page", async () => {
    const baseUrl = await startSite(pageIn("id"));

    const { exitCode, output } = await runSmokeAgainst(baseUrl);

    expect(output).toContain("PASS  homepage renders");
    expect(output).toMatch(/FAIL {2}english homepage +HTTP 200 but the html tag does not say/);
    expect(exitCode).toBe(1);
  });

  it("is red for a site that sends /en to an English page of another origin", async () => {
    const otherSiteUrl = await startSite(pageIn("en"));
    const baseUrl = await startSite(redirectTo(`${otherSiteUrl}/en?from=elsewhere`));

    const { exitCode, output } = await runSmokeAgainst(baseUrl);

    expect(output).toContain("PASS  homepage renders");
    expect(output).toContain(`HTTP 200 but the request ended at ${otherSiteUrl}/en\n`);
    expect(output).toMatch(/FAIL {2}english homepage /);
    expect(exitCode).toBe(1);
  });

  it("is red for a site that answers /en in English without the app marker", async () => {
    const unmarkedPage: Answer = (response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end('<!DOCTYPE html><html lang="en"><title>Elsewhere</title></html>');
    };
    const baseUrl = await startSite(unmarkedPage);

    const { exitCode, output } = await runSmokeAgainst(baseUrl);

    expect(output).toContain("PASS  homepage renders");
    expect(output).toMatch(/FAIL {2}english homepage +HTTP 200 but the body carries no/);
    expect(exitCode).toBe(1);
  });
});
