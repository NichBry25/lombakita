// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageProvider } from "@/components/language/language-context";
import { FromInstagramBadge, WorkerReviewCard } from "@/components/reposts/instagram-worker-review";
import { checkRowsOf } from "@/components/reposts/repost-reading-check-rows";
import { ReadingCheckRowView } from "@/components/reposts/repost-reading-panel";
import type { ReadingCheck } from "@/server/reposts/repost-reading-checks";
import type { PossibleDuplicate, WorkerDraftReview } from "@/server/reposts/repost-staff-service";

const CHECK: ReadingCheck = {
  field: "registration_close",
  cabangIndex: null,
  cabangLabel: null,
  reason: "sources_differ",
  candidates: [
    { source: "poster", value: "2027-10-22" },
    { source: "caption", value: "2027-12-20" },
  ],
  suggestion: null,
};

const NOTE = "Poster dari unggahan @himpunanuji, pastikan ini poster utama";

const listingAt = (kind: "staff_draft" | "published"): PossibleDuplicate => ({
  kind,
  title: "Lomba Poster Uji",
  href: "https://lombakita.local/admin/reposts/abc",
});

const DUPLICATE_LINK =
  '<a href="https://lombakita.local/admin/reposts/abc" target="_blank" rel="noopener noreferrer" aria-label="Lomba Poster Uji, opens in a new tab">Lomba Poster Uji</a>';

const inEnglish = (element: ReactElement): string =>
  renderToStaticMarkup(<LanguageProvider language="en">{element}</LanguageProvider>);

const inIndonesian = (element: ReactElement): string =>
  renderToStaticMarkup(<LanguageProvider language="id">{element}</LanguageProvider>);

const cardOf = (review: WorkerDraftReview): string =>
  inEnglish(<WorkerReviewCard review={review} language="en" sourcePostLink={null} />);

const SOURCE_POST_LINK = "https://www.instagram.com/p/SUMBER1/";

describe("the review box of an Instagram draft in English", () => {
  it("names the mark", () => {
    expect(inEnglish(<FromInstagramBadge language="en" />)).toBe(
      '<span class="status-badge">From Instagram</span>',
    );
  });

  it("frames a similar draft, the checks and the notes as written", () => {
    const html = cardOf({
      possibleDuplicate: listingAt("staff_draft"),
      checks: [CHECK],
      notes: [NOTE],
    });

    expect(html).toContain("Notes from the Instagram reader</h2>");
    expect(html).toContain('<p class="repost-reading-note">Possible duplicate</p>');
    expect(html).toContain('<span class="status-badge" data-status="closing">Needs a check</span>');
    expect(html).toContain(`The title is similar to the repost draft ${DUPLICATE_LINK}.`);
    expect(html).toContain(inEnglish(<ReadingCheckRowView row={checkRowsOf([CHECK], "en")[0]!} />));
    expect(html).toContain("22 October 2027");
    expect(html).toContain(NOTE);
    expect(html).not.toContain("left no notes");
  });

  it("names a similar live competition", () => {
    const html = cardOf({ possibleDuplicate: listingAt("published"), checks: [], notes: [] });

    expect(html).toContain(`The title is similar to the live competition ${DUPLICATE_LINK}.`);
  });

  it("says that the similar listing is deleted", () => {
    const html = cardOf({ possibleDuplicate: { kind: "gone" }, checks: [], notes: [] });

    expect(html).toContain("The similar listing has been deleted.");
    expect(html).not.toContain("<a ");
  });

  it("says that the reading left no notes", () => {
    const html = cardOf({ possibleDuplicate: null, checks: [], notes: [] });

    expect(html).toContain("The Instagram reader left no notes for this draft.");
    expect(html).not.toContain("Possible duplicate");
  });

  it("shows the button to the source post in both languages, and none without a link", () => {
    const review: WorkerDraftReview = { possibleDuplicate: null, checks: [], notes: [] };
    const english = inEnglish(
      <WorkerReviewCard review={review} language="en" sourcePostLink={SOURCE_POST_LINK} />,
    );
    const indonesian = inIndonesian(
      <WorkerReviewCard review={review} language="id" sourcePostLink={SOURCE_POST_LINK} />,
    );
    const englishWithoutLink = cardOf(review);
    const indonesianWithoutLink = inIndonesian(
      <WorkerReviewCard review={review} language="id" sourcePostLink={null} />,
    );

    expect(english).toContain('aria-label="Open source post, opens in a new tab"');
    expect(english).toContain("<span>Open source post</span></a>");
    expect(indonesian).toContain('aria-label="Buka postingan sumber, buka di tab baru"');
    expect(indonesian).toContain("<span>Buka postingan sumber</span></a>");
    expect(englishWithoutLink).not.toContain("Open source post");
    expect(indonesianWithoutLink).not.toContain("Buka postingan sumber");
  });
});
