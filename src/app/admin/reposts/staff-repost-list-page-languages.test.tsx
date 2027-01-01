// @vitest-environment node

// The staff list of reposts and the staff page of one repost, drawn for a reader of English.

import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import {
  DEIDENTIFIED_REPOST_TAKEDOWN_REASON,
  ORGANIZER_TAKEDOWN_REASON,
  POSTER_TAKEDOWN_REASON,
} from "@/lib/reposts/repost-takedown-reasons";
import { readRequestLanguage } from "@/server/language/request-language";

const REPOST_ID = "0b6a3c1e-5d2f-4a8b-9c7e-1f2a3b4c5d6e";

const {
  listStaffRepostPage,
  readInstagramWorkerBanner,
  getStaffRepostDetail,
  getTakedownActorName,
  formProps,
} = vi.hoisted(() => ({
  listStaffRepostPage: vi.fn(),
  readInstagramWorkerBanner: vi.fn(),
  getStaffRepostDetail: vi.fn(),
  getTakedownActorName: vi.fn(),
  formProps: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/navigation", () => ({
  notFound: vi.fn(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/server/auth/page-guard", () => ({
  requireRolePage: async () => ({ user: { id: "staff-1" } }),
}));
vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => ({ user: { id: "staff-1" } }),
}));
vi.mock("@/server/reposts/repost-staff-list-query", () => ({
  listStaffRepostPage,
  countStaffRepostsAwaitingReview: async () => 4,
  countStaffRepostsIncomplete: async () => 2,
}));
vi.mock("@/server/reposts/repost-staff-service", () => ({
  getStaffRepostDetail,
  getTakedownActorName,
}));
vi.mock("@/server/instagram-worker/instagram-worker-banner", () => ({
  readInstagramWorkerBanner,
}));
vi.mock("@/server/instagram-worker/instagram-seen-post-store", () => ({
  readSourcePostLinkOfDraft: async () => "https://instagram.com/p/abc",
}));
vi.mock("@/server/reposts/repost-moderation-service", () => ({
  countOpenTakedownRequests: async () => 3,
}));
vi.mock("@/server/reposts/repost-claim-staff-service", () => ({
  countPendingClaims: async () => 0,
}));
vi.mock("@/components/reposts/repost-form", () => ({
  RepostForm: (props: Record<string, unknown>) => {
    formProps.push(props);
    return null;
  },
}));
vi.mock("@/components/reposts/repost-edit-form-values", () => ({
  toRepostFormValues: () => ({}),
}));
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

import EditRepostPage from "./[competitionId]/page";
import AdminRepostsIncompletePage from "./kurang-lengkap/page";
import AdminRepostsPage from "./page";
import AdminRepostsReviewPage from "./perlu-ditinjau/page";

const drawn = (page: ReactElement): string =>
  renderToStaticMarkup(<LanguageProvider language="en">{page}</LanguageProvider>);

const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, "").trim();

const textsOfTag = (html: string, tag: string): string[] =>
  [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((match) =>
    textOf(match[1] ?? ""),
  );

const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `Lomba ${id}`,
  repostOrigin: null,
  status: "draft",
  registrationEndAt: null,
  takenDownAt: null,
  claimedAt: null,
  updatedAt: new Date("2026-12-21T03:00:00Z"),
  ...overrides,
});

const pageOf = (rows: unknown[]) => ({ rows, total: rows.length });

const addressOf = (address: Record<string, string>) => ({
  searchParams: Promise.resolve(address),
});

const openList = () => AdminRepostsPage(addressOf({}));
const openReview = () => AdminRepostsReviewPage(addressOf({}));
const openIncomplete = () => AdminRepostsIncompletePage(addressOf({}));

beforeEach(() => {
  vi.clearAllMocks();
  formProps.length = 0;
  vi.mocked(readRequestLanguage).mockResolvedValue("en");
  listStaffRepostPage.mockResolvedValue(pageOf([]));
  readInstagramWorkerBanner.mockResolvedValue(null);
  getTakedownActorName.mockResolvedValue("Rina Staf");
});

