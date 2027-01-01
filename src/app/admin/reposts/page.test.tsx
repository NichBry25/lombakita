// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const {
  requireRolePage,
  requireSessionRole,
  redirect,
  listStaffRepostPage,
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
  readInstagramWorkerBanner,
  countOpenTakedownRequests,
  countPendingClaims,
} = vi.hoisted(() => ({
  requireRolePage: vi.fn(),
  requireSessionRole: vi.fn(),
  redirect: vi.fn(),
  listStaffRepostPage: vi.fn(),
  countStaffRepostsAwaitingReview: vi.fn(),
  countStaffRepostsIncomplete: vi.fn(),
  readInstagramWorkerBanner: vi.fn(),
  countOpenTakedownRequests: vi.fn(),
  countPendingClaims: vi.fn(),
}));

vi.mock("@/server/auth/page-guard", () => ({ requireRolePage }));
vi.mock("@/server/auth/session", () => ({ requireSessionRole }));
vi.mock("next/navigation", () => ({ redirect, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/server/reposts/repost-staff-list-query", () => ({
  listStaffRepostPage,
  countStaffRepostsAwaitingReview,
  countStaffRepostsIncomplete,
}));
vi.mock("@/server/instagram-worker/instagram-worker-banner", () => ({
  readInstagramWorkerBanner,
}));
vi.mock("@/server/reposts/repost-moderation-service", () => ({ countOpenTakedownRequests }));
vi.mock("@/server/reposts/repost-claim-staff-service", () => ({ countPendingClaims }));
// Render a real <a> so renderToStaticMarkup does not need a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import { formatWib } from "@/lib/dates/date-format";
import AdminRepostsPage from "./page";
import AdminRepostsIncompletePage from "./kurang-lengkap/page";
import AdminRepostsReviewPage from "./perlu-ditinjau/page";

type Address = Record<string, string | string[]>;

const addressOf = (address: Address) => ({ searchParams: Promise.resolve(address) });

const openList = (address: Address = {}) => AdminRepostsPage(addressOf(address));

const openIncomplete = (address: Address = {}) => AdminRepostsIncompletePage(addressOf(address));

const pageOf = (rows: unknown[], total = rows.length) => ({ rows, total });

const textOfLinkTo = (html: string, href: string): string | undefined => {
  const anchor = html.match(new RegExp(`<a href="${href}"[^>]*>([\\s\\S]*?)</a>`))?.[1];
  return anchor
    ?.replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
};

const openingTagOfLinkTo = (html: string, href: string): string | undefined =>
  html.match(new RegExp(`<a href="${href}"[^>]*>`))?.[0];

const TAKEDOWN_QUEUE_HREF = "/admin/host-checks/penurunan/permintaan";
const CLAIM_QUEUE_HREF = "/admin/host-checks/klaim/menunggu";
const QUEUE_HREFS = [TAKEDOWN_QUEUE_HREF, CLAIM_QUEUE_HREF];

beforeEach(() => {
  vi.clearAllMocks();
  requireRolePage.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  requireSessionRole.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
  redirect.mockImplementation((href: string) => {
    throw new Error(`redirect to ${href}`);
  });
  listStaffRepostPage.mockResolvedValue(pageOf([]));
  countOpenTakedownRequests.mockResolvedValue(3);
  countPendingClaims.mockResolvedValue(0);
  countStaffRepostsAwaitingReview.mockResolvedValue(0);
  countStaffRepostsIncomplete.mockResolvedValue(0);
  readInstagramWorkerBanner.mockResolvedValue(null);
});

