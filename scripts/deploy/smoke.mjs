/**
 * Deploy gate, layer 3: does the RUNNING deployment work?
 *
 *   node scripts/deploy/smoke.mjs https://lombakita.com
 *
 * Layers 1 and 2 run on the CI runner and prove the configuration is well-formed and that those
 * credentials reach each service from there. Only this one exercises the deployed runtime, which
 * is where Vercel injects environment values and where a request actually gets served.
 *
 * Dependency-free on purpose (only what Node ships with) so it can run before or without `npm ci`.
 *
 * Vercel Deployment Protection: set VERCEL_AUTOMATION_BYPASS_SECRET and the bypass header is sent
 * automatically. Without it a protected deployment answers 401 to this script, which is reported
 * as a distinct, actionable failure rather than a generic bad status.
 */

import { validateHeaderValue } from "node:http";

const BYPASS_HEADER = "x-vercel-protection-bypass";
const HEALTH_PATH = "/api/health";
const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
const FOLLOWED_PROTOCOLS = ["http:", "https:"];
const ENGLISH_HOME_PATH = "/en";
const ENGLISH_HTML_TAG = /<html\b[^>]*\slang="en"/;
const RETRY_DELAYS_MS = [3_000, 5_000, 8_000, 13_000];

const baseUrl = process.argv[2]?.replace(/\/+$/, "");

if (!baseUrl) {
  console.error("usage: node scripts/deploy/smoke.mjs <baseUrl>");
  process.exit(1);
}

// Trimmed because the value is pasted through two consoles on its way here, and a stray newline
// would otherwise travel into an HTTP header.
const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();

const canTravelInHeader = (value) => {
  try {
    validateHeaderValue(BYPASS_HEADER, value);
    return true;
  } catch {
    return false;
  }
};

// Checked before the first request because the error `fetch` raises for such a value quotes it.
if (bypassSecret && !canTravelInHeader(bypassSecret)) {
  console.error("VERCEL_AUTOMATION_BYPASS_SECRET holds a character that a header cannot carry.");
  process.exit(1);
}

// x-vercel-set-bypass-cookie is deliberately NOT sent: it asks Vercel to set a cookie so later
// browser requests bypass too, and this script makes one-shot requests that never reuse a session.
const requestHeaders = bypassSecret ? { [BYPASS_HEADER]: bypassSecret } : {};

const originWithoutWww = (url) => {
  const { protocol, host } = new URL(url);
  return `${protocol}//${host.replace(/^www\./, "")}`;
};

const requestHeadersFor = (url) =>
  originWithoutWww(url) === originWithoutWww(baseUrl) ? requestHeaders : {};

const redirectTarget = (location, currentUrl) => {
  const target = URL.canParse(location, currentUrl) ? new URL(location, currentUrl) : undefined;

  if (!target || !FOLLOWED_PROTOCOLS.includes(target.protocol)) {
    throw new Error("redirect to an address that cannot be followed");
  }

  return target.href;
};

// Redirects are followed by hand because `fetch` keeps a custom header when a redirect leaves the
// host, which would hand the bypass secret to another site.
const fetchKeepingSecretOnHost = async (url) => {
  let currentUrl = url;

  for (let redirectCount = 0; ; redirectCount += 1) {
    const headers = requestHeadersFor(currentUrl);
    const response = await fetch(currentUrl, { headers, redirect: "manual" });
    const location = response.headers.get("location");

    if (!REDIRECT_STATUSES.includes(response.status) || !location) {
      return response;
    }

    if (redirectCount === MAX_REDIRECTS) {
      throw new Error(`more than ${MAX_REDIRECTS} redirects`);
    }

    currentUrl = redirectTarget(location, currentUrl);
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;

const pass = (label, detail) => {
  console.log(`  PASS  ${label.padEnd(22)} ${detail ?? ""}`.trimEnd());
};

const fail = (label, detail) => {
  failures += 1;
  console.log(`  FAIL  ${label.padEnd(22)} ${detail}`);
};

// `fetch` reports every transport problem as the same opaque "TypeError: fetch failed" and puts
// the actual reason (DNS failure, TLS error) on `cause`. Reporting only the message turns distinct
// faults into one indistinguishable line, which is how a diagnosis turns into a bisection.
const describeError = (error) => {
  const parts = [];
  let current = error;

  while (current) {
    const code = current.code ? ` (${current.code})` : "";
    parts.push(`${current.name ?? "Error"}: ${current.message ?? String(current)}${code}`);
    current = current.cause instanceof Error ? current.cause : undefined;
  }

  return parts.join(" ← ");
};

const describeProtectionBlock = () =>
  "Vercel Deployment Protection is intercepting this request. Set " +
  "VERCEL_AUTOMATION_BYPASS_SECRET (Project Settings → Deployment Protection → Protection " +
  "Bypass for Automation, then add it as a GitHub secret) or disable protection for this " +
  "environment.";

// Protection does NOT answer 401. It answers 302 to vercel.com/sso-api, and following that ends
// on a 200 HTML login page — so status alone reports success on a request that never reached the
// app. The reliable signal is where the redirect chain ended up: bounced onto vercel.com means
// the deployment refused us. A same-site or apex redirect (www → apex is a real 308) is
// unaffected, because only the vercel.com SSO host counts as a block.
const SSO_HOST = "vercel.com";

const isProtectionBlocked = (response) => {
  if (response.status === 401) {
    return true;
  }

  try {
    const finalHost = new URL(response.url).hostname;

    return finalHost === SSO_HOST || finalHost.endsWith(`.${SSO_HOST}`);
  } catch {
    return false;
  }
};

// A 200 is not proof the app served the page — Vercel's own interstitials are 200s too. Asserting
// on content is what makes this check mean something.
const APP_MARKER = "lombakita";

// A deployment that has only just been created can answer before it is routable, so transport
// errors and gateway statuses are retried. A response the app itself produced — including a 503
// naming the failed check — is a verdict, not a transient, and is returned immediately.
const fetchHealth = async () => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetchKeepingSecretOnHost(`${baseUrl}${HEALTH_PATH}`);

      if (response.status !== 502 && response.status !== 504) {
        return { response, body: await response.text() };
      }

      if (attempt >= RETRY_DELAYS_MS.length) {
        return { response, body: await response.text() };
      }
    } catch (error) {
      if (attempt >= RETRY_DELAYS_MS.length) {
        return { transportError: error };
      }
    }

    await sleep(RETRY_DELAYS_MS[attempt]);
  }
};

