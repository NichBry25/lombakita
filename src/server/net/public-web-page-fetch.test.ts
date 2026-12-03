// @vitest-environment node
// The connected address equals the checked one by Node's lookup contract: no public address can be dialed here.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createServer,
  type IncomingMessage,
  type RequestOptions,
  type Server,
  type ServerResponse,
} from "node:http";
import { lookup as lookupWithSystemResolver } from "node:dns/promises";
import { createConnection, isIP, type AddressInfo, type LookupFunction } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPublicAddressLookup,
  createPublicWebPageFetcher,
  fetchPublicWebPageText,
  isPublicIpAddress,
  WEB_PAGE_MAX_BODY_BYTES,
  type ResolveHostAddresses,
} from "@/server/net/public-web-page-fetch";
import { WEB_PAGE_TEXT_MAX_CHARACTERS } from "@/server/net/web-page-text";

const PUBLIC_ADDRESS = "8.8.4.4";
const PAGE_HTML =
  "<html><head><title>Lomba Situs</title></head><body><p>Isi halaman lomba</p></body></html>";

type SeenRequest = { path: string; headers: IncomingMessage["headers"] };
type RouteHandler = (response: ServerResponse) => void;

const HTML = { "content-type": "text/html; charset=utf-8" };

const sendHtml =
  (html: string): RouteHandler =>
  (response) => {
    response.writeHead(200, HTML);
    response.end(html);
  };

const redirectTo =
  (location: string, status = 302): RouteHandler =>
  (response) => {
    response.writeHead(status, { location });
    response.end();
  };

const hangingConnections: ServerResponse[] = [];

const ROUTES: Record<string, RouteHandler> = {
  "/page": sendHtml(PAGE_HTML),
  "/secret": sendHtml("<p>rahasia internal</p>"),
  "/to-loopback-literal": redirectTo("http://127.0.0.1/secret"),
  "/to-private-name": redirectTo("http://internal.test/secret"),
  "/to-social": redirectTo("https://www.instagram.com/lomba"),
  "/to-credentials": redirectTo("http://user:pw@allowed.test/secret"),
  "/to-port": redirectTo("http://allowed.test:8080/secret"),
  "/to-relative": redirectTo("/page"),
  "/chain-1": redirectTo("/chain-2", 301),
  "/chain-2": redirectTo("/chain-3", 307),
  "/chain-3": redirectTo("/page", 308),
  "/four-1": redirectTo("/four-2"),
  "/four-2": redirectTo("/four-3"),
  "/four-3": redirectTo("/four-4"),
  "/four-4": redirectTo("/page"),
  "/loop": redirectTo("/loop"),
  "/redirect-without-location": (response) => {
    response.writeHead(302);
    response.end();
  },
  "/gzip": (response) => {
    response.writeHead(200, { ...HTML, "content-encoding": "gzip" });
    response.end(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00]));
  },
  "/missing": (response) => {
    response.writeHead(404, HTML);
    response.end(PAGE_HTML);
  },
  "/broken": (response) => {
    response.writeHead(500, HTML);
    response.end(PAGE_HTML);
  },
  "/json": (response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"a":1}');
  },
  "/plain": (response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("teks biasa");
  },
  "/no-content-type": (response) => {
    response.removeHeader("content-type");
    response.writeHead(200);
    response.end(PAGE_HTML);
  },
  "/empty": sendHtml("<html><head><title></title></head><body><script>x()</script> </body></html>"),
  "/latin1": (response) => {
    response.writeHead(200, { "content-type": "text/html; charset=iso-8859-1" });
    response.end(Buffer.from([0x3c, 0x70, 0x3e, 0x63, 0x61, 0x66, 0xe9, 0x3c, 0x2f, 0x70, 0x3e]));
  },
  "/long-text": sendHtml(`<p>${"a".repeat(WEB_PAGE_TEXT_MAX_CHARACTERS + 10_000)}</p>`),
  "/exactly-the-limit": (response) => {
    const wrapper = "<p></p>";
    const filler = "b".repeat(WEB_PAGE_MAX_BODY_BYTES - wrapper.length);
    response.writeHead(200, HTML);
    response.end(`<p>${filler}</p>`);
  },
  "/over-the-limit": (response) => {
    response.writeHead(200, HTML);
    response.end(`<p>${"c".repeat(WEB_PAGE_MAX_BODY_BYTES)}</p>`);
  },
  "/declared-too-large": (response) => {
    response.writeHead(200, { ...HTML, "content-length": String(WEB_PAGE_MAX_BODY_BYTES + 1) });
    response.write("<p>x</p>");
  },
  "/hang": (response) => {
    hangingConnections.push(response);
  },
  "/stall-body": (response) => {
    response.writeHead(200, HTML);
    response.write("<p>separuh halaman");
    hangingConnections.push(response);
  },
};

