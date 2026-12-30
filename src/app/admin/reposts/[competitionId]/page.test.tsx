// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const REPOST_ID = "0b6a3c1e-5d2f-4a8b-9c7e-1f2a3b4c5d6e";

const {
  mockRequireRolePage,
  mockGetStaffRepostDetail,
  mockGetTakedownActorName,
  mockReadSourcePostLink,
  formProps,
} = vi.hoisted(() => ({
  mockRequireRolePage: vi.fn(),
  mockGetStaffRepostDetail: vi.fn(),
  mockGetTakedownActorName: vi.fn(),
  mockReadSourcePostLink: vi.fn(),
  formProps: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/reposts/repost-staff-service", () => ({
  getStaffRepostDetail: mockGetStaffRepostDetail,
  getTakedownActorName: mockGetTakedownActorName,
}));
vi.mock("@/server/instagram-worker/instagram-seen-post-store", () => ({
  readSourcePostLinkOfDraft: mockReadSourcePostLink,
}));
vi.mock("@/components/reposts/repost-form", () => ({
  RepostForm: (props: Record<string, unknown>) => {
    formProps.push(props);
    return null;
  },
}));
vi.mock("@/components/reposts/repost-edit-form-values", () => ({
  toRepostFormValues: ({ repost }: { repost: { originalPostUrl?: string | null } }) => ({
    originalPostUrl: repost.originalPostUrl ?? "",
  }),
}));

import EditRepostPage from "./page";
import { readRequestLanguage } from "@/server/language/request-language";

const LOCKED_SENTENCE = "Repost ini sudah diturunkan dan tidak bisa diubah.";

const detailOf = (repostPatch: Record<string, unknown>) => ({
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
  workerReview: null,
});

const TAKEN_DOWN = {
  takenDownAt: new Date("2026-12-10T03:30:00.000Z"),
  takenDownKind: "staff",
  takenDownReason: "Poster bukan milik pengunggah.",
  takenDownByUserId: "user_staff",
};

const renderPage = async (): Promise<string> => {
  const page = await EditRepostPage({ params: Promise.resolve({ competitionId: REPOST_ID }) });
  return renderToStaticMarkup(page);
};

const detailRowsOf = (html: string): Record<string, string> => {
  const rows: Record<string, string> = {};
  for (const match of html.matchAll(/<dt>([^<]+)<\/dt><dd>(.*?)<\/dd>/g)) {
    rows[match[1]!] = match[2]!.replace(/<[^>]+>/g, "");
  }
  return rows;
};

beforeEach(() => {
  vi.clearAllMocks();
  formProps.length = 0;
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-1" } });
  mockGetTakedownActorName.mockResolvedValue("Rina Staf");
  mockReadSourcePostLink.mockResolvedValue(null);
});

describe("the staff page of a taken-down repost", () => {
  it("shows the kind, the reason, the date and the person of a taken-down repost under the locked sentence", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(detailOf(TAKEN_DOWN));

    const html = await renderPage();

    expect(html).toContain(LOCKED_SENTENCE);
    expect(html).toContain("Kembali ke daftar repost");
    const rows = detailRowsOf(html);
    expect(Object.keys(rows)).toEqual(["Dasar", "Alasan", "Tanggal", "Oleh"]);
    expect(rows.Dasar).toBe("Oleh staf");
    expect(rows.Alasan).toBe("Poster bukan milik pengunggah.");
    expect(rows.Tanggal).toMatch(/2026/);
    expect(rows.Oleh).toBe("Rina Staf");
    expect(mockGetTakedownActorName).toHaveBeenCalledWith("user_staff");
    expect(html.indexOf(LOCKED_SENTENCE)).toBeLessThan(html.indexOf("Dasar"));
  });

  it("says there is no stored reason", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(detailOf({ ...TAKEN_DOWN, takenDownReason: null }));

    const rows = detailRowsOf(await renderPage());

    expect(rows.Alasan).toBe("Tidak ada alasan yang tersimpan.");
  });

  it("says nobody is recorded", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(
      detailOf({ ...TAKEN_DOWN, takenDownByUserId: null }),
    );

    const rows = detailRowsOf(await renderPage());

    expect(rows.Oleh).toBe("Tidak tercatat");
    expect(mockGetTakedownActorName).not.toHaveBeenCalled();
  });

  it("says nobody is recorded when no name is found for the id", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(detailOf(TAKEN_DOWN));
    mockGetTakedownActorName.mockResolvedValue(null);

    const rows = detailRowsOf(await renderPage());

    expect(rows.Oleh).toBe("Tidak tercatat");
  });

  it("adds no detail rows to a claimed repost that was not taken down", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(
      detailOf({ claimedAt: new Date("2026-12-01T03:00:00.000Z") }),
    );

    const html = await renderPage();

    expect(html).toContain("Repost ini sudah diklaim penyelenggara");
    expect(detailRowsOf(html)).toEqual({});
    expect(mockGetTakedownActorName).not.toHaveBeenCalled();
  });
});

