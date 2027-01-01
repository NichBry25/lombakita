// @vitest-environment node

// The verdicts and what a second reading gives a draft, with no listing to compare a draft against.
// The rest of the module is tested through readAndRecordPromoPost.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import {
  draftWithSecondReading,
  verdictOfReading,
  type PostReading,
} from "@/server/instagram-worker/instagram-post-verdict";
import { checkedReadingOfAnswer } from "@/server/reposts/repost-reading-checks";
import { yearReferenceOfPost } from "@/server/reposts/repost-reading-proposal";

vi.mock("@/server/instagram-worker/instagram-duplicate-check", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/instagram-worker/instagram-duplicate-check")>();
  return { ...actual, loadDuplicateTargets: async () => [] };
});

const POST = {
  id: "17900000000000301",
  imageCount: 1,
  timestamp: new Date("2026-12-02T03:00:00Z"),
};
const IMAGE = { bytes: new Uint8Array([1]), contentType: "image/png" as const };

const UNTOUCHED_DATABASE = null as unknown as Database;

const WINNER_ROW = { title: "Juara 1", text: "Piala" };
const PARTICIPANT_ROW = { title: "Semua peserta", text: "E-sertifikat" };

const NOW = new Date("2026-12-03T03:00:00Z");
const JUDGING = { post: POST, db: UNTOUCHED_DATABASE, now: NOW };

const readOf = (answer: unknown, sentImages: PostReading["sentImages"] = [IMAGE]): PostReading => {
  const yearReference = yearReferenceOfPost(POST.timestamp, NOW);
  const reading = checkedReadingOfAnswer(answer, [], yearReference);
  return {
    answer,
    reading,
    sentSources: [],
    downloadedImages: sentImages,
    sentImages,
    yearReference,
  };
};

const verdictOf = (answer: unknown, sentImages?: PostReading["sentImages"]) =>
  verdictOfReading(readOf(answer, sentImages), JUDGING);

beforeEach(() => {
  vi.spyOn(logger, "info").mockImplementation(() => undefined);
});

describe("verdictOfReading on a not_lomba line", () => {
  const answerWith = (reason: string, ...cabang: Record<string, unknown>[]) => ({
    cabang,
    reading_checks: [`not_lomba | | | ${reason}`],
  });

  it.each<[string, Record<string, unknown>[]]>([
    ["no cabang", []],
    ["a cabang with a prize and no way", [{ prizes: [WINNER_ROW] }]],
    ["a way of not_stated", [{ prizes: [WINNER_ROW], registration_ways: "not_stated" }]],
    ["a cabang with a way and no prize", [{ registration_link: "lomba.example/daftar" }]],
    [
      "a reward of every participant only",
      [{ prizes: [PARTICIPANT_ROW], registration_link: "lomba.example/daftar" }],
    ],
    [
      "a prize and a way on two different cabang",
      [{ prizes: [WINNER_ROW] }, { registration_link: "lomba.example/daftar" }],
    ],
  ])("ends the post for %s", async (_case, cabang) => {
    await expect(verdictOf(answerWith("no_entry", ...cabang))).resolves.toEqual({
      kind: "not_lomba",
      reason: "no_entry",
    });
  });

  it("ends a post without a cabang for no_prize", async () => {
    await expect(verdictOf(answerWith("no_prize"))).resolves.toEqual({
      kind: "not_lomba",
      reason: "no_prize",
    });
  });
});

