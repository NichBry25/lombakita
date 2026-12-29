// @vitest-environment node

// The verdicts and the choice between two answers, with no listing to compare a draft against. The
// rest of the module is tested through readAndRecordPromoPost.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import {
  chosenAnswerOf,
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
  const NOT_LOMBA = "Isian AI menilai postingan ini bukan lomba. Periksa dulu.";
  const COLLECTION = "Isian AI menilai postingan ini berisi beberapa lomba berbeda. Periksa dulu.";
  const cabang = [{ prizes: [WINNER_ROW], registration_link: "lomba.example/daftar" }];

  it.each<[string, string[], string[]]>([
    ["no_entry", ["not_lomba | | | no_entry"], [NOT_LOMBA]],
    ["not_judged", ["not_lomba | | | not_judged"], [NOT_LOMBA]],
    ["no_winners", ["not_lomba | | | no_winners"], [NOT_LOMBA]],
    ["no_prize", ["not_lomba | | | no_prize"], []],
    ["a reason that cannot be read", ["not_lomba | | | apa saja"], []],
    [
      "a not_lomba and a collection line",
      ["not_lomba | | | no_entry", "collection | | | Lomba Esai ; Lomba Pidato"],
      [NOT_LOMBA, COLLECTION],
    ],
  ])("notes for the staff what %s leaves", async (_case, reading_checks, notes) => {
    const answer = { competition_name: "Lomba Uji", cabang, reading_checks };

    const verdict = await verdictOf(answer);

    expect(verdict).toMatchObject({ kind: "draft", draft: { ignoredVerdictNotes: notes } });
  });
});

describe("chosenAnswerOf", () => {
  const answerWith = (waves: unknown[]) => ({
    competition_name: "Lomba Uji",
    cabang: [{ fee_state: "stated", fee_waves: waves }],
    reading_checks: [],
  });

  const chosenBetween = async (secondImages: PostReading["sentImages"]) => {
    const firstRead = readOf(answerWith([]));
    const verdict = await verdictOfReading(firstRead, JUDGING);
    if (verdict.kind !== "draft") throw new Error("No first draft");
    const first = { read: firstRead, draft: verdict.draft };
    const second = readOf(answerWith([{ amount_idr: 50_000 }]), secondImages);
    const chosen = await chosenAnswerOf(first, async () => second, JUDGING);
    return { chosen, first, second };
  };

  it("takes the second answer of a reading that saw the same images", async () => {
    const { chosen, second } = await chosenBetween([IMAGE]);

    expect(chosen.read).toBe(second);
  });

  it("keeps the first answer when the second reading saw other images", async () => {
    const { chosen, first } = await chosenBetween([{ ...IMAGE }]);

    expect(chosen).toBe(first);
    expect(logger.info).toHaveBeenCalledWith("instagram.worker.second_answer_not_chosen", {
      postId: POST.id,
      cause: "other_images",
    });
  });
});
