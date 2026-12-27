// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { PublicReviewRecord } from "@/server/competitions/competition-reviews-service";
import { DetailReviews } from "./detail-reviews";

vi.mock("./review-upvote-button", () => ({ ReviewUpvoteButton: () => null }));

const reviewBy = (id: string, authorName: string | null): PublicReviewRecord => ({
  id,
  stars: 4,
  body: null,
  authorName,
  createdAt: new Date("2027-01-02T10:00:00.000Z"),
  upvoteCount: 0,
  upvotedByMe: false,
  writtenByMe: false,
});

const writersShown = (language: AppLanguage, authorName: string | null): string[] => {
  const { container } = render(
    <DetailReviews
      summary={{ count: 1, averageStars: 4 }}
      reviews={[reviewBy("review-1", authorName)]}
      competitionId="comp-1"
      expectedUserId={null}
      allReviewsHref="/ulasan"
      notice={null}
      form={null}
      language={language}
    />,
  );
  const names = container.querySelectorAll(".detail-review-item strong");
  return Array.from(names, (name) => name.textContent ?? "");
};

afterEach(() => {
  cleanup();
});

describe("the writer of a review, in both languages", () => {
  it.each([
    ["id", "without a name", null, "Peserta"],
    ["en", "without a name", null, "Participant"],
    ["id", "with a deleted account", "Akun dihapus", "Akun dihapus"],
    ["en", "with a deleted account", "Akun dihapus", "Deleted account"],
    ["id", "with a name", "Rina Wulandari", "Rina Wulandari"],
    ["en", "with a name", "Rina Wulandari", "Rina Wulandari"],
  ] as const)("shows in %s a writer %s", (language, _writer, authorName, shown) => {
    expect(writersShown(language, authorName)).toEqual([shown]);
    expect(screen.getByRole("heading", { level: 2 })).toBeTruthy();
  });
});