describe("the staff page of a repost the Instagram worker made", () => {
  const REVIEW_OF_DRAFT = {
    checks: [],
    notes: ["Ambil poster dari akun penyelenggara"],
    possibleDuplicate: null,
  };
  const MARK_MARKUP = '<span class="status-badge">Dari Instagram</span>';

  const lastFormProps = (): Record<string, unknown> => {
    const props = formProps.at(-1);
    if (!props) throw new Error("The form was not rendered");
    return props;
  };

  const h1Of = (html: string): string => html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "";

  it("marks a worker draft and hands the form its notes Card", async () => {
    mockGetStaffRepostDetail.mockResolvedValue({
      ...detailOf({ status: "draft" }),
      workerReview: REVIEW_OF_DRAFT,
    });

    await renderPage();

    const props = lastFormProps();
    expect(renderToStaticMarkup(props.titleMark as ReactElement)).toBe(MARK_MARKUP);
    const reviewMarkup = renderToStaticMarkup(props.reviewPart as ReactElement);
    expect(reviewMarkup).toContain("Catatan pembaca Instagram");
    expect(reviewMarkup).toContain("Ambil poster dari akun penyelenggara");
  });

  it("marks a published worker repost and gives it no notes Card", async () => {
    mockGetStaffRepostDetail.mockResolvedValue({
      ...detailOf({ status: "published" }),
      workerReview: REVIEW_OF_DRAFT,
    });

    await renderPage();

    const props = lastFormProps();
    expect(renderToStaticMarkup(props.titleMark as ReactElement)).toBe(MARK_MARKUP);
    expect(props.reviewPart).toBeUndefined();
  });

  it("gives a repost a person started neither", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(detailOf({ status: "draft" }));

    await renderPage();

    const props = lastFormProps();
    expect(props.titleMark).toBeUndefined();
    expect(props.reviewPart).toBeUndefined();
  });

  it.each([
    ["a reader draft", { status: "draft", repostOrigin: "instagram_worker" }, true],
    ["a typed draft", { status: "draft", repostOrigin: null }, false],
    ["a posted reader repost", { status: "published", repostOrigin: "instagram_worker" }, false],
  ])("decides the marks of the form for %s", async (_case, stored, marksOwnCheckFields) => {
    mockGetStaffRepostDetail.mockResolvedValue(detailOf(stored));

    await renderPage();

    expect(lastFormProps().marksOwnCheckFields).toBe(marksOwnCheckFields);
  });

  it("marks the heading of a taken-down worker repost's locked page", async () => {
    mockGetStaffRepostDetail.mockResolvedValue({
      ...detailOf(TAKEN_DOWN),
      workerReview: REVIEW_OF_DRAFT,
    });
    const markedHtml = await renderPage();

    mockGetStaffRepostDetail.mockResolvedValue(detailOf(TAKEN_DOWN));
    const unmarkedHtml = await renderPage();

    expect(h1Of(markedHtml)).toContain("Dari Instagram");
    expect(h1Of(unmarkedHtml)).not.toContain("Dari Instagram");
  });

  const SOURCE_LINK = "https://www.instagram.com/p/SUMBER1/";

  const workerDetailOf = (status: string) => ({
    ...detailOf({ status }),
    workerReview: REVIEW_OF_DRAFT,
  });

  const reviewMarkupOfLastForm = (): string =>
    renderToStaticMarkup(lastFormProps().reviewPart as ReactElement);

  it("hands the notes Card of a worker draft the button to its source post", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(workerDetailOf("draft"));
    mockReadSourcePostLink.mockResolvedValue(SOURCE_LINK);

    await renderPage();

    expect(mockReadSourcePostLink).toHaveBeenCalledWith(REPOST_ID);
    expect(reviewMarkupOfLastForm()).toContain("Buka postingan sumber");
    expect(reviewMarkupOfLastForm()).toContain(`href="${SOURCE_LINK}"`);
  });

  it("shows no button on a worker draft with no stored link", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(workerDetailOf("draft"));

    await renderPage();

    expect(reviewMarkupOfLastForm()).not.toContain("Buka postingan sumber");
  });

  it("reads no source link for a published worker repost or a repost a person started", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(workerDetailOf("published"));
    await renderPage();

    mockGetStaffRepostDetail.mockResolvedValue(detailOf({ status: "draft" }));
    await renderPage();

    expect(mockReadSourcePostLink).not.toHaveBeenCalled();
  });

  const STORED_LINK = "https://www.instagram.com/p/TERSIMPAN1/";

  const workerDraftHolding = (originalPostUrl: string | null) => ({
    ...detailOf({ status: "draft", originalPostUrl }),
    workerReview: REVIEW_OF_DRAFT,
  });

  const fieldValueOfLastForm = (): string | undefined =>
    (lastFormProps().initialValues as { originalPostUrl?: string }).originalPostUrl;

  it("gives the card and the field the stored source post link and does not read the store", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(workerDraftHolding(STORED_LINK));
    mockReadSourcePostLink.mockResolvedValue(SOURCE_LINK);

    await renderPage();

    expect(reviewMarkupOfLastForm()).toContain(`href="${STORED_LINK}"`);
    expect(fieldValueOfLastForm()).toBe(STORED_LINK);
    expect(mockReadSourcePostLink).not.toHaveBeenCalled();
  });

  it("with an empty stored value the card links to the reader's record and the field is empty", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(workerDraftHolding(null));
    mockReadSourcePostLink.mockResolvedValue(SOURCE_LINK);

    await renderPage();

    expect(reviewMarkupOfLastForm()).toContain(`href="${SOURCE_LINK}"`);
    expect(fieldValueOfLastForm()).toBe("");
  });

  it("leaves the card and the field without a link when the store holds none either", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(workerDraftHolding(null));

    await renderPage();

    expect(reviewMarkupOfLastForm()).not.toContain("Buka postingan sumber");
    expect(fieldValueOfLastForm()).toBe("");
  });

  it("reads no source link when the staff gate refuses", async () => {
    mockGetStaffRepostDetail.mockResolvedValue(workerDetailOf("draft"));
    mockRequireRolePage.mockRejectedValue(new Error("gate refused"));

    await expect(renderPage()).rejects.toThrow("gate refused");

    expect(mockReadSourcePostLink).not.toHaveBeenCalled();
  });
});