describe("the staff repost page", () => {
  it("opens for platform staff only, and counts for the staff account that opened it", async () => {
    await openList();

    expect(requireRolePage).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/reposts",
    });
    expect(requireSessionRole).toHaveBeenCalledWith(["platform_ops"]);
    expect(requireRolePage.mock.invocationCallOrder[0]).toBeLessThan(
      requireSessionRole.mock.invocationCallOrder[0] ?? 0,
    );
    expect(countOpenTakedownRequests).toHaveBeenCalledWith("staff-1");
    expect(countPendingClaims).toHaveBeenCalledWith("staff-1");
  });

  it("has no tile and no control named Kembali, because it opens from the staff menu", async () => {
    const html = renderToStaticMarkup(await openList());

    expect(html).not.toContain("tile-header");
    expect(html).not.toContain("motif-tile");
    expect(html).not.toContain("Kembali");
  });

  it("links the two queues from the title line, each with how many wait", async () => {
    const html = renderToStaticMarkup(await openList());

    expect(textOfLinkTo(html, TAKEDOWN_QUEUE_HREF)).toBe("Permintaan penurunan (3)");
    expect(textOfLinkTo(html, CLAIM_QUEUE_HREF)).toBe("Klaim menunggu (0)");
    expect(html.indexOf("Klaim menunggu")).toBeLessThan(html.indexOf("Belum ada repost"));
  });

  it("puts both pills inside the page heading, after the title", async () => {
    const html = renderToStaticMarkup(await openList());

    const heading = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";
    const markupBeforeFirstPill = heading.slice(0, heading.indexOf("<a "));
    expect(markupBeforeFirstPill.replace(/<[^>]+>/g, "")).toBe("Repost lomba");
    for (const href of QUEUE_HREFS) {
      const anchorTag = openingTagOfLinkTo(heading, href);
      expect(anchorTag).toMatch(/class="status-badge"/);
      expect(anchorTag?.match(/href=/g)).toHaveLength(1);
    }
  });

  it("offers Repost baru as an icon button on a phone", async () => {
    const html = renderToStaticMarkup(await openList());

    const titleRow = html.match(
      /<div class="page-heading-title-row">([\s\S]*?)<\/h1>([\s\S]*?)<\/header>/,
    );
    const phoneAction = titleRow?.[2]?.match(
      /<div class="page-heading-icon-action page-heading-icon-action-phone">([\s\S]*?)<\/div>/,
    )?.[1];
    expect(phoneAction).toContain('href="/repost/baru?dari=daftar"');
    expect(phoneAction).toContain("Repost baru");
    expect(html).toMatch(/class="page-heading-text-action page-heading-text-action-desktop"/);
  });

  it("gives a queue with something waiting the attention tone and an empty queue the neutral one", async () => {
    const html = renderToStaticMarkup(await openList());

    expect(openingTagOfLinkTo(html, TAKEDOWN_QUEUE_HREF)).toContain('data-status="closing"');
    expect(openingTagOfLinkTo(html, CLAIM_QUEUE_HREF)).toContain('data-status="closed"');

    countOpenTakedownRequests.mockResolvedValue(0);
    countPendingClaims.mockResolvedValue(2);
    const swappedHtml = renderToStaticMarkup(await openList());

    expect(openingTagOfLinkTo(swappedHtml, TAKEDOWN_QUEUE_HREF)).toContain('data-status="closed"');
    expect(openingTagOfLinkTo(swappedHtml, CLAIM_QUEUE_HREF)).toContain('data-status="closing"');
    expect(textOfLinkTo(swappedHtml, CLAIM_QUEUE_HREF)).toBe("Klaim menunggu (2)");
  });

  it("names each pill link with its label and its count", async () => {
    const html = renderToStaticMarkup(await openList());

    expect(textOfLinkTo(html, TAKEDOWN_QUEUE_HREF)).toBe("Permintaan penurunan (3)");
    expect(textOfLinkTo(html, CLAIM_QUEUE_HREF)).toBe("Klaim menunggu (0)");
    for (const href of QUEUE_HREFS) {
      expect(openingTagOfLinkTo(html, href)).not.toContain("aria-label");
    }
  });

  it("draws no queue row under the header", async () => {
    const html = renderToStaticMarkup(await openList());

    expect(html.match(/<nav\b/g)).toHaveLength(1);
    const nav = html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(nav).toContain('aria-label="Saring repost"');
    for (const href of QUEUE_HREFS) {
      expect(nav).not.toContain(`href="${href}"`);
    }
    expect(html).not.toContain("Antrean repost");
    const buttonStyledQueueLinks = (html.match(/<a [^>]*>/g) ?? []).filter(
      (anchorTag) =>
        QUEUE_HREFS.some((href) => anchorTag.includes(`href="${href}"`)) &&
        /class="[^"]*\bui-button\b/.test(anchorTag),
    );
    expect(buttonStyledQueueLinks).toEqual([]);
  });

  it("shows the pills on the empty state too", async () => {
    const html = renderToStaticMarkup(await openList());

    for (const href of QUEUE_HREFS) {
      expect(openingTagOfLinkTo(html, href)).not.toBeUndefined();
    }
    expect(html).toContain("Belum ada repost");
  });
});

const B = new Date("2026-12-22T02:00:00Z");

const ROW = (id: string, title: string, repostOrigin: "instagram_worker" | null) => ({
  id,
  title,
  repostOrigin,
  status: "draft",
  registrationEndAt: null,
  takenDownAt: null,
  claimedAt: null,
  updatedAt: new Date("2026-12-21T03:00:00Z"),
});

const BANNER_REASONS_BY_CAUSE = {
  token_refused: "token Instagram ditolak",
  key_refused: "kunci Isian AI ditolak",
  empty_runs: "3 putaran tanpa postingan baru",
  config_missing: "pengaturan di Railway belum lengkap",
  stale_run: "tidak ada putaran baru lebih dari 17 jam",
  readings_failed: "Isian AI menolak permintaan baca",
} as const;