describe("the staff list of reposts on an English page", () => {
  it("names the page, its queues and its three views", async () => {
    const html = drawn(await openList());

    expect(textsOfTag(html, "h1")[0]).toContain("Competition reposts");
    expect(html).toContain(
      "Competitions from posts on other platforms that you publish under the name Info Lomba.",
    );
    expect(textsOfTag(html, "a")).toEqual(
      expect.arrayContaining([
        "Takedown requests (3)",
        "Pending claims (0)",
        "New repost",
        "All",
        "Needs review (4)",
        "Incomplete (2)",
      ]),
    );
    expect(html).toContain('aria-label="Filter reposts"');
  });

  it.each([
    [
      "all",
      openList,
      "No reposts yet",
      "Start with the New repost button, fill in the details, then publish it.",
    ],
    [
      "needs review",
      openReview,
      "No drafts need review",
      "Drafts from the Instagram reader that have enough details to go live appear here until you publish or delete them.",
    ],
    [
      "incomplete",
      openIncomplete,
      "No drafts are incomplete",
      "Drafts from the Instagram reader whose reading is not yet enough to go live appear here, with the parts that are missing.",
    ],
  ])("says the %s view is empty", async (_view, page, title, description) => {
    const html = drawn(await page());

    expect(html).toContain(title);
    expect(html).toContain(description);
  });

  it("names the table, its columns, each status and its dates", async () => {
    const past = new Date("2026-05-04T03:00:00Z");
    const future = new Date("2027-05-04T03:00:00Z");
    listStaffRepostPage.mockResolvedValue(
      pageOf([
        row("w1", { title: "", repostOrigin: "instagram_worker" }),
        row("live", { status: "published", registrationEndAt: future }),
        row("closed", { status: "published", registrationEndAt: past }),
        row("claimed", { claimedAt: past }),
        row("down", { takenDownAt: past }),
      ]),
    );

    const html = drawn(await openList());

    expect(html).toContain('aria-label="Competition reposts"');
    expect(textsOfTag(html, "th")).toEqual([
      "Title",
      "Status",
      "Registration closes",
      "Last changed",
    ]);
    expect(textsOfTag(html, "a")).toContain("Untitled");
    expect(html).toContain('<span class="status-badge">From Instagram</span>');
    for (const status of ["Draft", "Live", "Closed", "Claimed", "Taken down"]) {
      expect(html).toContain(`>${status}</span>`);
    }
    expect(textsOfTag(html, "time")).toEqual(
      expect.arrayContaining(["4 May 2027", "21 Dec 2026, 10:00"]),
    );
  });

  it("names the review view's table", async () => {
    listStaffRepostPage.mockResolvedValue(pageOf([row("w1")]));

    const html = drawn(await openReview());

    expect(html).toContain('aria-label="Reposts that need review"');
  });

  it("names what an incomplete draft lacks", async () => {
    listStaffRepostPage.mockResolvedValue(
      pageOf([row("w1", { workerMissingFields: ["categories.0.audience", "images"] })]),
    );

    const html = drawn(await openIncomplete());

    expect(html).toContain('aria-label="Incomplete reposts"');
    expect(textsOfTag(html, "th")).toContain("Missing from the reading");
    expect(html).toContain("Branch 1: Audience, Poster");
  });

  it.each([
    ["token_refused", "the Instagram token was refused"],
    ["key_refused", "the AI Fill key was refused"],
    ["empty_runs", "3 runs without a new post"],
    ["config_missing", "the settings in Railway are not complete"],
    ["stale_run", "no new run for more than 17 hours"],
    ["readings_failed", "AI Fill refused the reading requests"],
  ])("says why the reader stopped: %s", async (cause, reason) => {
    readInstagramWorkerBanner.mockResolvedValue({ cause, since: new Date("2026-12-22T02:00:00Z") });

    const html = drawn(await openList());

    expect(html).toContain(
      `The Instagram reader has been stopped since 22 December 2026 at 09:00 WIB: ${reason}. New drafts do not come in until this is resolved.`,
    );
  });
});