const checkHealth = async () => {
  const { response, body, transportError } = await fetchHealth();

  if (transportError) {
    fail("health reachable", describeError(transportError));
    return;
  }

  if (isProtectionBlocked(response)) {
    fail("health reachable", describeProtectionBlock());
    return;
  }

  let payload;

  try {
    payload = JSON.parse(body);
  } catch {
    fail("health reachable", `HTTP ${response.status} with a non-JSON body: ${body.slice(0, 120)}`);
    return;
  }

  pass("health reachable", `HTTP ${response.status}`);

  for (const [name, state] of Object.entries(payload.checks ?? {})) {
    if (state === "ok") {
      pass(`connector ${name}`, "ok");
    } else {
      fail(`connector ${name}`, `reported "${state}"`);
    }
  }

  if (!payload.checks || Object.keys(payload.checks).length === 0) {
    fail("health payload", "response carried no checks — nothing was actually verified");
  }
};

// Undefined when the request brought no page to read, which is already reported under `label`.
const fetchPage = async (label, url) => {
  try {
    const response = await fetchKeepingSecretOnHost(url);

    if (isProtectionBlocked(response)) {
      fail(label, describeProtectionBlock());
      return undefined;
    }

    if (!response.ok) {
      fail(label, `HTTP ${response.status}`);
      return undefined;
    }

    const body = await response.text();
    return { response, body };
  } catch (error) {
    fail(label, describeError(error));
    return undefined;
  }
};

const carriesAppMarker = (body) => body.toLowerCase().includes(APP_MARKER);

const describeMissingMarker = (status) =>
  `HTTP ${status} but the body carries no "${APP_MARKER}" marker — something other than the app answered`;

const checkHomepage = async () => {
  const label = "homepage renders";
  const page = await fetchPage(label, baseUrl);

  if (!page) {
    return;
  }

  const { response, body } = page;

  if (carriesAppMarker(body)) {
    pass(label, `HTTP ${response.status}, served by the app`);
  } else {
    fail(label, describeMissingMarker(response.status));
  }
};

// A site without English can send /en back to the Indonesian home page, which answers 200 and
// carries the marker. The final path and the language of the page are what tell the two apart.
// The origin is compared because another site can answer /en with an English page of its own.
const checkEnglishHomepage = async () => {
  const label = "english homepage";
  const page = await fetchPage(label, `${baseUrl}${ENGLISH_HOME_PATH}`);

  if (!page) {
    return;
  }

  const { response, body } = page;
  const { origin: finalOrigin, pathname: finalPath } = new URL(response.url);

  if (finalOrigin !== new URL(baseUrl).origin) {
    fail(label, `HTTP ${response.status} but the request ended at ${finalOrigin}${finalPath}`);
    return;
  }

  if (finalPath !== ENGLISH_HOME_PATH) {
    fail(label, `HTTP ${response.status} but the request ended at ${finalPath}`);
    return;
  }

  if (!ENGLISH_HTML_TAG.test(body)) {
    fail(label, `HTTP ${response.status} but the html tag does not say lang="en"`);
    return;
  }

  if (!carriesAppMarker(body)) {
    fail(label, describeMissingMarker(response.status));
    return;
  }

  pass(label, `HTTP ${response.status}, served in English`);
};

console.log(`smoke target: ${baseUrl}`);
console.log(bypassSecret ? "protection bypass: configured\n" : "protection bypass: not set\n");

await checkHealth();
await checkHomepage();
await checkEnglishHomepage();

console.log(
  failures === 0
    ? "\nRESULT: deployment is serving and every connector reports ok"
    : `\nRESULT: FAILED — ${failures} check(s) failed`,
);

process.exit(failures === 0 ? 0 : 1);