let server: Server;
let serverPort: number;
let seenRequests: SeenRequest[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url ?? "";
    seenRequests.push({ path, headers: request.headers });
    const route = ROUTES[path];
    if (route === undefined) {
      response.writeHead(404);
      response.end();
      return;
    }
    route(response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  serverPort = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  seenRequests = [];
});

afterEach(() => {
  vi.useRealTimers();
  for (const response of hangingConnections.splice(0)) response.destroy();
});

const addressesOf = (...addresses: string[]) =>
  addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

const NAMES: Record<string, string[]> = {
  "allowed.test": [PUBLIC_ADDRESS],
  "www.instagram.com": [PUBLIC_ADDRESS],
  "notinstagram.com": [PUBLIC_ADDRESS],
  "internal.test": ["10.0.0.5"],
  "mixed.test": [PUBLIC_ADDRESS, "10.0.0.5"],
  "ipv6-private.test": ["fc00::1"],
  "mapped-private.test": ["::ffff:10.0.0.5"],
  "nat64-local-use.test": ["64:ff9b:1::a9fe:a9fe"],
  "siit-translated.test": ["::ffff:0:7f00:1"],
  "reserved-3fff.test": ["3fff::1"],
  "reserved-5f00.test": ["5f00::1"],
};

const resolveFromTable: ResolveHostAddresses = async (hostname) => {
  const addresses = NAMES[hostname];
  if (addresses === undefined) {
    throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  }
  return addressesOf(...addresses);
};

const resolveWithSystemResolver: ResolveHostAddresses = (hostname) =>
  lookupWithSystemResolver(hostname, { all: true, verbatim: true });

// Test seam: sends every connection to the loopback server, and only after the guard's own lookup
// has accepted the host. An address the guard refuses never reaches a connection, so the server
// counts it. A literal IP address skips the lookup in Node, so it is sent to the server directly.
const connectToLoopbackServer: RequestOptions["createConnection"] = (options) => {
  const guardLookup = options.lookup as LookupFunction;
  const host = options.host ?? "";
  const hostToConnect = isIP(host) === 0 ? host : "127.0.0.1";
  const lookupThenUseLoopback: LookupFunction = (hostname, lookupOptions, callback) => {
    guardLookup(hostname, lookupOptions, (error) => {
      if (error) return callback(error, "");
      if (lookupOptions.all) return callback(null, addressesOf("127.0.0.1"));
      return callback(null, "127.0.0.1", 4);
    });
  };
  return createConnection({
    host: hostToConnect,
    port: serverPort,
    lookup: lookupThenUseLoopback,
  });
};

const fetchWithTable = createPublicWebPageFetcher({
  resolveHostAddresses: resolveFromTable,
  createConnection: connectToLoopbackServer,
});

const fetchWithSystemResolver = createPublicWebPageFetcher({
  resolveHostAddresses: resolveWithSystemResolver,
  createConnection: connectToLoopbackServer,
});

const requestedPaths = (): string[] => seenRequests.map((request) => request.path);

describe("the test seam of the fetch", () => {
  const FETCH_MODULE = "server/net/public-web-page-fetch.ts";
  const SENTRY_TEST_HELPER = "server/net/public-web-page-fetch-sentry-child.cjs";
  const SOURCE_ROOT = fileURLToPath(new URL("../..", import.meta.url));

  const productFilesOf = (): string[] =>
    readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" }).filter(
      (path) => /\.[a-z]+$/.test(path) && !/\.test\.tsx?$/.test(path),
    );

  it("no product file other than the fetch module and the Sentry test helper names createPublicWebPageFetcher", () => {
    const productFiles = productFilesOf();
    const namingFiles = productFiles.filter((path) =>
      readFileSync(`${SOURCE_ROOT}${path}`, "utf8").includes("createPublicWebPageFetcher"),
    );

    expect(productFiles.length).toBeGreaterThan(100);
    // The Sentry test helper is loaded only by the Sentry test.
    expect([...namingFiles].sort()).toEqual([FETCH_MODULE, SENTRY_TEST_HELPER].sort());
  });
});

