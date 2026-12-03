import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/net/public-web-page-fetch");

import type { LookupAddress } from "node:dns";
import { lookup as lookupWithSystemResolver } from "node:dns/promises";
import { request as sendHttpRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as sendHttpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { suppressTracing } from "@sentry/node";
import { visibleTextOfHtml, WEB_PAGE_TEXT_MAX_CHARACTERS } from "@/server/net/web-page-text";

export const WEB_PAGE_FETCH_TIMEOUT_MS = 10_000;
export const WEB_PAGE_MAX_BODY_BYTES = 2 * 1024 * 1024;
export const WEB_PAGE_MAX_REDIRECTS = 3;

const WEB_PAGE_USER_AGENT = "Lombakita-RepostReader/1.0";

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

const NON_PUBLIC_IPV4_SUBNETS: ReadonlyArray<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

const NON_PUBLIC_IPV6_SUBNETS: ReadonlyArray<[string, number]> = [
  ["::", 96],
  ["::ffff:0:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 32],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
  ["5f00::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
];

const nonPublicAddresses = new BlockList();
for (const [network, prefix] of NON_PUBLIC_IPV4_SUBNETS) {
  nonPublicAddresses.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of NON_PUBLIC_IPV6_SUBNETS) {
  nonPublicAddresses.addSubnet(network, prefix, "ipv6");
}

export type RefusedAddressReason =
  | "malformed"
  | "scheme"
  | "credentials"
  | "port"
  | "social_media_host"
  | "non_public_address";

/** Carries the reason only: the address that was refused is never put in the message. */
export class RefusedWebAddressError extends Error {
  constructor(public readonly reason: RefusedAddressReason) {
    super(`web address refused: ${reason}`);
  }
}

/**
 * True for an address the open internet routes to. An IPv4-mapped IPv6 address is judged as the
 * IPv4 address it wraps. Anything that is not a plain IP address is refused.
 */
export const isPublicIpAddress = (address: string): boolean => {
  const family = isIP(address);
  if (family === 0 || address.includes("%")) return false;
  return !nonPublicAddresses.check(address, family === 4 ? "ipv4" : "ipv6");
};

const assertEveryAddressIsPublic = (addresses: readonly LookupAddress[]): void => {
  const isEveryAddressPublic = addresses.every(({ address }) => isPublicIpAddress(address));
  if (addresses.length === 0 || !isEveryAddressPublic) {
    throw new RefusedWebAddressError("non_public_address");
  }
};

// A host name keeps a trailing dot in a URL, and an IPv6 host keeps its brackets.
const bareHostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");

const isSocialMediaHost = (host: string): boolean =>
  SOCIAL_MEDIA_HOSTS.some((social) => host === social || host.endsWith(`.${social}`));

/** Refuses every address that is not a plain public web address, by what the address says alone. */
const assertPublicWebUrl = (url: URL): URL => {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new RefusedWebAddressError("scheme");
  }
  if (url.username !== "" || url.password !== "") throw new RefusedWebAddressError("credentials");
  if (url.port !== "") throw new RefusedWebAddressError("port");
  const host = bareHostOf(url);
  if (host === "") throw new RefusedWebAddressError("malformed");
  if (isSocialMediaHost(host)) throw new RefusedWebAddressError("social_media_host");
  const literalFamily = isIP(host);
  if (literalFamily !== 0) assertEveryAddressIsPublic([{ address: host, family: literalFamily }]);
  return url;
};

/** Reads the address a person typed, refusing it as `assertPublicWebUrl` does. */
export const parsePublicWebAddress = (rawAddress: string): URL => {
  try {
    return assertPublicWebUrl(new URL(rawAddress));
  } catch (error) {
    if (error instanceof RefusedWebAddressError) throw error;
    throw new RefusedWebAddressError("malformed");
  }
};

export type ResolveHostAddresses = (hostname: string) => Promise<LookupAddress[]>;

const resolveWithSystemResolver: ResolveHostAddresses = (hostname) =>
  lookupWithSystemResolver(hostname, { all: true, verbatim: true });

const resolveOnlyPublicAddresses = async (
  resolve: ResolveHostAddresses,
  hostname: string,
): Promise<LookupAddress[]> => {
  const addresses = await resolve(hostname);
  assertEveryAddressIsPublic(addresses);
  return addresses;
};

/**
 * The lookup the connection itself runs. Every address a host resolves to must be public, and the
 * addresses it hands back are the ones the socket connects to, so nothing is resolved twice.
 */
export const createPublicAddressLookup =
  (resolve: ResolveHostAddresses): LookupFunction =>
  (hostname, options, callback) => {
    resolveOnlyPublicAddresses(resolve, hostname).then(
      (addresses) => {
        const [first] = addresses;
        if (options.all || first === undefined) return callback(null, addresses);
        return callback(null, first.address, first.family);
      },
      (error: NodeJS.ErrnoException) => callback(error, ""),
    );
  };

export type WebPageSkipReason =
  | "address_refused"
  | "unreachable"
  | "not_html"
  | "too_large"
  | "no_text";

export type WebPageFetchOutcome =
  | { kind: "text"; text: string }
  | { kind: "skipped"; reason: WebPageSkipReason };

class WebPageSkip extends Error {
  constructor(public readonly reason: WebPageSkipReason) {
    super(`web page skipped: ${reason}`);
  }
}

export type PublicWebPageFetchDeps = {
  resolveHostAddresses: ResolveHostAddresses;
  // Replaces the TCP connection. Only a test sets it, to reach a server on the loopback address.
  createConnection?: RequestOptions["createConnection"];
};

const requestOptionsFor = (
  url: URL,
  deps: PublicWebPageFetchDeps,
  signal: AbortSignal,
): RequestOptions => ({
  method: "GET",
  host: bareHostOf(url),
  defaultPort: url.protocol === "https:" ? 443 : 80,
  path: `${url.pathname}${url.search}`,
  headers: {
    "User-Agent": WEB_PAGE_USER_AGENT,
    Accept: "text/html,application/xhtml+xml;q=0.9",
    "Accept-Encoding": "identity",
  },
  lookup: createPublicAddressLookup(deps.resolveHostAddresses),
  // A request with no agent and a connection opener uses the opener; otherwise a fresh agent
  // keeps the connection from being reused.
  agent: deps.createConnection ? undefined : false,
  createConnection: deps.createConnection,
  signal,
});

const requestOnce = (
  url: URL,
  deps: PublicWebPageFetchDeps,
  signal: AbortSignal,
): Promise<IncomingMessage> =>
  new Promise((resolve, reject) => {
    const send = url.protocol === "https:" ? sendHttpsRequest : sendHttpRequest;
    const request = send(requestOptionsFor(url, deps, signal), resolve);
    request.once("error", reject);
    request.end();
  });

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

const redirectLocationOf = (response: IncomingMessage): string | null => {
  const isRedirect = REDIRECT_STATUSES.includes(response.statusCode ?? 0);
  const location = response.headers.location;
  return isRedirect && location !== undefined ? location : null;
};

const isHtmlContentType = (contentType: string | undefined): boolean =>
  /^\s*text\/html\s*(;|$)/i.test(contentType ?? "");

const isUnencoded = (contentEncoding: string | undefined): boolean =>
  contentEncoding === undefined || contentEncoding.trim().toLowerCase() === "identity";

const charsetOf = (contentType: string | undefined): string => {
  const match = (contentType ?? "").match(/charset\s*=\s*"?([^";\s]+)/i);
  return match?.[1] ?? "utf-8";
};

