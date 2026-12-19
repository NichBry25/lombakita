// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const REPOST_ID = "0b6a3c1e-5d2f-4a8b-9c7e-1f2a3b4c5d6e";

const { mockRequireRolePage, mockGetStaffRepostDetail, mockGetTakedownActorName } = vi.hoisted(
  () => ({
    mockRequireRolePage: vi.fn(),
    mockGetStaffRepostDetail: vi.fn(),
    mockGetTakedownActorName: vi.fn(),
  }),
);

vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("@/server/auth/page-guard", () => ({ requireRolePage: mockRequireRolePage }));
vi.mock("@/server/reposts/repost-staff-service", () => ({
  getStaffRepostDetail: mockGetStaffRepostDetail,
  getTakedownActorName: mockGetTakedownActorName,
}));
vi.mock("@/components/reposts/repost-form", () => ({ RepostForm: () => null }));
vi.mock("@/components/reposts/repost-form-initial-values", () => ({
  toRepostFormValues: () => ({}),
}));

import EditRepostPage from "./page";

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
  mockRequireRolePage.mockResolvedValue({ user: { id: "user-1" } });
  mockGetTakedownActorName.mockResolvedValue("Rina Staf");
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
