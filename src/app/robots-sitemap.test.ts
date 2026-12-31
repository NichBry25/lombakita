// @vitest-environment node
//
// robots.txt and the sitemap, and the property that matters more than either: that they agree.
//
// A route missing from the sitemap but not disallowed is still indexable, and a route in the
// sitemap that robots.txt disallows is a crawler being invited to a door it has been told not to
// open. Neither file is wrong on its own in either case, which is why the agreement is asserted
// here rather than left to a reading of the two.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DISALLOWED_PATH_PREFIXES,
  STATIC_INDEXABLE_PATHS,
  isPathDisallowed,
} from "@/config/indexable-routes";
import { absoluteSiteUrl } from "@/config/site-url";
import { toEnglishAddress, toPlainAddress } from "@/lib/language/english-address";

const listSitemapCompetitions = vi.fn();
const listSitemapInstitutions = vi.fn();

vi.mock("@/server/competitions/competition-public-service", () => ({
  listSitemapCompetitions: () => listSitemapCompetitions(),
}));

vi.mock("@/server/institution-workspace/institution-public-service", () => ({
  listSitemapInstitutions: () => listSitemapInstitutions(),
}));

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import * as sitemapModule from "@/app/sitemap";

const UPDATED_AT = new Date("2026-09-01T00:00:00.000Z");

function runAsProduction() {
  vi.stubEnv("APP_ENV", "production");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  runAsProduction();
  listSitemapCompetitions.mockResolvedValue([
    { institutionSlug: "seed-academy", slug: "seed-open", updatedAt: UPDATED_AT },
  ]);
  listSitemapInstitutions.mockResolvedValue([{ slug: "seed-academy", updatedAt: UPDATED_AT }]);
});

/** The path part of an absolute sitemap URL, which is what the disallow rules are written against. */
const pathOf = (url: string): string => new URL(url).pathname;

const withEnglishForms = (plainPaths: string[]): string[] => [
  ...plainPaths,
  ...plainPaths.map(toEnglishAddress),
];