describe("isPublicIpAddress", () => {
  it.each([
    "8.8.8.8",
    "1.1.1.1",
    "172.32.0.1",
    "100.128.0.1",
    "2606:4700:4700::1111",
    "::ffff:8.8.8.8",
  ])("accepts %s", (address) => {
    expect(isPublicIpAddress(address)).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.127.255.255",
    "0.0.0.0",
    "255.255.255.255",
    "224.0.0.1",
    "240.0.0.1",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.5",
    "::ffff:169.254.169.254",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "not an address",
    "",
  ])("refuses %s", (address) => {
    expect(isPublicIpAddress(address)).toBe(false);
  });
});

describe("createPublicAddressLookup", () => {
  const lookupResult = (lookup: LookupFunction, all: boolean) =>
    new Promise<{ error: unknown; address: unknown; family: unknown }>((resolve) => {
      lookup("allowed.test", { all }, (error, address, family) =>
        resolve({ error, address, family }),
      );
    });

  it("hands back the checked addresses in the shape the connection asked for", async () => {
    const lookup = createPublicAddressLookup(resolveFromTable);

    const asList = await lookupResult(lookup, true);
    const asOne = await lookupResult(lookup, false);

    expect(asList).toEqual({
      error: null,
      address: addressesOf(PUBLIC_ADDRESS),
      family: undefined,
    });
    expect(asOne).toEqual({ error: null, address: PUBLIC_ADDRESS, family: 4 });
  });

  it("answers an error for a host that resolves to a non-public address, in both shapes", async () => {
    const lookup = createPublicAddressLookup(async () => addressesOf("10.0.0.5"));

    expect((await lookupResult(lookup, true)).error).toBeInstanceOf(Error);
    expect((await lookupResult(lookup, false)).error).toBeInstanceOf(Error);
  });

  it("answers an error for a host that resolves to nothing", async () => {
    const lookup = createPublicAddressLookup(async () => []);

    expect((await lookupResult(lookup, true)).error).toBeInstanceOf(Error);
  });
});

describe("fetchPublicWebPageText, a page that is allowed", () => {
  it("returns the visible text and sends an honest agent, no cookies and no encoding", async () => {
    const outcome = await fetchWithTable("http://allowed.test/page");

    expect(outcome).toEqual({ kind: "text", text: "Lomba Situs\nIsi halaman lomba" });
    expect(requestedPaths()).toEqual(["/page"]);
    const headers = seenRequests[0]?.headers ?? {};
    expect(headers["user-agent"]).toContain("Lombakita");
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers["accept-encoding"]).toBe("identity");
    expect(headers.host).toBe("allowed.test");
  });

  it("does not take a host that only ends with the letters of a social media host for one", async () => {
    const outcome = await fetchWithTable("http://notinstagram.com/page");

    expect(outcome.kind).toBe("text");
  });

  it("reads the charset the page declares", async () => {
    const outcome = await fetchWithTable("http://allowed.test/latin1");

    expect(outcome).toEqual({ kind: "text", text: "café" });
  });
});

