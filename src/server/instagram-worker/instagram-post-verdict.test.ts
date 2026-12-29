// @vitest-environment node

// The verdicts that end a post before the database is read. The rest of the module is tested through
// readAndRecordPromoPost.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import type { Database } from "@/server/db/client";
import {
  isPriceWithoutAmount,
  verdictOfReading,
  type PostReading,
} from "@/server/instagram-worker/instagram-post-verdict";

const POST = {
  id: "17900000000000301",
  imageCount: 1,
  timestamp: new Date("2026-12-02T03:00:00Z"),
};
const IMAGE = { bytes: new Uint8Array([1]), contentType: "image/png" as const };

const UNTOUCHED_DATABASE = null as unknown as Database;

const WINNER_ROW = { title: "Juara 1", text: "Piala" };
const PARTICIPANT_ROW = { title: "Semua peserta", text: "E-sertifikat" };

const verdictOf = (answer: unknown, sentImages: PostReading["sentImages"] = [IMAGE]) => {
  const read = { answer, sentImages } as PostReading;
  const judging = { post: POST, db: UNTOUCHED_DATABASE, now: new Date("2026-12-03T03:00:00Z") };
  return verdictOfReading(read, judging);
};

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

  it("counts two shared hosts as two sites", async () => {
    const links = ["bit.ly/cerpen", "https://forms.gle/pidato"];

    const verdict = await verdictOf(collectionOf("Lomba Cerpen ; Lomba Pidato", links));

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

describe("isPriceWithoutAmount", () => {
  it("is true only for a stated price with no amount in any wave", () => {
    const stated = (...waves: unknown[]) => ({ fee_state: "stated", fee_waves: waves });

    expect(isPriceWithoutAmount(stated())).toBe(true);
    expect(isPriceWithoutAmount(stated({ amount_idr: null }, { until: "x" }))).toBe(true);
    expect(isPriceWithoutAmount(stated({ amount_idr: 0 }))).toBe(false);
    expect(isPriceWithoutAmount(stated({ amount_idr: null }, { amount_idr: 5000 }))).toBe(false);
    expect(isPriceWithoutAmount({ fee_state: "not_stated", fee_waves: [] })).toBe(false);
    expect(isPriceWithoutAmount({ fee_state: "free", fee_waves: [] })).toBe(false);
  });
});