describe("verdictOfReading on a collection line", () => {
  const collectionOf = (names: string, links: string[]) => ({
    cabang: links.map((link) => ({ registration_link: link })),
    reading_checks: [`collection | | | ${names}`],
  });
  const TWO_SITES = ["https://cerpen.example.org/daftar", "https://pidato.example.net/daftar"];

  it("ends a collection of two names whose sign-up links are on two sites", async () => {
    const verdict = await verdictOf(collectionOf("Lomba Cerpen ; Lomba Pidato", TWO_SITES));

    expect(verdict).toEqual({ kind: "not_lomba", reason: "several_lomba" });
  });

  it.each<[string, string[]]>([
    ["forms.gle and docs.google.com", ["forms.gle/a", "https://docs.google.com/forms/b"]],
    ["bit.ly and forms.gle", ["bit.ly/cerpen", "https://forms.gle/pidato"]],
    ["wa.me and forms.gle", ["https://wa.me/6281200000000", "forms.gle/a"]],
    ["an email address and forms.gle", ["panitia@example.com", "forms.gle/a"]],
    ["one site of its own and bit.ly", ["https://uji.example.ac.id/daftar", "bit.ly/a"]],
    ["two subdomains of vercel.app", ["cerpen.vercel.app", "pidato.vercel.app"]],
    ["two subdomains of lovable.app", ["cerpen.lovable.app", "pidato.lovable.app"]],
    ["two subdomains of streamlit.app", ["cerpen.streamlit.app", "pidato.streamlit.app"]],
    ["two subdomains of herokuapp.com", ["cerpen.herokuapp.com", "pidato.herokuapp.com"]],
    ["two subdomains of eu.org", ["cerpen.eu.org", "pidato.eu.org"]],
  ])("takes %s as no proof of a collection", async (_case, links) => {
    const answer = {
      ...collectionOf("Lomba Cerpen ; Lomba Pidato", links),
      competition_name: "Lomba Uji",
    };

    const verdict = await verdictOf(answer);

    expect(verdict.kind).toBe("draft");
    expect(logger.info).toHaveBeenCalledWith("instagram.worker.collection_unproven", {
      postId: POST.id,
    });
  });

  it("takes two sites of their own as proof of a collection", async () => {
    const links = ["https://globalyouthaction.com/a", "gongbuindonesia.com/b"];

    const verdict = await verdictOf(collectionOf("Lomba Cerpen ; Lomba Pidato", links));

    expect(verdict).toEqual({ kind: "not_lomba", reason: "several_lomba" });
  });

  it("reads a star of a sign-up host as a dot when it looks for two sites", async () => {
    const links = ["https://globalyouthaction*com/a", "gongbuindonesia*com/b"];

    const verdict = await verdictOf(collectionOf("Lomba Cerpen ; Lomba Pidato", links));

    expect(verdict).toEqual({ kind: "not_lomba", reason: "several_lomba" });
  });

  it("takes two sites under or.id and my.id as proof of a collection", async () => {
    const links = ["https://uji.or.id/a", "https://uji.my.id/b"];

    const verdict = await verdictOf(collectionOf("Lomba Cerpen ; Lomba Pidato", links));

    expect(verdict).toEqual({ kind: "not_lomba", reason: "several_lomba" });
  });

  it("counts a proven collection beside a not_lomba line whose reason cannot be read", async () => {
    const collection = collectionOf("Lomba Cerpen ; Lomba Pidato", TWO_SITES);
    const reading_checks = ["not_lomba | | | apa saja", ...collection.reading_checks];

    const verdict = await verdictOf({ ...collection, reading_checks });

    expect(verdict).toEqual({ kind: "not_lomba", reason: "several_lomba" });
  });

  it("takes no verdict when a picture was not seen", async () => {
    const answer = collectionOf("Lomba Cerpen ; Lomba Pidato", TWO_SITES);

    await expect(verdictOf(answer, [])).resolves.toEqual({
      kind: "unsettled",
      cause: "images_not_seen",
    });
  });
});