describe("fetchPublicWebPageText, an address that is refused before any connection", () => {
  const REFUSED_BY_NAME_OR_LITERAL = [
    "http://127.0.0.1/page",
    "http://[::1]/page",
    "http://10.0.0.5/page",
    "http://172.16.0.1/page",
    "http://192.168.1.1/page",
    "http://169.254.169.254/latest/meta-data/",
    "http://100.64.0.1/page",
    "http://0.0.0.0/page",
    "http://[::ffff:127.0.0.1]/page",
    "http://[fc00::1]/page",
    "http://[fe80::1]/page",
    "http://2130706433/page",
    "http://0x7f.1/page",
    "http://internal.test/page",
    "http://mixed.test/page",
    "http://ipv6-private.test/page",
    "http://mapped-private.test/page",
  ];

  it.each(REFUSED_BY_NAME_OR_LITERAL)(
    "refuses %s and the server sees 0 requests",
    async (address) => {
      const outcome = await fetchWithTable(address);

      expect(seenRequests).toHaveLength(0);
      expect(outcome).toEqual({ kind: "skipped", reason: "address_refused" });
    },
  );

  it("refuses a name that resolves into an IPv6 translation or reserved range, with no request sent", async () => {
    for (const address of [
      "http://nat64-local-use.test/page",
      "http://siit-translated.test/page",
      "http://reserved-3fff.test/page",
      "http://reserved-5f00.test/page",
    ]) {
      const outcome = await fetchWithTable(address);

      expect(outcome).toEqual({ kind: "skipped", reason: "address_refused" });
      expect(seenRequests).toHaveLength(0);
    }
  });

  it("refuses localhost through the system resolver and the server sees 0 requests", async () => {
    const outcome = await fetchWithSystemResolver("http://localhost/page");

    expect(seenRequests).toHaveLength(0);
    expect(outcome).toEqual({ kind: "skipped", reason: "address_refused" });
  });

  it("refuses localhost and a loopback address in the production fetch, with nothing injected", async () => {
    const byName = await fetchPublicWebPageText("http://localhost/page");
    const byAddress = await fetchPublicWebPageText("http://127.0.0.1/page");

    expect(byName).toEqual({ kind: "skipped", reason: "address_refused" });
    expect(byAddress).toEqual({ kind: "skipped", reason: "address_refused" });
  });

  it.each([
    "ftp://allowed.test/page",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://user:pw@allowed.test/page",
    "http://user@allowed.test/page",
    "http://allowed.test:8080/page",
    "https://allowed.test:80/page",
    "http://allowed.test:443/page",
    "not an address",
    "allowed.test/page",
    "",
  ])("refuses %s and the server sees 0 requests", async (address) => {
    const outcome = await fetchWithTable(address);

    expect(seenRequests).toHaveLength(0);
    expect(outcome).toEqual({ kind: "skipped", reason: "address_refused" });
  });

  const SOCIAL_MEDIA_HOSTS = [
    "instagram.com",
    "tiktok.com",
    "x.com",
    "twitter.com",
    "facebook.com",
    "fb.com",
    "fb.me",
    "linkedin.com",
    "wa.me",
    "whatsapp.com",
    "threads.net",
    "youtube.com",
    "youtu.be",
  ];

  it.each(SOCIAL_MEDIA_HOSTS)(
    "refuses %s, its subdomains and its trailing-dot form",
    async (host) => {
      for (const address of [
        `http://${host}/lomba`,
        `https://www.${host}/lomba`,
        `https://m.${host}/lomba`,
        `https://a.b.${host}/lomba`,
        `HTTPS://WWW.${host.toUpperCase()}/lomba`,
        `http://${host}./lomba`,
      ]) {
        const outcome = await fetchWithTable(address);

        expect(outcome).toEqual({ kind: "skipped", reason: "address_refused" });
      }
      expect(seenRequests).toHaveLength(0);
    },
  );
});

