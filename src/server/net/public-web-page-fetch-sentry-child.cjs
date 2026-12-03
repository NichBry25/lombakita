// Sentry hooks node:http only when it is required after the client has started, so this script
// starts the client first and requires node:http and the fetch module afterwards, as the built server does.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Sentry = require("@sentry/node");

const breadcrumbCategories = [];
Sentry.init({
  dsn: "https://public@example.invalid/1",
  transport: () => Sentry.createTransport({ recordDroppedEvent() {} }, async () => ({})),
  beforeBreadcrumb(breadcrumb) {
    breadcrumbCategories.push(breadcrumb.category);
    return breadcrumb;
  },
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const http = require("node:http");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const net = require("node:net");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createPublicWebPageFetcher } = require("./public-web-page-fetch.ts");

const PUBLIC_ADDRESS = "8.8.4.4";
const PAGE_HTML = "<html><body><p>Isi halaman lomba</p></body></html>";

const countHttpBreadcrumbs = () =>
  breadcrumbCategories.filter((category) => category === "http").length;

const waitForPendingBreadcrumbs = () => new Promise((resolve) => setImmediate(resolve));

const startLoopbackServer = async (seenRequests) => {
  const server = http.createServer((request, response) => {
    seenRequests.push(request);
    if (request.url === "/to-page") {
      response.writeHead(302, { location: "/page" });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(PAGE_HTML);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
};

// Sends every connection to the loopback server, after the guard's own lookup has accepted the host.
const createLoopbackConnector = (port) => (options) => {
  const guardLookup = options.lookup;
  const lookupThenUseLoopback = (hostname, lookupOptions, callback) => {
    guardLookup(hostname, lookupOptions, (error) => {
      if (error) return callback(error, "");
      if (lookupOptions.all) return callback(null, [{ address: "127.0.0.1", family: 4 }]);
      return callback(null, "127.0.0.1", 4);
    });
  };
  return net.createConnection({ host: options.host, port, lookup: lookupThenUseLoopback });
};

const sendPlainRequest = (port) =>
  new Promise((resolve, reject) => {
    const request = http.get(
      { host: "127.0.0.1", port, path: "/plain", agent: false },
      (response) => {
        response.resume();
        response.once("end", resolve);
      },
    );
    request.once("error", reject);
  });

const measureStep = async (seenRequests, runStep) => {
  const requestsBefore = seenRequests.length;
  const breadcrumbsBefore = countHttpBreadcrumbs();
  const result = await runStep();
  await waitForPendingBreadcrumbs();
  return {
    result,
    requests: seenRequests.slice(requestsBefore),
    httpBreadcrumbs: countHttpBreadcrumbs() - breadcrumbsBefore,
  };
};

const main = async () => {
  const seenRequests = [];
  const server = await startLoopbackServer(seenRequests);
  const port = server.address().port;
  try {
    const fetchPage = createPublicWebPageFetcher({
      resolveHostAddresses: async () => [{ address: PUBLIC_ADDRESS, family: 4 }],
      createConnection: createLoopbackConnector(port),
    });

    const page = await measureStep(seenRequests, () => fetchPage("http://allowed.test/page"));
    const redirect = await measureStep(seenRequests, () =>
      fetchPage("http://allowed.test/to-page"),
    );
    const plain = await measureStep(seenRequests, () => sendPlainRequest(port));

    console.log(
      JSON.stringify({
        node: process.version,
        page: {
          outcome: page.result.kind,
          requests: page.requests.length,
          httpBreadcrumbs: page.httpBreadcrumbs,
          sentryTrace: "sentry-trace" in page.requests[0].headers,
          baggage: "baggage" in page.requests[0].headers,
        },
        redirect: {
          outcome: redirect.result.kind,
          requests: redirect.requests.length,
          httpBreadcrumbs: redirect.httpBreadcrumbs,
          sentryTrace: redirect.requests.map((request) => "sentry-trace" in request.headers),
          baggage: redirect.requests.map((request) => "baggage" in request.headers),
        },
        plain: {
          httpBreadcrumbs: plain.httpBreadcrumbs,
          sentryTrace: "sentry-trace" in plain.requests[0].headers,
        },
      }),
    );
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
