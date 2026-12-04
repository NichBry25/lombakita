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

    const refusal = await toRefusal(response, "fallback");

    expect(refusal.message).toBe(
      "Tautan ini sudah dipakai info lomba yang sudah diklaim penyelenggaranya.",
    );
  });
});

describe("the wait a rate limit refusal names", () => {
  it("reads in minutes below an hour, rounded up", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("repost_reading_rate_limited", String(59 * 60)),
      "fallback",
    );

    expect(refusal.message).toBe(
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 59 menit.",
    );
  });

  it("reads in hours from 60 minutes up", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("repost_reading_rate_limited", String(60 * 60)),
      "fallback",
    );

    expect(refusal.message).toBe(
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 1 jam.",
    );
  });

  it("reads a day as 24 hours", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("rate_limited", String(24 * 60 * 60)),
      "fallback",
    );

    expect(refusal.message).toBe("Terlalu banyak permintaan. Coba lagi dalam 24 jam.");
  });

  it("rounds a part of an hour up to the next hour", async () => {
    const refusal = await toRefusal(
      rateLimitedResponse("repost_reading_rate_limited", String(60 * 60 + 1)),
      "fallback",
    );

    expect(refusal.message).toBe(
      "Pembacaan postingan sudah terlalu sering. Coba lagi dalam 2 jam.",
    );
  });
});
