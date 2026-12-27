import { describe, expect, it } from "vitest";
import { toRefusal } from "@/components/reposts/repost-form-refusal";

const rateLimitedResponse = (code: string, retryAfterSeconds: string): Response =>
  new Response(JSON.stringify({ error: { code, message: "server text" } }), {
    status: 429,
    headers: { "content-type": "application/json", "Retry-After": retryAfterSeconds },
  });

describe("the refusal of a link another repost holds", () => {
  it("reads the sentence the server chose for a removed link", async () => {
    const response = new Response(
      JSON.stringify({
        error: {
          code: "repost_link_removed",
          message: "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
        },
      }),
      { status: 409, headers: { "content-type": "application/json" } },
    );

    const refusal = await toRefusal(response, "fallback", undefined, undefined, "id");

    expect(refusal.message).toBe(
      "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
    );
  });
});

const refusalResponseOf = (code: string, message: string, fields: string[]): Response =>
  new Response(JSON.stringify({ error: { code, message, details: { fields } } }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });

const INCOMPLETE_CODE = "repost_publish_incomplete";
const INCOMPLETE_MESSAGE = "Lengkapi isian yang wajib diisi.";

describe("the banner of a publish the server refuses as incomplete", () => {
  it("names up to three missing fields in the order sent, numbering the cabang of a form with two", async () => {
    const fields = [
      "sourceAccount",
      "categories.0.audience",
      "categories.1.topics",
      "categories.1.feeState",
      "registrationUrl",
    ];

    const refusal = await toRefusal(
      refusalResponseOf(INCOMPLETE_CODE, INCOMPLETE_MESSAGE, fields),
      "fallback",
      2,
      undefined,
      "id",
    );

    expect(refusal.message).toBe(
      "Lengkapi isian yang wajib diisi: Akun sumber, Cabang 1 · Audiens, Cabang 2 · Topik, dan 2 isian lain.",
    );
    for (const key of fields) expect(refusal.fieldErrors[key]).toBe("Wajib diisi.");
  });

  it("joins two names with dan, three with a comma before dan, and numbers no cabang in a form with one", async () => {
    const bannerOf = async (fields: string[]) =>
      (
        await toRefusal(
          refusalResponseOf(INCOMPLETE_CODE, INCOMPLETE_MESSAGE, fields),
          "fallback",
          1,
          undefined,
          "id",
        )
      ).message;

    expect(await bannerOf(["sourceAccount", "categories.0.topics"])).toBe(
      "Lengkapi isian yang wajib diisi: Akun sumber dan Topik.",
    );
    expect(await bannerOf(["title", "sourceAccount", "registrationUrl"])).toBe(
      "Lengkapi isian yang wajib diisi: Judul, Akun sumber, dan Tautan pendaftaran.",
    );
    expect(await bannerOf(["categories"])).toBe("Lengkapi isian yang wajib diisi: Cabang lomba.");
  });

  it("keeps the lead of a published repost's sentence", async () => {
    const refusal = await toRefusal(
      refusalResponseOf(INCOMPLETE_CODE, "Repost yang tayang harus tetap lengkap.", [
        "sourceAccount",
      ]),
      "fallback",
      undefined,
      undefined,
      "id",
    );

    expect(refusal.message).toBe("Repost yang tayang harus tetap lengkap: Akun sumber.");
  });

  it("leaves out a key with no label, and shows the server's sentence when none has one", async () => {
    const withUnlabelledKey = await toRefusal(
      refusalResponseOf(INCOMPLETE_CODE, INCOMPLETE_MESSAGE, [
        "categories.0.feeWaves.0.amount",
        "sourceAccount",
      ]),
      "fallback",
      undefined,
      undefined,
      "id",
    );
    const withNoLabelledKey = await toRefusal(
      refusalResponseOf(INCOMPLETE_CODE, INCOMPLETE_MESSAGE, ["somethingElse"]),
      "fallback",
      undefined,
      undefined,
      "id",
    );

    expect(withUnlabelledKey.message).toBe("Lengkapi isian yang wajib diisi: Akun sumber.");
    expect(withNoLabelledKey.message).toBe("Lengkapi isian yang wajib diisi.");
  });

  it("changes no other refusal", async () => {
    const message = "Penganugerahan harus pada atau setelah pengumuman hasil.";

    const refusal = await toRefusal(
      refusalResponseOf("repost_invalid_value", message, ["awardingDate"]),
      "fallback",
      2,
      undefined,
      "id",
    );

    expect(refusal.message).toBe(message);
  });
});

describe("the wait a rate limit refusal names", () => {
  it("reads in minutes below an hour, rounded up", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("repost_reading_rate_limited", String(59 * 60)),
      "fallback",
      undefined,
      undefined,
      "id",
    );

    expect(refusal.message).toBe(
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 59 menit.",
    );
  });

  it("reads in hours from 60 minutes up", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("repost_reading_rate_limited", String(60 * 60)),
      "fallback",
      undefined,
      undefined,
      "id",
    );

    expect(refusal.message).toBe(
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 1 jam.",
    );
  });

  it("reads a day as 24 hours", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("rate_limited", String(24 * 60 * 60)),
      "fallback",
      undefined,
      undefined,
      "id",
    );

    expect(refusal.message).toBe("Terlalu banyak permintaan. Coba lagi dalam 24 jam.");
  });

  it("rounds a part of an hour up to the next hour", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("repost_reading_rate_limited", String(60 * 60 + 1)),
      "fallback",
      undefined,
      undefined,
      "id",
    );

    expect(refusal.message).toBe(
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 2 jam.",
    );
  });
});