describe("fetchPublicWebPageText, redirects", () => {
  it("follows a relative redirect and up to 3 redirects", async () => {
    const relative = await fetchWithTable("http://allowed.test/to-relative");
    const chain = await fetchWithTable("http://allowed.test/chain-1");

    expect(relative.kind).toBe("text");
    expect(chain.kind).toBe("text");
    expect(requestedPaths()).toEqual([
      "/to-relative",
      "/page",
      "/chain-1",
      "/chain-2",
      "/chain-3",
      "/page",
    ]);
  });

  it("stops at the fourth redirect", async () => {
    const outcome = await fetchWithTable("http://allowed.test/four-1");

    expect(outcome).toEqual({ kind: "skipped", reason: "unreachable" });
    expect(requestedPaths()).toEqual(["/four-1", "/four-2", "/four-3", "/four-4"]);
  });

  it("stops a redirect loop after the first request and 3 redirects", async () => {
    const outcome = await fetchWithTable("http://allowed.test/loop");

    expect(outcome).toEqual({ kind: "skipped", reason: "unreachable" });
    expect(requestedPaths()).toHaveLength(4);
  });

  it("refuses a redirect from an allowed page to a loopback address, and the target sees 0 requests", async () => {
    const outcome = await fetchWithTable("http://allowed.test/to-loopback-literal");

    expect(requestedPaths()).toEqual(["/to-loopback-literal"]);
    expect(outcome).toEqual({ kind: "skipped", reason: "unreachable" });
  });

  it("refuses a redirect to a host name that resolves to a private address, and the target sees 0 requests", async () => {
    const outcome = await fetchWithTable("http://allowed.test/to-private-name");

    expect(requestedPaths()).toEqual(["/to-private-name"]);
    expect(outcome).toEqual({ kind: "skipped", reason: "unreachable" });
  });

  it.each(["/to-social", "/to-credentials", "/to-port"])(
    "refuses the redirect of %s at the second hop",
    async (path) => {
      const outcome = await fetchWithTable(`http://allowed.test${path}`);

      expect(requestedPaths()).toEqual([path]);
      expect(outcome).toEqual({ kind: "skipped", reason: "unreachable" });
    },
  );

  it("reads a redirect without a Location as an HTTP error", async () => {
    const outcome = await fetchWithTable("http://allowed.test/redirect-without-location");

    expect(outcome).toEqual({ kind: "skipped", reason: "unreachable" });
  });
});

describe("fetchPublicWebPageText, limits and unreadable pages", () => {
  it("skips a page that cannot be reached, and a host that does not exist", async () => {
    const missingHost = await fetchWithTable("http://nowhere.test/page");
    const missingPage = await fetchWithTable("http://allowed.test/missing");
    const brokenPage = await fetchWithTable("http://allowed.test/broken");

    expect(missingHost).toEqual({ kind: "skipped", reason: "unreachable" });
    expect(missingPage).toEqual({ kind: "skipped", reason: "unreachable" });
    expect(brokenPage).toEqual({ kind: "skipped", reason: "unreachable" });
  });

  it("skips an answer that does not say text/html", async () => {
    for (const path of ["/json", "/plain", "/no-content-type"]) {
      const outcome = await fetchWithTable(`http://allowed.test${path}`);

      expect(outcome).toEqual({ kind: "skipped", reason: "not_html" });
    }
  });

  it("skips a page sent with content-encoding gzip as not HTML", async () => {
    const outcome = await fetchWithTable("http://allowed.test/gzip");

    expect(outcome).toEqual({ kind: "skipped", reason: "not_html" });
  });

  it("skips a page with no visible text", async () => {
    const outcome = await fetchWithTable("http://allowed.test/empty");

    expect(outcome).toEqual({ kind: "skipped", reason: "no_text" });
  });

  it("cuts the visible text at 50,000 characters", async () => {
    const outcome = await fetchWithTable("http://allowed.test/long-text");

    expect(outcome.kind).toBe("text");
    expect(outcome.kind === "text" && outcome.text).toBe("a".repeat(WEB_PAGE_TEXT_MAX_CHARACTERS));
  });

  it("reads a body of exactly 2 MB and skips one byte more as too large", async () => {
    const atLimit = await fetchWithTable("http://allowed.test/exactly-the-limit");
    const overLimit = await fetchWithTable("http://allowed.test/over-the-limit");

    expect(atLimit.kind).toBe("text");
    expect(overLimit).toEqual({ kind: "skipped", reason: "too_large" });
  });

  it("skips a page that declares a body over 2 MB without reading it", async () => {
    const outcome = await fetchWithTable("http://allowed.test/declared-too-large");

    expect(outcome).toEqual({ kind: "skipped", reason: "too_large" });
  });
});

describe("fetchPublicWebPageText, the 10 second limit", () => {
  const waitUntilServerHolds = async (count: number): Promise<void> => {
    for (let attempt = 0; attempt < 500 && hangingConnections.length < count; attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(hangingConnections).toHaveLength(count);
  };

  it.each(["/hang", "/stall-body"])("gives up on %s at 10 seconds and not before", async (path) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let isSettled = false;
    const outcome = fetchWithTable(`http://allowed.test${path}`).finally(() => {
      isSettled = true;
    });
    await waitUntilServerHolds(1);

    await vi.advanceTimersByTimeAsync(9_999);
    expect(isSettled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await outcome).toEqual({ kind: "skipped", reason: "unreachable" });
  });
});