const navOf = (html: string): string => html.match(/<nav\b[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? "";

const linksOf = (markup: string): { attributes: string; text: string }[] =>
  [...markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({
    attributes: match[1] ?? "",
    text: (match[2] ?? "").replace(/<[^>]+>/g, "").trim(),
  }));

const alertTextsOf = (html: string): string[] =>
  [...html.matchAll(/<div\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/div><\/div>/g)].map((match) =>
    (match[1] ?? "").replace(/<[^>]+>/g, "").trim(),
  );

describe("the staff repost page with its views, its marks and its banner", () => {
  it("links the three views of the list, the whole list current, with how many drafts wait in each", async () => {
    countStaffRepostsAwaitingReview.mockResolvedValue(4);
    countStaffRepostsIncomplete.mockResolvedValue(2);

    const html = renderToStaticMarkup(await openList());

    const nav = navOf(html);
    expect(nav).toContain('aria-label="Saring repost"');
    const links = linksOf(nav);
    expect(links).toHaveLength(3);
    expect(links[0]?.attributes).toContain('href="/admin/reposts"');
    expect(links[0]?.attributes).toContain('aria-current="page"');
    expect(links[0]?.text).toBe("Semua");
    expect(links[1]?.attributes).toContain('href="/admin/reposts/perlu-ditinjau"');
    expect(links[1]?.attributes).not.toContain("aria-current");
    expect(links[1]?.text).toBe("Perlu ditinjau (4)");
    expect(links[2]?.attributes).toContain('href="/admin/reposts/kurang-lengkap"');
    expect(links[2]?.attributes).not.toContain("aria-current");
    expect(links[2]?.text).toBe("Kurang lengkap (2)");
    expect(listStaffRepostPage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ view: "all" }),
    );
    expect(countStaffRepostsAwaitingReview).toHaveBeenCalledTimes(1);
    expect(countStaffRepostsIncomplete).toHaveBeenCalledTimes(1);
  });

  it("the Kurang lengkap view names what each draft lacks", async () => {
    listStaffRepostPage.mockResolvedValue(
      pageOf([
        {
          ...ROW("w1", "Olimpiade Sains Uji", "instagram_worker"),
          workerMissingFields: ["categories.0.audience", "images"],
        },
      ]),
    );
    countStaffRepostsIncomplete.mockResolvedValue(1);

    const html = renderToStaticMarkup(await openIncomplete());

    expect(listStaffRepostPage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ view: "incomplete" }),
    );
    expect(html).toContain("Bacaan kurang");
    expect(html).toContain("Cabang 1: Audiens, Poster");
    expect(html).toContain('aria-label="Repost kurang lengkap"');
    const links = linksOf(navOf(html));
    expect(links[2]?.text).toBe("Kurang lengkap (1)");
    expect(links[2]?.attributes).toContain('aria-current="page"');
    expect(links[0]?.attributes).not.toContain("aria-current");
  });

  it("the Kurang lengkap view shows its own empty state", async () => {
    const html = renderToStaticMarkup(await openIncomplete());

    expect(html).toContain("Tidak ada draf yang kurang lengkap");
    expect(html).not.toContain("Belum ada repost");
  });

  it("marks a worker's row Dari Instagram beside its Judul and leaves another row as it was", async () => {
    listStaffRepostPage.mockResolvedValue(
      pageOf([
        ROW("w1", "Olimpiade Sains Uji", "instagram_worker"),
        ROW("s1", "Lomba Poster Uji", null),
      ]),
    );

    const html = renderToStaticMarkup(await openList());

    const badge = '<span class="status-badge">Dari Instagram</span>';
    expect(html.split(badge)).toHaveLength(2);
    const clusters = [
      ...html.matchAll(/<span class="cluster">([\s\S]*?Dari Instagram<\/span>)<\/span>/g),
    ];
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.[1]).toContain('href="/admin/reposts/w1"');
    expect(clusters[0]?.[1]).toContain(badge);
    expect(html).toContain('href="/admin/reposts/s1"');
    expect(clusters[0]?.[1]).not.toContain('href="/admin/reposts/s1"');
    expect(html.split('<span class="cluster">')).toHaveLength(2);
  });

  it("shows the red banner with its cause and its time in WIB, under the heading and above the views", async () => {
    for (const [cause, reason] of Object.entries(BANNER_REASONS_BY_CAUSE)) {
      readInstagramWorkerBanner.mockResolvedValue({ cause, since: B });

      const html = renderToStaticMarkup(await openList());

      expect(html.match(/role="alert"/g)).toHaveLength(1);
      expect(html.match(/data-tone="error"/g)).toHaveLength(1);
      expect(alertTextsOf(html)).toEqual([
        `Pembaca Instagram berhenti sejak ${formatWib(B, "longDateTime")} WIB: ${reason}. Draf baru tidak masuk sampai ini selesai.`,
      ]);
      expect(html.indexOf('role="alert"')).toBeGreaterThan(html.indexOf("</h1>"));
      expect(html.indexOf('role="alert"')).toBeLessThan(html.indexOf("Saring repost"));
    }
  });

  it("shows no banner when the reader returns none", async () => {
    const html = renderToStaticMarkup(await openList());

    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain("Pembaca Instagram berhenti");
  });
});