describe("verdictOfReading on a line that does not end the post", () => {
  const COLLECTION = "Isian AI menilai postingan ini berisi beberapa lomba berbeda. Periksa dulu.";
  const cabang = [{ prizes: [WINNER_ROW], registration_link: "lomba.example/daftar" }];

  it.each<[string, string[], string[]]>([
    ["no_entry", ["not_lomba | | | no_entry"], []],
    ["not_judged", ["not_lomba | | | not_judged"], []],
    ["no_winners", ["not_lomba | | | no_winners"], []],
    ["no_prize", ["not_lomba | | | no_prize"], []],
    ["a reason that cannot be read", ["not_lomba | | | apa saja"], []],
    [
      "a not_lomba and a collection line",
      ["not_lomba | | | no_entry", "collection | | | Lomba Esai ; Lomba Pidato"],
      [COLLECTION],
    ],
    ["a collection line that names none", ["collection | | | none"], []],
    ["a collection line with one name", ["collection | | | Lomba Esai"], []],
  ])("notes for the staff what %s leaves", async (_case, reading_checks, notes) => {
    const answer = { competition_name: "Lomba Uji", cabang, reading_checks };

    const verdict = await verdictOf(answer);

    expect(verdict).toMatchObject({ kind: "draft", draft: { answerNotes: notes } });
  });
});

describe("draftWithSecondReading", () => {
  const OTHER_IMAGE = { ...IMAGE };
  const answerWith = (waves: unknown[], reading_checks: string[] = []) => ({
    competition_name: "Lomba Uji",
    cabang: [{ fee_state: "stated", fee_waves: waves }],
    reading_checks,
  });
  const PRICED = [{ amount_idr: 50_000 }];

  const firstOf = async (sentImages: PostReading["sentImages"]) => {
    const read = readOf(answerWith([]), sentImages);
    const verdict = await verdictOfReading(read, JUDGING);
    if (verdict.kind !== "draft") throw new Error("No first draft");
    return { read, draft: verdict.draft };
  };

  const supplemented = async (second: PostReading) => {
    const first = await firstOf([IMAGE, OTHER_IMAGE]);
    const draft = await draftWithSecondReading(first, async () => second, POST);
    return { draft, first };
  };

  const MARK = "watermark | | | image 2: @infolomba";

  it("takes the price and the mark of a reading that saw the same images", async () => {
    const second = readOf(answerWith(PRICED, [MARK]), [IMAGE, OTHER_IMAGE]);

    const { draft } = await supplemented(second);

    expect(draft.reading.proposal.categories?.[0]?.feeWaves).toMatchObject([{ amount: 50_000 }]);
    expect(draft.markedPositions).toEqual(new Set([1]));
    expect(logger.info).toHaveBeenCalledWith("instagram.worker.second_reading_prices", {
      postId: POST.id,
      filled: 1,
      notFilled: 0,
    });
  });

  it("takes the price and no mark when the second reading saw other images", async () => {
    const second = readOf(answerWith(PRICED, [MARK]), [IMAGE, { ...IMAGE }]);

    const { draft } = await supplemented(second);

    expect(draft.reading.proposal.categories?.[0]?.feeWaves).toMatchObject([{ amount: 50_000 }]);
    expect(draft.markedPositions).toEqual(new Set());
  });

  it.each<[string, string[], string[]]>([
    [
      "a proven mark",
      [MARK],
      ["Isian AI melihat tanda akun info lomba di salah satu gambar. Periksa gambarnya."],
    ],
    ["no mark", [], []],
  ])("tells staff of what a reading of other images saw: %s", async (_case, lines, notes) => {
    const second = readOf(answerWith(PRICED, lines), [IMAGE, { ...IMAGE }]);

    const { draft } = await supplemented(second);

    expect(draft.answerNotes).toEqual(notes);
  });

  it("leaves the draft as it was when taking from the second answer throws", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const unreadableAnswer = {
      get cabang(): never {
        throw new TypeError("unreadable");
      },
    };
    const second = { ...readOf(answerWith(PRICED)), answer: unreadableAnswer };

    const { draft, first } = await supplemented(second);

    expect(draft).toBe(first.draft);
    expect(warn).toHaveBeenCalledWith("instagram.worker.second_reading_failed", {
      postId: POST.id,
      error: "TypeError",
    });
  });
});
