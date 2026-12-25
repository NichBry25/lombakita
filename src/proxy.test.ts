// @vitest-environment node

import {
  getRedirectUrl,
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { config, proxy } from "./proxy";

const ORIGIN = "http://localhost:3000";
const MARK = "x-lombakita-language";

type RequestOptions = { cookie?: string; mark?: string; method?: string };

function requestTo(path: string, { cookie, mark, method = "GET" }: RequestOptions = {}) {
  const headers = new Headers({ host: "localhost:3000" });
  if (cookie) headers.set("cookie", `lombakita-language=${cookie}`);
  if (mark) headers.set(MARK, mark);
  return new NextRequest(`${ORIGIN}${path}`, { method, headers });
}

// The mark the page receives. An incoming mark is only dropped when the request headers are
// replaced, so their replacement is asserted first.
function markReceivedAfter(response: NextResponse): string | null {
  const keptNames = response.headers.get("x-middleware-override-headers");
  expect(keptNames).not.toBeNull();
  if (!keptNames?.split(",").includes(MARK)) return null;
  return response.headers.get(`x-middleware-request-${MARK}`);
}

function expectPassedOn(response: NextResponse) {
  expect(response.headers.get("x-middleware-next")).toBe("1");
  expect(getRedirectUrl(response)).toBeNull();
  expect(isRewrite(response)).toBe(false);
}

function openEnglish() {
  vi.stubEnv("APP_ENV", "preview");
}

function closeEnglish() {
  vi.stubEnv("APP_ENV", "production");
}

beforeEach(openEnglish);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the rules of the proxy", () => {
  it("rule 1: with English closed, an English address redirects to the plain one, query kept", () => {
    closeEnglish();

    const response = proxy(requestTo("/en/competitions?page=2", { cookie: "en" }));

    expect(response.status).toBe(307);
    expect(getRedirectUrl(response)).toBe(`${ORIGIN}/competitions?page=2`);
  });

  it("rule 2: with English closed, any other request passes on without a mark", () => {
    closeEnglish();

    const response = proxy(requestTo("/competitions", { cookie: "en", mark: "en" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBeNull();
  });

  it("rule 3: an English address of a page without English redirects to the plain one", () => {
    const response = proxy(requestTo("/en/syarat-ketentuan?dari=daftar", { cookie: "en" }));

    expect(response.status).toBe(307);
    expect(getRedirectUrl(response)).toBe(`${ORIGIN}/syarat-ketentuan?dari=daftar`);
  });

  it("rule 4: a reader who chose Indonesian is sent from the English address to the plain one", () => {
    const response = proxy(requestTo("/en/competitions?page=2", { cookie: "id" }));

    expect(response.status).toBe(307);
    expect(getRedirectUrl(response)).toBe(`${ORIGIN}/competitions?page=2`);
  });

  it("rule 5: otherwise the plain page is shown under the English address, marked en", () => {
    const response = proxy(requestTo("/en/competitions?page=2", { cookie: "en" }));

    expect(response.status).toBe(200);
    expect(getRedirectUrl(response)).toBeNull();
    expect(getRewrittenUrl(response)).toBe(`${ORIGIN}/competitions?page=2`);
    expect(markReceivedAfter(response)).toBe("en");
  });

  it("rule 6: a reader who chose English is sent from the plain address to the English one", () => {
    const response = proxy(requestTo("/competitions?page=2", { cookie: "en" }));

    expect(response.status).toBe(307);
    expect(getRedirectUrl(response)).toBe(`${ORIGIN}/en/competitions?page=2`);
  });

  it("rule 7: otherwise a plain public address passes on marked id", () => {
    const response = proxy(requestTo("/competitions", { cookie: "id" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBe("id");
  });

  it("rule 8: any other address passes on without a mark", () => {
    const response = proxy(requestTo("/admin", { cookie: "en" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBeNull();
  });
});

describe("a cookie value that is not a known language", () => {
  it("counts as no cookie on an English address", () => {
    const response = proxy(requestTo("/en/competitions", { cookie: "fr" }));

    expect(getRedirectUrl(response)).toBeNull();
    expect(getRewrittenUrl(response)).toBe(`${ORIGIN}/competitions`);
    expect(markReceivedAfter(response)).toBe("en");
    expect(response.headers.get("set-cookie")).toBe(
      "lombakita-language=en; path=/; max-age=31536000; SameSite=Lax",
    );
  });

  it("counts as no cookie on a plain address", () => {
    const response = proxy(requestTo("/competitions", { cookie: "fr" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBe("id");
  });
});

const ADDRESSES = [
  "/",
  "/en",
  "/competitions",
  "/en/competitions",
  "/admin",
  "/en/admin",
  "/syarat-ketentuan",
  "/en/syarat-ketentuan",
];

const CLOSED_REDIRECTS = {
  "/en": "/",
  "/en/competitions": "/competitions",
  "/en/admin": "/admin",
  "/en/syarat-ketentuan": "/syarat-ketentuan",
};

const pathOf = (target: string) => target.slice(ORIGIN.length);

describe("no request is redirected twice", () => {
  it.each([
    {
      gate: "open",
      cookie: "en",
      redirects: {
        "/": "/en",
        "/competitions": "/en/competitions",
        "/en/admin": "/admin",
        "/en/syarat-ketentuan": "/syarat-ketentuan",
      },
    },
    {
      gate: "open",
      cookie: "id",
      redirects: {
        "/en": "/",
        "/en/competitions": "/competitions",
        "/en/admin": "/admin",
        "/en/syarat-ketentuan": "/syarat-ketentuan",
      },
    },
    { gate: "closed", cookie: "en", redirects: CLOSED_REDIRECTS },
    { gate: "closed", cookie: "id", redirects: CLOSED_REDIRECTS },
  ])("with English $gate and the cookie $cookie", ({ gate, cookie, redirects }) => {
    if (gate === "closed") closeEnglish();

    const redirected: Record<string, string> = {};
    for (const address of ADDRESSES) {
      const target = getRedirectUrl(proxy(requestTo(address, { cookie })));
      if (target === null) continue;
      redirected[address] = pathOf(target);
      const secondAnswer = proxy(requestTo(pathOf(target), { cookie }));
      expect(getRedirectUrl(secondAnswer)).toBeNull();
    }

    expect(redirected).toEqual(redirects);
  });

  it("sends an address with a repeated language prefix straight to the plain one", () => {
    const response = proxy(requestTo("/en/en/competitions", { cookie: "id" }));

    expect(getRedirectUrl(response)).toBe(`${ORIGIN}/competitions`);
  });
});

describe("an English address with a repeated prefix", () => {
  it.each([undefined, "en"])(
    "is sent to the address with one prefix, query kept, with the cookie %s",
    (cookie) => {
      const response = proxy(requestTo("/en/en/competitions?page=2", { cookie }));

      expect(response.status).toBe(307);
      expect(getRedirectUrl(response)).toBe(`${ORIGIN}/en/competitions?page=2`);
    },
  );

  it("is not redirected for a POST", () => {
    const response = proxy(requestTo("/en/en/competitions", { method: "POST" }));

    expect(getRedirectUrl(response)).toBeNull();
    expect(getRewrittenUrl(response)).toBe(`${ORIGIN}/competitions`);
  });

  it("is sent to the address with one prefix when the prefix is there three times", () => {
    const response = proxy(requestTo("/en/en/en/competitions"));

    expect(getRedirectUrl(response)).toBe(`${ORIGIN}/en/competitions`);
  });
});

describe("the incoming mark", () => {
  it("is replaced by id on a plain public address without a cookie", () => {
    const response = proxy(requestTo("/competitions", { mark: "en" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBe("id");
  });

  it("is removed on an address that gets no mark", () => {
    const response = proxy(requestTo("/admin", { mark: "en" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBeNull();
  });
});

describe("a method other than GET and HEAD", () => {
  it("is not redirected from a plain public address with the cookie en", () => {
    const response = proxy(requestTo("/competitions", { cookie: "en", method: "POST" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBe("id");
  });

  it("is not redirected from an English address of a page that is not public", () => {
    const response = proxy(requestTo("/en/admin", { method: "POST" }));

    expectPassedOn(response);
    expect(markReceivedAfter(response)).toBeNull();
  });

  it("leaves HEAD redirected as GET is", () => {
    const response = proxy(requestTo("/competitions", { cookie: "en", method: "HEAD" }));

    expect(getRedirectUrl(response)).toBe(`${ORIGIN}/en/competitions`);
  });
});

describe("an English address whose rest names another host", () => {
  it.each(["/en//evil.com", "/en//evil.com/masuk", "/en/\\evil.com"])(
    "is not redirected from %s, with English open or closed",
    (address) => {
      const openAnswer = proxy(requestTo(address));
      closeEnglish();
      const closedAnswer = proxy(requestTo(address));

      expectPassedOn(openAnswer);
      expectPassedOn(closedAnswer);
    },
  );

  // Neither address ends like a file name, so the proxy is what has to refuse the redirect.
  it.each(["/en//evil.com/", "/en//2130706433"])(
    "runs for %s and answers it with no redirect",
    (address) => {
      expect(unstable_doesMiddlewareMatch({ config, url: `${ORIGIN}${address}` })).toBe(true);

      const openAnswer = proxy(requestTo(address));
      closeEnglish();
      const closedAnswer = proxy(requestTo(address));

      expectPassedOn(openAnswer);
      expectPassedOn(closedAnswer);
    },
  );
});

describe("the language cookie of an English page", () => {
  it("is set by a GET and not by a POST, which is still shown the page in English", () => {
    const postAnswer = proxy(requestTo("/en/competitions", { method: "POST" }));
    const getAnswer = proxy(requestTo("/en/competitions"));

    expect(getRewrittenUrl(postAnswer)).toBe(`${ORIGIN}/competitions`);
    expect(markReceivedAfter(postAnswer)).toBe("en");
    expect(postAnswer.headers.get("set-cookie")).toBeNull();
    expect(getAnswer.headers.get("set-cookie")).toBe(
      "lombakita-language=en; path=/; max-age=31536000; SameSite=Lax",
    );
  });

  it("is set to en for a request that brought none", () => {
    const response = proxy(requestTo("/en/competitions"));

    expect(response.headers.get("set-cookie")).toBe(
      "lombakita-language=en; path=/; max-age=31536000; SameSite=Lax",
    );
  });

  it("is not set again for a request that brought en", () => {
    const response = proxy(requestTo("/en/competitions", { cookie: "en" }));

    expect(response.headers.get("set-cookie")).toBeNull();
  });
});

describe("the matcher", () => {
  const runsFor = (path: string) =>
    unstable_doesMiddlewareMatch({ config, url: `${ORIGIN}${path}` });

  it.each([
    "/api/v1/competitions",
    "/_next/static/chunks/main.js",
    "/_next/image",
    "/favicon.ico",
    "/en/logo.png",
  ])("leaves out %s", (path) => {
    expect(runsFor(path)).toBe(false);
  });

  it.each(["/", "/en", "/competitions", "/apikota", "/a.."])("runs for %s", (path) => {
    expect(runsFor(path)).toBe(true);
  });
});