const decodeBody = (body: Buffer, charset: string): string => {
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
};

const readBodyUpToLimit = async (response: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    totalBytes += chunk.length;
    if (totalBytes > WEB_PAGE_MAX_BODY_BYTES) {
      response.destroy();
      throw new WebPageSkip("too_large");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;

const cutVisibleText = (text: string): string => {
  const cut = text.slice(0, WEB_PAGE_TEXT_MAX_CHARACTERS);
  const lastCode = cut.charCodeAt(cut.length - 1);
  const endsInHalfPair = lastCode >= HIGH_SURROGATE_START && lastCode <= HIGH_SURROGATE_END;
  return endsInHalfPair ? cut.slice(0, -1) : cut;
};

const readVisibleText = async (response: IncomingMessage): Promise<string> => {
  const statusCode = response.statusCode ?? 0;
  if (statusCode < 200 || statusCode >= 300) throw new WebPageSkip("unreachable");
  const contentType = response.headers["content-type"];
  if (!isHtmlContentType(contentType)) throw new WebPageSkip("not_html");
  if (!isUnencoded(response.headers["content-encoding"])) throw new WebPageSkip("not_html");
  if (Number(response.headers["content-length"]) > WEB_PAGE_MAX_BODY_BYTES) {
    throw new WebPageSkip("too_large");
  }
  const body = await readBodyUpToLimit(response);
  const text = cutVisibleText(visibleTextOfHtml(decodeBody(body, charsetOf(contentType))));
  if (text.trim() === "") throw new WebPageSkip("no_text");
  return text;
};

// The address a redirect points to goes through the same refusals as the address a person typed.
const nextHopAddress = (current: URL, location: string): URL =>
  assertPublicWebUrl(new URL(location, current));

type FetchProgress = { hop: number };

const fetchTextFollowingRedirects = async (
  rawAddress: string,
  deps: PublicWebPageFetchDeps,
  signal: AbortSignal,
  progress: FetchProgress,
): Promise<string> => {
  let address = parsePublicWebAddress(rawAddress);
  for (;;) {
    const response = await requestOnce(address, deps, signal);
    const location = redirectLocationOf(response);
    if (location === null) return await readVisibleText(response);
    response.destroy();
    if (progress.hop === WEB_PAGE_MAX_REDIRECTS) throw new WebPageSkip("unreachable");
    progress.hop += 1;
    address = nextHopAddress(address, location);
  }
};

// Only the address a person typed is their mistake. A redirect to an address that is refused is the
// page's, so it reads as a page that could not be reached.
const skipReasonOf = (error: unknown, progress: FetchProgress): WebPageSkipReason => {
  if (error instanceof WebPageSkip) return error.reason;
  const isFirstHopRefused = error instanceof RefusedWebAddressError && progress.hop === 0;
  return isFirstHopRefused ? "address_refused" : "unreachable";
};

const fetchOutcomeWithinTimeout = async (
  rawAddress: string,
  deps: PublicWebPageFetchDeps,
): Promise<WebPageFetchOutcome> => {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), WEB_PAGE_FETCH_TIMEOUT_MS);
  const progress: FetchProgress = { hop: 0 };
  try {
    const text = await fetchTextFollowingRedirects(rawAddress, deps, timeout.signal, progress);
    return { kind: "text", text };
  } catch (error) {
    return { kind: "skipped", reason: skipReasonOf(error, progress) };
  } finally {
    clearTimeout(timer);
    // Closes the connection of a page that was skipped before its body was read.
    timeout.abort();
  }
};

/**
 * Builds the page fetch over the given resolver. A fetch runs inside one timeout for every hop
 * and the body, never sends cookies or credentials, and reads at most one page: it returns the
 * page's visible text or the one reason the page was skipped. It runs with tracing suppressed:
 * Sentry's request capture would otherwise keep the address a person typed in a breadcrumb and
 * send trace headers to the organiser's server.
 */
export const createPublicWebPageFetcher =
  (deps: PublicWebPageFetchDeps) =>
  (rawAddress: string): Promise<WebPageFetchOutcome> =>
    suppressTracing(() => fetchOutcomeWithinTimeout(rawAddress, deps));

/** Fetches the visible text of one public web page. The only fetch of an address a person typed. */
export const fetchPublicWebPageText = createPublicWebPageFetcher({
  resolveHostAddresses: resolveWithSystemResolver,
});
