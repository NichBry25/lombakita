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
function runSmokeAgainst(
  baseUrl: string,
  bypassSecret = "",
  nodeOptions: string[] = [],
): Promise<{ exitCode: unknown; output: string; errorOutput: string }> {
  const env = { ...process.env, VERCEL_AUTOMATION_BYPASS_SECRET: bypassSecret };
  const args = [...nodeOptions, SMOKE_SCRIPT, baseUrl];
  return new Promise((resolve) => {
    execFile(process.execPath, args, { env }, (error, stdout, stderr) => {
      resolve({ exitCode: error ? error.code : 0, output: stdout, errorOutput: stderr });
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

describe("the smoke of a deployment and the protection bypass secret", () => {
  const SECRET = "smoke-test-bypass-secret";

  type Received = { path: string; secret: string | string[] | undefined };

  async function startRecordingServer(answers: Record<string, Answer>) {
    const received: Received[] = [];
    const server = createServer((request, response) => {
      const path = request.url ?? "";
      received.push({ path, secret: request.headers["x-vercel-protection-bypass"] });
      const answer = answers[path];
      if (answer) return answer(response);
      response.writeHead(404).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}`, received };
  }

  const startRecordingSite = (englishHome: Answer, otherAnswers: Record<string, Answer> = {}) =>
    startRecordingServer({
      "/api/health": healthy,
      "/": pageIn("id"),
      "/en": englishHome,
      ...otherAnswers,
    });

  it("sends the secret with every request to the site itself", async () => {
    const site = await startRecordingSite(pageIn("en"));

    const { exitCode } = await runSmokeAgainst(site.url, SECRET);

    expect(site.received).toEqual([
      { path: "/api/health", secret: SECRET },
      { path: "/", secret: SECRET },
      { path: "/en", secret: SECRET },
    ]);
    expect(exitCode).toBe(0);
  });

  // The timeout outlasts the retry pauses of the health check, so that a script which goes on to
  // make requests fails on an assertion here.
  it("ends before the first request for a secret that a header cannot carry", async () => {
    const site = await startRecordingSite(pageIn("en"));

    const { exitCode, output, errorOutput } = await runSmokeAgainst(
      site.url,
      "dummy-first-half\ndummy-second-half",
    );

    expect(`${output}${errorOutput}`).not.toContain("dummy-first-half");
    expect(`${output}${errorOutput}`).not.toContain("dummy-second-half");
    expect(errorOutput).toBe(
      "VERCEL_AUTOMATION_BYPASS_SECRET holds a character that a header cannot carry.\n",
    );
    expect(site.received).toEqual([]);
    expect(exitCode).toBe(1);
  }, 45_000);

  it("follows a redirect to another port without the secret and never prints it", async () => {
    const otherSite = await startRecordingServer({ "/en": pageIn("en") });
    const site = await startRecordingSite(redirectTo(`${otherSite.url}/en`));

    const { exitCode, output } = await runSmokeAgainst(site.url, SECRET);

    expect(otherSite.received).toEqual([{ path: "/en", secret: undefined }]);
    expect(output).toContain(`HTTP 200 but the request ended at ${otherSite.url}/en\n`);
    expect(output).not.toContain(SECRET);
    expect(exitCode).toBe(1);
  });

  it("sends the secret again when a redirect comes back from another server", async () => {
    let siteUrl = "";
    const otherSite = await startRecordingServer({
      "/away": (response) => redirectTo(`${siteUrl}/back`)(response),
    });
    const site = await startRecordingSite(redirectTo(`${otherSite.url}/away`), {
      "/back": pageIn("en"),
    });
    siteUrl = site.url;

    await runSmokeAgainst(site.url, SECRET);

    expect(otherSite.received).toEqual([{ path: "/away", secret: undefined }]);
    expect(site.received.slice(2)).toEqual([
      { path: "/en", secret: SECRET },
      { path: "/back", secret: SECRET },
    ]);
  });

  it("follows a redirect to another host name on the same port without the secret", async () => {
    let siteUrl = "";
    const site = await startRecordingSite(
      (response) => redirectTo(`${siteUrl.replace("127.0.0.1", "localhost")}/back`)(response),
      { "/back": pageIn("en") },
    );
    siteUrl = site.url;

    await runSmokeAgainst(site.url, SECRET);

    expect(site.received.slice(2)).toEqual([
      { path: "/en", secret: SECRET },
      { path: "/back", secret: undefined },
    ]);
  });

  // Answers in the place of `fetch`, so that an https base needs no certificate and no network.
  // It writes the address and the headers of every call to stderr, one line of JSON each.
  const FETCH_STAND_IN = `
    const page = (language) =>
      new Response('<!DOCTYPE html><html lang="' + language + '"><title>Lombakita</title></html>');
    const answers = {
      "https://example.test/api/health": () => Response.json({ checks: { database: "ok" } }),
      "https://example.test": () => page("id"),
      "https://example.test/en": () => Response.redirect("http://example.test/en", 307),
      "http://example.test/en": () => page("en"),
    };
    globalThis.fetch = async (url, { headers }) => {
      console.error(JSON.stringify({ url, headers }));
      const response = answers[url]?.() ?? new Response(null, { status: 404 });
      return Object.defineProperty(response, "url", { value: url });
    };
  `;

  it("sends no secret on a redirect from https to http on the same host", async () => {
    const standInUrl = `data:text/javascript,${encodeURIComponent(FETCH_STAND_IN)}`;

    const { errorOutput } = await runSmokeAgainst("https://example.test", SECRET, [
      "--import",
      standInUrl,
    ]);

    const calls = errorOutput
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const withSecret = { "x-vercel-protection-bypass": SECRET };
    expect(calls).toStrictEqual([
      { url: "https://example.test/api/health", headers: withSecret },
      { url: "https://example.test", headers: withSecret },
      { url: "https://example.test/en", headers: withSecret },
      { url: "http://example.test/en", headers: {} },
    ]);
  });

  it.each([
    ["a location that is no valid address", "http://"],
    ["a data: location", 'data:text/html,<html lang="en"><title>Lombakita</title></html>'],
  ])("is red for a redirect to %s", async (_, location) => {
    const site = await startRecordingSite(redirectTo(location));

    const { exitCode, output } = await runSmokeAgainst(site.url, SECRET);

    expect(output).toMatch(
      /FAIL {2}english homepage +Error: redirect to an address that cannot be followed\n/,
    );
    expect(exitCode).toBe(1);
  });

  it("is red for a redirect that never ends, and names the redirects", async () => {
    const site = await startRecordingSite(redirectTo("/en"));

    const { exitCode, output } = await runSmokeAgainst(site.url, SECRET);

    expect(output).toMatch(/FAIL {2}english homepage +Error: more than 10 redirects\n/);
    expect(output).not.toContain(SECRET);
    expect(site.received.filter(({ path }) => path === "/en")).toHaveLength(11);
    expect(exitCode).toBe(1);
  });
});