const detailOf = (repostPatch: Record<string, unknown>, workerReview: unknown = null) => ({
  repost: {
    id: REPOST_ID,
    title: "Repost Uji",
    status: "published",
    claimedAt: null,
    takenDownAt: null,
    takenDownKind: null,
    takenDownReason: null,
    takenDownByUserId: null,
    ...repostPatch,
  },
  images: [],
  workerReview,
});

const TAKEN_DOWN = {
  title: "",
  takenDownAt: new Date("2026-12-10T03:30:00.000Z"),
  takenDownKind: "staff",
  takenDownReason: "Poster bukan milik pengunggah.",
  takenDownByUserId: "user_staff",
};

const WORKER_REVIEW = { checks: [], notes: [], possibleDuplicate: null };

const editPage = async (): Promise<string> => {
  const page = await EditRepostPage({ params: Promise.resolve({ competitionId: REPOST_ID }) });
  return drawn(page);
};

const detailRowsOf = (html: string): Record<string, string> =>
  Object.fromEntries(
    [...html.matchAll(/<dt>([^<]+)<\/dt><dd>(.*?)<\/dd>/g)].map((match) => [
      match[1]!,
      textOf(match[2]!),
    ]),
  );

describe("the staff page of one repost on an English page", () => {
  it("names a taken-down repost, its way back and its facts", async () => {
    getStaffRepostDetail.mockResolvedValue(detailOf(TAKEN_DOWN, WORKER_REVIEW));

    const html = await editPage();

    expect(textsOfTag(html, "h1")[0]).toContain("Untitled repost");
    expect(html).toContain('aria-label="Back to Competition reposts"');
    expect(html).toContain("From Instagram");
    expect(html).toContain("This repost has been taken down and cannot be changed.");
    expect(textsOfTag(html, "a")).toContain("Back to the repost list");
    const rows = detailRowsOf(html);
    expect(Object.keys(rows)).toEqual(["Basis", "Reason", "Date", "By"]);
    expect(rows.Basis).toBe("By staff");
    expect(rows.Reason).toBe("Poster bukan milik pengunggah.");
    expect(rows.Date).toContain("10 Dec 2026");
    expect(rows.By).toBe("Rina Staf");
  });

  it.each([
    [ORGANIZER_TAKEDOWN_REASON, "Taken down at the request of the organizer."],
    [
      POSTER_TAKEDOWN_REASON,
      "Taken down by the person who posted it or by a manager of the same institution.",
    ],
    [DEIDENTIFIED_REPOST_TAKEDOWN_REASON, "The account of the institution's owner was deleted."],
    [null, "No reason is stored."],
  ])("shows the stored reason %s", async (takenDownReason, shown) => {
    getStaffRepostDetail.mockResolvedValue(detailOf({ ...TAKEN_DOWN, takenDownReason }));

    const rows = detailRowsOf(await editPage());

    expect(rows.Reason?.replaceAll("&#x27;", "'")).toBe(shown);
  });

  it("says what is not recorded", async () => {
    getStaffRepostDetail.mockResolvedValue(
      detailOf({ ...TAKEN_DOWN, takenDownKind: null, takenDownByUserId: null }),
    );

    const rows = detailRowsOf(await editPage());

    expect(rows.Basis).toBe("Not recorded");
    expect(rows.By).toBe("Not recorded");
  });

  it("says a claimed repost cannot be changed", async () => {
    getStaffRepostDetail.mockResolvedValue(
      detailOf({ claimedAt: new Date("2026-12-01T03:00:00.000Z") }),
    );

    const html = await editPage();

    expect(html).toContain(
      "This repost has been claimed by the organizer and cannot be changed from here.",
    );
  });

  it("hands the form its mark and the reader's notes in English", async () => {
    getStaffRepostDetail.mockResolvedValue(detailOf({ status: "draft" }, WORKER_REVIEW));

    await editPage();

    const props = formProps.at(-1)!;
    expect(drawn(props.titleMark as ReactElement)).toBe(
      '<span class="status-badge">From Instagram</span>',
    );
    const review = drawn(props.reviewPart as ReactElement);
    expect(review).toContain("Notes from the Instagram reader");
    expect(review).toContain("The Instagram reader left no notes for this draft.");
  });
});