const sourceFilesUnder = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFilesUnder(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });

describe("the reads of a source post link", () => {
  it("only the staff page of a repost reads the source post link", () => {
    const readers = sourceFilesUnder("src").filter((path) =>
      readFileSync(path, "utf8").includes("readSourcePostLinkOfDraft"),
    );

    expect(readers.sort()).toEqual([
      "src/app/admin/reposts/[competitionId]/page.tsx",
      "src/server/instagram-worker/instagram-seen-post-store.ts",
    ]);
  });

  it("only the seen post store reads the stored link, and no new file reads the seen posts", () => {
    const filesHolding = (text: string): string[] =>
      sourceFilesUnder("src")
        .filter((path) => readFileSync(path, "utf8").includes(text))
        .sort();

    expect(filesHolding("instagramSeenPosts.permalink")).toEqual([
      "src/server/instagram-worker/instagram-seen-post-store.ts",
    ]);
    expect(filesHolding("instagramSeenPosts")).toEqual([
      "src/server/db/schema.ts",
      "src/server/instagram-worker/instagram-duplicate-check.ts",
      "src/server/instagram-worker/instagram-seen-post-store.ts",
      "src/server/instagram-worker/instagram-worker-draft-retention.ts",
    ]);
  });
});

describe("a deleted staff account that took a repost down", () => {
  it.each([
    ["id", "Oleh", "Akun dihapus"],
    ["en", "By", "Deleted account"],
  ] as const)("is named in the take-down details in %s", async (language, label, name) => {
    vi.mocked(readRequestLanguage).mockResolvedValueOnce(language);
    mockGetStaffRepostDetail.mockResolvedValue(detailOf(TAKEN_DOWN));
    mockGetTakedownActorName.mockResolvedValue("Akun dihapus");

    const rows = detailRowsOf(await renderPage());

    expect(rows[label]).toBe(name);
  });
});