// robots.txt reads a rule as the start of a path, where `*` stands for any run of characters.
const fallsUnderRule = (path: string, rule: string): boolean => {
  const literals = rule.split("*").map((literal) => literal.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${literals.join(".*")}`).test(path);
};

describe("robots.txt", () => {
  it("points a crawler at the sitemap with an absolute URL", () => {
    const { sitemap: sitemapUrl } = robots();

    expect(typeof sitemapUrl).toBe("string");
    expect(sitemapUrl as string).toMatch(/^https?:\/\/.+\/sitemap\.xml$/);
  });

  it("allows the site root, so the indexable pages are reachable", () => {
    const rules = robots().rules;

    expect(Array.isArray(rules)).toBe(false);
    expect((rules as { allow?: string | string[] }).allow).toBe("/");
  });

  it("disallows the auth, diagnostic and role-gated surfaces", () => {
    const disallow = (robots().rules as { disallow?: string[] }).disallow ?? [];

    for (const expected of ["/auth/", "/dev/", "/admin", "/api/"]) {
      expect(disallow).toContain(expected);
    }
  });
});

describe("sitemap.xml", () => {
  it("lists the static public pages", async () => {
    const paths = (await sitemap()).map((entry) => pathOf(entry.url));

    expect(paths).toEqual(
      expect.arrayContaining([
        "/",
        "/competitions",
        "/kontak",
        "/syarat-ketentuan",
        "/kebijakan-privasi",
        "/tentang",
        "/panduan",
      ]),
    );
  });

  it("lists a competition detail page under its organizer's slug", async () => {
    const paths = (await sitemap()).map((entry) => pathOf(entry.url));

    expect(paths).toContain("/competitions/seed-academy/seed-open");
  });

  it("lists an organizer's public page", async () => {
    const paths = (await sitemap()).map((entry) => pathOf(entry.url));

    expect(paths).toContain("/institution/seed-academy");
  });

  it("emits absolute URLs, since a sitemap of relative paths is not a sitemap", async () => {
    for (const entry of await sitemap()) {
      expect(entry.url).toMatch(/^https?:\/\//);
    }
  });

  it("advertises nothing beyond what the database and the static set hand it", async () => {
    // Asserted as a SET against its own inputs rather than as a count. A count pin fires when a
    // page joins the indexable set, but the way to make it green is to bump the number — which is
    // exactly what someone does, and the number carries no opinion about whether the new page is
    // one the sitemap should be advertising. This says the same thing in a form that cannot be
    // satisfied that way: every entry traces to the static set or to a row a query returned.
    const paths = (await sitemap()).map((entry) => pathOf(entry.url));

    const plainPaths = [
      ...STATIC_INDEXABLE_PATHS,
      "/competitions/seed-academy/seed-open",
      "/institution/seed-academy",
    ];
    expect([...paths].sort()).toEqual(withEnglishForms(plainPaths).sort());
  });

  it("carries the entity's own last-modified date, not the time the file was built", async () => {
    const entries = await sitemap();
    const competition = entries.find(
      (entry) => pathOf(entry.url) === "/competitions/seed-academy/seed-open",
    );

    expect(competition?.lastModified).toEqual(UPDATED_AT);
  });

  it("emits nothing when the database has no published content but the static pages remain", async () => {
    listSitemapCompetitions.mockResolvedValue([]);
    listSitemapInstitutions.mockResolvedValue([]);

    const paths = (await sitemap()).map((entry) => pathOf(entry.url));

    expect([...paths].sort()).toEqual(withEnglishForms([...STATIC_INDEXABLE_PATHS]).sort());
  });
});

describe("robots.txt and the sitemap agree", () => {
  it("never advertises a URL that robots.txt disallows", async () => {
    for (const entry of await sitemap()) {
      const path = pathOf(entry.url);
      expect(isPathDisallowed(path), `${path} is in the sitemap and disallowed by robots.txt`).toBe(
        false,
      );
    }
  });

  it("no address of the sitemap falls under a rule of robots.txt", async () => {
    const rules = (robots().rules as { disallow?: string[] }).disallow ?? [];
    const paths = (await sitemap()).map((entry) => pathOf(entry.url));

    expect(paths).toContain("/en/competitions/seed-academy/seed-open");
    for (const path of paths) {
      const matchedRules = rules.filter((rule) => fallsUnderRule(path, rule));
      expect(matchedRules, `${path} is in the sitemap and disallowed`).toEqual([]);
    }
  });

  it("advertises no auth, diagnostic, profile or gated route", async () => {
    const paths = (await sitemap()).map((entry) => toPlainAddress(pathOf(entry.url)));

    for (const forbidden of [
      "/auth",
      "/suspended",
      "/dev",
      "/admin",
      "/candidate-dashboard",
      "/recruiter-dashboard",
      "/finance",
      "/inbox",
      "/saved",
      "/profile",
      "/api",
    ]) {
      expect(paths.some((path) => path.startsWith(forbidden))).toBe(false);
    }
  });

  it("advertises no public profile page, which DEC-0196 withholds from search", async () => {
    // `/[username]` is a root-level dynamic segment, so a profile URL is a single path segment and
    // cannot be told apart from `/kontak` by any prefix rule. The only defence is that nothing
    // puts one in the sitemap, which is what this asserts.
    const paths = (await sitemap()).map((entry) => toPlainAddress(pathOf(entry.url)));
    const knownStatic = [
      "/",
      "/competitions",
      "/kontak",
      "/syarat-ketentuan",
      "/kebijakan-privasi",
      "/tentang",
      "/panduan",
    ];

    for (const path of paths) {
      const isSingleSegment = path.split("/").filter(Boolean).length === 1;
      if (isSingleSegment) {
        expect(knownStatic, `${path} looks like a profile URL`).toContain(path);
      }
    }
  });
});

// LAUNCH-D1: the sitemap follows publication on a WINDOW rather than immediately.
//
// Without a revalidate the route is evaluated per request, so a crawler fetching it during a busy
// minute pays for two full-table reads every time. With a window that is too long, a withdrawn
// competition stays advertised to a crawler long after it left the site.
describe("the sitemap's freshness window", () => {
  it("declares a window at all, rather than being evaluated per request", () => {
    expect(sitemapModule.revalidate).toBe(300);
  });

  it("is short enough that a withdrawal leaves the sitemap, and long enough not to be a per-request read", () => {
    expect(sitemapModule.revalidate).toBeGreaterThan(0);
    expect(sitemapModule.revalidate).toBeLessThanOrEqual(3600);
  });
});

describe("robots.txt and the sitemap in production", () => {
  it("disallows exactly the declared rules and their English forms", () => {
    const englishRules = DISALLOWED_PATH_PREFIXES.map((prefix) => `/en${prefix}`);

    expect(robots().rules).toStrictEqual({
      userAgent: "*",
      allow: "/",
      disallow: [...DISALLOWED_PATH_PREFIXES, ...englishRules],
    });
  });

  it("lists every page with alternates", async () => {
    for (const entry of await sitemap()) {
      expect(entry.alternates?.languages).toBeDefined();
    }
  });
});

describe("the English rules of robots.txt", () => {
  it.each(["/admin", "/competitions/*/*/registration"])(
    "disallows %s with and without the English prefix",
    (rule) => {
      const disallow = (robots().rules as { disallow?: string[] }).disallow ?? [];

      expect(disallow).toContain(rule);
      expect(disallow).toContain(`/en${rule}`);
    },
  );
});

describe("the English addresses of the sitemap", () => {
  const entriesOf = async (paths: string[]) => {
    const urls = paths.map(absoluteSiteUrl);
    return (await sitemap()).filter((entry) => urls.includes(entry.url));
  };

  const bothEntriesOf = (plain: string, english: string, facts: object = {}) => {
    const languages = {
      id: absoluteSiteUrl(plain),
      en: absoluteSiteUrl(english),
      "x-default": absoluteSiteUrl(plain),
    };
    return [plain, english].map((path) => ({
      url: absoluteSiteUrl(path),
      ...facts,
      alternates: { languages },
    }));
  };

  it.each(["/tentang", "/syarat-ketentuan", "/kebijakan-privasi"])(
    "lists the static page %s at both addresses, each naming both",
    async (plain) => {
      const entries = await entriesOf([plain, `/en${plain}`]);

      expect(entries).toStrictEqual(bothEntriesOf(plain, `/en${plain}`));
    },
  );

  it.each(["/competitions/seed-academy/seed-open", "/institution/seed-academy"])(
    "lists %s at both addresses, each with the row's last-modified date",
    async (plain) => {
      const entries = await entriesOf([plain, `/en${plain}`]);

      expect(entries).toStrictEqual(
        bothEntriesOf(plain, `/en${plain}`, { lastModified: UPDATED_AT }),
      );
    },
  );
});
