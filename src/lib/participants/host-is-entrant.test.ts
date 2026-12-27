// @vitest-environment node

import { describe, expect, it } from "vitest";
import { failureMessageFrom } from "./host-is-entrant";

const refusalWith = (code: string): Response =>
  new Response(JSON.stringify({ error: { code } }), { status: 403 });

const OWN_SENTENCE = "Gagal membuka berkas. Coba lagi.";

describe("failureMessageFrom", () => {
  it.each([
    [
      "id",
      "Anda terdaftar di lomba ini, jadi tidak dapat menilai peserta atau membuka karya dan dokumen mereka. Minta pemilik atau staf lain untuk melakukannya.",
    ],
    [
      "en",
      "You are registered for this competition, so you cannot review its participants or open their submissions and documents. Ask another owner or staff member to do it.",
    ],
  ] as const)("answers the notice in %s to a host who holds an entry", async (language, notice) => {
    const response = refusalWith("host_is_entrant");

    await expect(failureMessageFrom(response, OWN_SENTENCE, language)).resolves.toBe(notice);
  });

  it.each(["id", "en"] as const)(
    "keeps the button's own sentence in %s for every other refusal",
    async (language) => {
      const response = refusalWith("institution_suspended");

      await expect(failureMessageFrom(response, OWN_SENTENCE, language)).resolves.toBe(
        OWN_SENTENCE,
      );
    },
  );
});
