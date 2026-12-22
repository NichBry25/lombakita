// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  findDuplicateMatch,
  matchOfTarget,
  type DuplicateSubject,
  type DuplicateTarget,
} from "@/server/instagram-worker/instagram-duplicate-check";

const NOW = new Date("2026-12-03T03:00:00Z");

const SUBJECT: DuplicateSubject = {
  judulKey: "olimpiade sains contoh",
  organizerKey: "himpunan uji",
  latestCloseAt: new Date("2026-12-20T16:59:00Z"),
};

const targetOf = (overrides: Partial<DuplicateTarget> = {}): DuplicateTarget => ({
  kind: "listing",
  id: "target-1",
  judulKey: SUBJECT.judulKey,
  organizerKey: SUBJECT.organizerKey,
  latestCloseAt: null,
  ...overrides,
});

const closing = (isoDate: string): Date => new Date(`${isoDate}T16:59:00Z`);

describe("matchOfTarget", () => {
  it("a same pair with an open target that closes no earlier is clear", () => {
    const listing = targetOf({ kind: "listing", latestCloseAt: closing("2026-12-25") });
    const draft = targetOf({ kind: "staff_draft", latestCloseAt: null });

    expect(matchOfTarget(SUBJECT, listing, NOW)).toBe("clear");
    expect(matchOfTarget(SUBJECT, draft, NOW)).toBe("clear");
  });

  it("a same pair with a closed target or one that closes earlier is borderline", () => {
    const closed = targetOf({ kind: "listing", latestCloseAt: closing("2026-12-01") });
    const extension = targetOf({ kind: "staff_draft", latestCloseAt: closing("2026-12-10") });

    expect(matchOfTarget(SUBJECT, closed, NOW)).toBe("borderline");
    expect(matchOfTarget(SUBJECT, extension, NOW)).toBe("borderline");
  });

  it("an organiser takedown of the same pair is clear, open or closed", () => {
    const closed = targetOf({ kind: "organiser_takedown", latestCloseAt: closing("2026-12-01") });
    const open = targetOf({ kind: "organiser_takedown", latestCloseAt: closing("2027-01-01") });
    const otherOrganiser = targetOf({ kind: "organiser_takedown", organizerKey: "penerbit lain" });

    expect(matchOfTarget(SUBJECT, closed, NOW)).toBe("clear");
    expect(matchOfTarget(SUBJECT, open, NOW)).toBe("clear");
    expect(matchOfTarget(SUBJECT, otherOrganiser, NOW)).toBe("borderline");
  });

  it("a deleted worker draft is only ever clear", () => {
    const noClose = targetOf({ kind: "deleted_worker_draft", latestCloseAt: null });
    const earlier = targetOf({
      kind: "deleted_worker_draft",
      latestCloseAt: closing("2026-12-10"),
    });
    const otherOrganiser = targetOf({
      kind: "deleted_worker_draft",
      organizerKey: "penerbit lain",
    });

    expect(matchOfTarget(SUBJECT, noClose, NOW)).toBe("clear");
    expect(matchOfTarget(SUBJECT, earlier, NOW)).toBeNull();
    expect(matchOfTarget(SUBJECT, otherOrganiser, NOW)).toBeNull();
  });

  it("the same Judul with an empty or other organiser, or one Judul inside the other with the same organiser, is borderline", () => {
    const emptyTargetOrganiser = targetOf({ organizerKey: "" });
    const otherOrganiser = targetOf({ organizerKey: "penerbit lain" });
    const longerJudul = targetOf({ judulKey: "olimpiade sains contoh tingkat nasional" });
    const shorterJudulOtherOrganiser = targetOf({
      judulKey: "olimpiade sains",
      organizerKey: "penerbit lain",
    });

    expect(matchOfTarget(SUBJECT, emptyTargetOrganiser, NOW)).toBe("borderline");
    expect(matchOfTarget({ ...SUBJECT, organizerKey: "" }, targetOf(), NOW)).toBe("borderline");
    expect(matchOfTarget(SUBJECT, otherOrganiser, NOW)).toBe("borderline");
    expect(matchOfTarget(SUBJECT, longerJudul, NOW)).toBe("borderline");
    expect(matchOfTarget(SUBJECT, shorterJudulOtherOrganiser, NOW)).toBeNull();
  });
});

describe("findDuplicateMatch", () => {
  it("a clear match wins over an earlier borderline one", () => {
    const borderline = targetOf({ id: "A", organizerKey: "penerbit lain" });
    const clear = targetOf({ id: "B", kind: "staff_draft" });

    expect(findDuplicateMatch(SUBJECT, [borderline, clear], NOW)).toEqual({
      kind: "clear",
      targetId: "B",
    });
    expect(findDuplicateMatch(SUBJECT, [borderline], NOW)).toEqual({
      kind: "borderline",
      targetId: "A",
    });
    expect(findDuplicateMatch(SUBJECT, [], NOW)).toBeNull();
  });
});
