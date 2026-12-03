// @vitest-environment node

import {
  createServer,
  request as sendHttpRequest,
  type RequestOptions,
  type Server,
} from "node:http";
import { createConnection, isIP, type AddressInfo, type LookupFunction } from "node:net";
import * as Sentry from "@sentry/node";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { createPublicWebPageFetcher } from "@/server/net/public-web-page-fetch";

const PUBLIC_ADDRESS = "8.8.4.4";
const PAGE_HTML = "<html><body><p>Isi halaman lomba</p></body></html>";

let server: Server;
let serverPort: number;
let seenHeaders: Array<Record<string, string | string[] | undefined>> = [];
let breadcrumbCategories: string[] = [];
let fetchPage: ReturnType<typeof createPublicWebPageFetcher>;

// Sends every connection to the loopback server, after the guard's own lookup has accepted the host.
const connectToLoopbackServer: RequestOptions["createConnection"] = (options) => {
  const guardLookup = options.lookup as LookupFunction;
  const host = options.host ?? "";
  const hostToConnect = isIP(host) === 0 ? host : "127.0.0.1";
  const lookupThenUseLoopback: LookupFunction = (hostname, lookupOptions, callback) => {
    guardLookup(hostname, lookupOptions, (error) => {
      if (error) return callback(error, "");
      if (lookupOptions.all) return callback(null, [{ address: "127.0.0.1", family: 4 }]);
      return callback(null, "127.0.0.1", 4);
    });
  };
  return createConnection({ host: hostToConnect, port: serverPort, lookup: lookupThenUseLoopback });
};

beforeAll(async () => {
  server = createServer((request, response) => {
    seenHeaders.push(request.headers);
    response.writeHead(200, { "content-type": "text/html" });
    response.end(PAGE_HTML);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  serverPort = (server.address() as AddressInfo).port;

  // The request capture hooks node:http as it is loaded, so the client starts before the fetch
  // module is imported.
  Sentry.init({
    dsn: "https://public@example.invalid/1",
    transport: () => Sentry.createTransport({ recordDroppedEvent() {} }, async () => ({})),
    beforeBreadcrumb(breadcrumb) {
      breadcrumbCategories.push(breadcrumb.category ?? "");
      return breadcrumb;
    },
  });
  const fetchModule = await import("@/server/net/public-web-page-fetch");
  fetchPage = fetchModule.createPublicWebPageFetcher({
    resolveHostAddresses: async () => [{ address: PUBLIC_ADDRESS, family: 4 }],
    createConnection: connectToLoopbackServer,
  });
});

afterAll(async () => {
  await Sentry.close(0);
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  seenHeaders = [];
  breadcrumbCategories = [];
});

const httpBreadcrumbCount = (): number =>
  breadcrumbCategories.filter((category) => category === "http").length;

const sendPlainRequestToServer = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const request = sendHttpRequest(
      { host: "127.0.0.1", port: serverPort, path: "/plain" },
      (response) => {
        response.resume();
        response.once("end", resolve);
      },
    );
    request.once("error", reject);
    request.end();
  });

const waitForHttpBreadcrumb = async (): Promise<void> => {
  for (let attempt = 0; attempt < 500 && httpBreadcrumbCount() === 0; attempt += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

describe("the page fetch and Sentry", () => {
  it("a fetch of the page records no http breadcrumb and sends no trace header", async () => {
    const outcome = await fetchPage("http://allowed.test/page");
    await waitForHttpBreadcrumb();

    expect(outcome.kind).toBe("text");
    expect(seenHeaders).toHaveLength(1);
    expect(httpBreadcrumbCount()).toBe(0);
    expect(seenHeaders[0]?.["sentry-trace"]).toBeUndefined();
    expect(seenHeaders[0]?.baggage).toBeUndefined();
  });

  it("a plain node:http request in the same setup records an http breadcrumb", async () => {
    await sendPlainRequestToServer();
    await waitForHttpBreadcrumb();

    expect(httpBreadcrumbCount()).toBe(1);
  });
});
