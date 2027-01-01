// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  promoGuidebookNotesOf,
  promoWebsiteNotesOf,
  withPromoLinkNotes,
  withVisibleLinks,
} from "@/server/instagram-worker/instagram-promo-link-notes";
import type { RepostCabangInput } from "@/server/reposts/repost-category-fields";
import type { RepostInput } from "@/server/reposts/repost-fields";

const NAMED_NOTE = "Tautan memuat nama akun promosi. Periksa dulu.";
const REMOVED_NOTE = "Tautan akun promosi tidak dipakai. Periksa postingannya.";

// Only the links and texts of a cabang are read here.
const cabangWith = (values: Partial<RepostCabangInput>): RepostCabangInput =>
  values as RepostCabangInput;

const inputWith = (values: Partial<RepostCabangInput>): RepostInput => ({
  categories: [cabangWith(values)],
});

// The notes of one cabang that the removal of promo links did not change.
const notesOf = (values: Partial<RepostCabangInput>): string[] => {
  const noted = { cabang: cabangWith(values), notes: [] };
  const [made] = withPromoLinkNotes([noted], inputWith(values), inputWith(values));
  return made!.notes;
};

const guidebook = (url: string | null) => ({ name: "Panduan", url, fileId: null });

describe("withPromoLinkNotes", () => {
  it.each([
    { registrationUrl: "https://halamanlink.id/infolomba" },
    { guidebookUrl: "https://halamanlink.id/u/infolomba" },
    { registrationInstructions: "Info: linktr.ee/infolomba" },
    { description: "Info: https://daftar.infolomba.com/a" },
  ])("notes a promo account's link: %o", (values) => {
    expect(notesOf(values)).toEqual([NAMED_NOTE]);
  });

  it("gives one note for a cabang with two such links", () => {
    const link = "https://halamanlink.id/infolomba";

    expect(notesOf({ registrationUrl: link, description: `Info: ${link}` })).toEqual([NAMED_NOTE]);
  });

  it("notes no mention of an account without a link", () => {
    const values = {
      registrationUrl: "https://forms.gle/abc",
      registrationInstructions: "Follow @infolomba dan @info.lomba.beasiswa",
      description: "Follow IG lomba_mahasiswa",
    };

    expect(notesOf(values)).toEqual([]);
  });

  it.each([
    "Isi formulir.https://linktr.ee/infolomba",
    "1.https://forms.gle/abc 2.https://linktr.ee/infolomba",
    "Info lomba lain: https://linktr.ee/infolomba\u200B",
    "Info lomba lain: https://linktr.ee/infolomba\u2060",
    "Info: linktr.ee/info\u200Blomba",
    "Isi https://linktr.ee/infolomba\uFEFFsekarang",
  ])("notes a link in a text that a candidate can read or press: %j", (text) => {
    expect(notesOf({ registrationInstructions: text })).toEqual([NAMED_NOTE]);
    expect(notesOf({ description: text })).toEqual([NAMED_NOTE]);
  });

  it("adds no note that the cabang holds already", () => {
    const before = inputWith({ registrationUrl: "https://linktr.ee/infolomba" });
    const noted = { cabang: cabangWith({ registrationUrl: null }), notes: [REMOVED_NOTE] };

    const [made] = withPromoLinkNotes([noted], before, inputWith({ registrationUrl: null }));

    expect(made!.notes).toEqual([REMOVED_NOTE]);
  });

  it.each(["linktr.ee/a?u=b#c ", "a.https://b.id/c ", "https://a.id/b\u200B "])(
    "reads a text of 8,800 characters in under 100 ms: %j",
    (words) => {
      const description = words.repeat(Math.ceil(8_800 / words.length));
      const startedAt = performance.now();

      notesOf({ description });

      expect(performance.now() - startedAt).toBeLessThan(100);
    },
  );

  it.each(["registrationUrl", "guidebookUrl"] as const)(
    "keeps the notes a cabang holds and tells that %s was emptied",
    (field) => {
      const before = inputWith({ [field]: "https://linktr.ee/infolomba" });
      const noted = { cabang: cabangWith({ [field]: null }), notes: ["Catatan lain"] };

      const [made] = withPromoLinkNotes([noted], before, inputWith({ [field]: null }));

      expect(made!.notes).toEqual(["Catatan lain", REMOVED_NOTE]);
    },
  );
});

describe("withVisibleLinks", () => {
  it("takes the unseen characters out of the website and the links", () => {
    const link = "https://forms.gle/abc";
    const input: RepostInput = {
      organizerWebsiteUrl: `${link}\u200B`,
      categories: [cabangWith({ registrationUrl: `${link}\u2060`, guidebookUrl: null })],
      guidebooks: [guidebook(`${link}\u200B`), guidebook(null)],
    };

    const visible = withVisibleLinks(input);

    expect(visible.organizerWebsiteUrl).toBe(link);
    expect(visible.categories).toEqual([{ registrationUrl: link, guidebookUrl: null }]);
    expect(visible.guidebooks).toEqual([guidebook(link), guidebook(null)]);
    expect(input.organizerWebsiteUrl).toBe(`${link}\u200B`);
  });

  it("keeps one of two guidebooks that only unseen characters told apart", () => {
    const link = "https://forms.gle/abc";
    const input = { guidebooks: [guidebook(link), guidebook(`${link}\u200B`)] };

    expect(withVisibleLinks(input).guidebooks).toEqual([guidebook(link)]);
  });
});

describe("promoWebsiteNotesOf", () => {
  it("reads a star of the host of a website as a dot", () => {
    const starred = promoWebsiteNotesOf({ organizer_website: "infolomba*com" });

    expect(starred).toEqual([REMOVED_NOTE]);
  });
});

describe("promoGuidebookNotesOf", () => {
  const withList = (...urls: string[]): RepostInput => ({ guidebooks: urls.map(guidebook) });

  it("notes a listed link with a promo name, once for the list", () => {
    const link = "https://halamanlink.id/infolomba";
    const listed = [guidebook(link), guidebook(link)];

    expect(promoGuidebookNotesOf({}, {}, listed)).toEqual([NAMED_NOTE]);
  });

  it("notes nothing for other links and for a file", () => {
    const listed = [guidebook("https://lomba.example/panduan"), guidebook(null)];

    expect(promoGuidebookNotesOf({}, {}, listed)).toEqual([]);
  });

  it("tells that the removal of promo links took a guidebook out", () => {
    const before = withList("https://linktr.ee/infolomba");

    expect(promoGuidebookNotesOf(before, withList(), [])).toEqual([REMOVED_NOTE]);
  });
});