const SOME_ROW = ROW("s1", "Olimpiade Biologi Uji", null);

const SEARCH_FORM = 'role="search"';

describe("the staff repost page with its search, its filters and its pages", () => {
  it("hands the filters, the page and the rows of the address to the read", async () => {
    listStaffRepostPage.mockResolvedValue(pageOf([SOME_ROW], 12));

    await openList({ q: "biologi", status: "tayang", asal: "instagram", page: "2", baris: "5" });

    expect(listStaffRepostPage).toHaveBeenCalledExactlyOnceWith({
      view: "all",
      filters: { text: "biologi", status: "live", origin: "instagram" },
      page: 2,
      pageSize: 5,
      now: expect.any(Date),
    });
  });

  it("asks for page 1 of 20 rows with no filter when the address names nothing", async () => {
    await openList();

    expect(listStaffRepostPage).toHaveBeenCalledExactlyOnceWith({
      view: "all",
      filters: { text: "", status: null, origin: null },
      page: 1,
      pageSize: 20,
      now: expect.any(Date),
    });
  });

  it("keeps the filters in the link of the next page", async () => {
    listStaffRepostPage.mockResolvedValue(pageOf([SOME_ROW], 45));

    const html = renderToStaticMarkup(await openList({ q: "biologi", status: "tayang" }));

    expect(html).toContain('href="/admin/reposts?q=biologi&amp;status=tayang&amp;page=2"');
    expect(html).toContain('aria-label="Halaman repost"');
    expect(html).toContain(SEARCH_FORM);
    expect(html).toContain("45 repost cocok");
  });

  it("says that nothing matches and links to the list without its filters", async () => {
    const html = renderToStaticMarkup(await openList({ q: "zzz", asal: "staf", baris: "5" }));

    expect(html).toContain("Tidak ada repost yang cocok");
    expect(html).toContain("Coba kata lain atau pilih filter lain.");
    expect(textOfLinkTo(html, "/admin/reposts\\?baris=5")).toBe("Bersihkan filter");
    expect(html).toContain(SEARCH_FORM);
    expect(html).toContain('<p class="sr-only" role="status">0 repost cocok</p>');
    expect(html).not.toContain("Belum ada repost");
  });

  it("asks for another word only in a view that has no filter to change", async () => {
    const html = renderToStaticMarkup(await openIncomplete({ q: "zzz" }));

    expect(html).toContain("Coba kata lain.");
    expect(html).not.toContain("pilih filter lain");
    expect(textOfLinkTo(html, "/admin/reposts/kurang-lengkap")).toBeDefined();
  });

  it("shows today's text and no controls on an empty list without filters", async () => {
    const html = renderToStaticMarkup(await openList());

    expect(html).toContain("Belum ada repost");
    expect(html).not.toContain("Tidak ada repost yang cocok");
    expect(html).not.toContain(SEARCH_FORM);
    expect(html).toContain('<p class="sr-only" role="status"></p>');
  });

  it("shows the controls and no count line once the view holds a repost", async () => {
    listStaffRepostPage.mockResolvedValue(pageOf([SOME_ROW]));

    const html = renderToStaticMarkup(await openList());

    expect(html).toContain(SEARCH_FORM);
    expect(html).not.toContain("repost cocok");
  });

  it("sends a page past the end to the last page, the filters kept", async () => {
    listStaffRepostPage.mockResolvedValue(pageOf([], 25));

    await expect(openList({ q: "biologi", page: "9" })).rejects.toThrow(
      "redirect to /admin/reposts?q=biologi&page=2",
    );
  });

  it.each([
    ["Semua", AdminRepostsPage],
    ["Perlu ditinjau", AdminRepostsReviewPage],
    ["Kurang lengkap", AdminRepostsIncompletePage],
  ])("reads nothing before the role check refuses, on %s", async (_view, openPage) => {
    requireRolePage.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(openPage(addressOf({ q: "biologi" }))).rejects.toThrow("NEXT_REDIRECT");

    expect(listStaffRepostPage).not.toHaveBeenCalled();
    expect(countStaffRepostsAwaitingReview).not.toHaveBeenCalled();
    expect(countStaffRepostsIncomplete).not.toHaveBeenCalled();
  });
});
