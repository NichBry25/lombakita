// @vitest-environment node

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FromInstagramBadge, WorkerReviewCard } from "@/components/reposts/instagram-worker-review";
import { checkRowsOf } from "@/components/reposts/repost-reading-check-rows";
import { ReadingCheckRowView } from "@/components/reposts/repost-reading-panel";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type { WorkerDraftReview } from "@/server/reposts/repost-staff-service";

const CHECK: ReadingCheck = {
  field: "registration_close",
  cabangIndex: null,
  cabangLabel: null,
  reason: "sources_differ",
  candidates: [
    { source: "poster", value: "2027-01-22" },
    { source: "caption", value: "2027-01-20" },
  ],
  suggestion: null,
};

const FIRST_NOTE =
  "Poster dari unggahan @himpunanuji tanggal 1 Desember 2026, pastikan ini poster utama";

const REVIEW: WorkerDraftReview = {
  possibleDuplicate: {
    kind: "staff_draft",
    title: "Lomba Poster Uji Tinjau",
    href: "https://lombakita.local/admin/reposts/abc",
  },
  checks: [CHECK],
  notes: [FIRST_NOTE, "Sumber awal: https://www.instagram.com/p/UJI1/"],
};

const DUPLICATE_LINK =
  '<a href="https://lombakita.local/admin/reposts/abc" target="_blank" rel="noopener noreferrer" aria-label="Lomba Poster Uji Tinjau, buka di tab baru">Lomba Poster Uji Tinjau</a>';

const cardOf = (review: WorkerDraftReview, sourcePostLink: string | null = null): string =>
  renderToStaticMarkup(
    <WorkerReviewCard review={review} language="id" sourcePostLink={sourcePostLink} />,
  );

const countOf = (text: string, part: string): number => text.split(part).length - 1;

describe("the mark and the notes Card of a draft the Instagram worker made", () => {
  it("the mark is a plain label pill that reads Dari Instagram", () => {
    expect(renderToStaticMarkup(<FromInstagramBadge language="id" />)).toBe(
      '<span class="status-badge">Dari Instagram</span>',
    );
  });

  it("lists the possible duplicate first, then the reading's checks as the reading panel's own rows, then the notes", () => {
    const html = cardOf(REVIEW);
    const checkRowMarkup = renderToStaticMarkup(
      <ReadingCheckRowView row={checkRowsOf([CHECK], "id")[0]!} />,
    );

    expect(html).toContain("<section");
    expect(html).toContain('aria-labelledby="worker-review-heading"');
    expect(html).toContain(
      '<h2 id="worker-review-heading" class="section-title">Catatan pembaca Instagram</h2>',
    );
    expect(html).toContain(checkRowMarkup);
    const duplicateAt = html.indexOf("Mungkin duplikat");
    const checkRowAt = html.indexOf(checkRowMarkup);
    const firstNoteAt = html.indexOf(FIRST_NOTE);
    expect(duplicateAt).toBeGreaterThan(-1);
    expect(duplicateAt).toBeLessThan(checkRowAt);
    expect(checkRowAt).toBeLessThan(firstNoteAt);
    expect(html).toContain(`Judulnya mirip dengan draf repost ${DUPLICATE_LINK}`);
    expect(html).toContain('href="https://www.instagram.com/p/UJI1/"');
    expect(countOf(html, "Perlu dicek")).toBe(2);
  });

  it("names a published listing with a link and a listing that is gone without one", () => {
    const published = cardOf({
      ...REVIEW,
      possibleDuplicate: {
        kind: "published",
        title: "Lomba Poster Uji Tinjau",
        href: "https://lombakita.local/admin/reposts/abc",
      },
    });
    const gone = cardOf({ possibleDuplicate: { kind: "gone" }, checks: [], notes: [] });

    expect(published).toContain(`Judulnya mirip dengan lomba yang tayang ${DUPLICATE_LINK}`);
    expect(gone).toContain("Listing yang mirip sudah dihapus.");
    expect(gone).not.toContain("<a ");
  });

  it("says the reading left nothing when there is nothing to check", () => {
    const empty = cardOf({ possibleDuplicate: null, checks: [], notes: [] });

    expect(empty).toContain("Pembaca Instagram tidak meninggalkan catatan untuk draf ini.");
    expect(empty).not.toContain("Perlu dicek");
    expect(cardOf(REVIEW)).not.toContain("Pembaca Instagram tidak meninggalkan catatan");
  });

  it("shows the button that opens the source post in a new tab, and none without a link", () => {
    const linked = cardOf(REVIEW, "https://www.instagram.com/p/SUMBER1/");

    expect(linked).toContain('href="https://www.instagram.com/p/SUMBER1/"');
    expect(linked).toContain('target="_blank"');
    expect(linked).toContain('rel="noopener noreferrer"');
    expect(linked).toContain('aria-label="Buka postingan sumber, buka di tab baru"');
    expect(linked).toContain('data-variant="outline"');
    expect(linked).toContain("Buka postingan sumber");
    expect(linked).toMatch(
      /<div class="cluster"><a [^>]*><span>Buka postingan sumber<\/span><\/a><\/div>/,
    );
    expect(cardOf(REVIEW)).not.toContain("Buka postingan sumber");
    expect(cardOf(REVIEW)).not.toContain('class="cluster"');
  });

  it("writes no em dash and no en dash", () => {
    const markups = [
      renderToStaticMarkup(<FromInstagramBadge language="id" />),
      cardOf(REVIEW),
      cardOf({ possibleDuplicate: { kind: "gone" }, checks: [], notes: [] }),
      cardOf({ possibleDuplicate: null, checks: [], notes: [] }),
    ];

    for (const markup of markups) {
      expect(markup).not.toContain("\u2014");
      expect(markup).not.toContain("\u2013");
    }
  });
});
