// @vitest-environment node

import fs from "node:fs";
import path from "node:path";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FormPageSkeleton } from "@/components/ui";
import AuditLogLoading from "@/app/institution/[institutionSlug]/(workspace)/audit-log/loading";
import FeesLoading from "@/app/institution/[institutionSlug]/(workspace)/fees/loading";
import SettingsLoading from "@/app/institution/[institutionSlug]/(workspace)/settings/loading";
import TeamLoading from "@/app/institution/[institutionSlug]/(workspace)/team/loading";
import VerificationLoading from "@/app/institution/[institutionSlug]/(workspace)/verification/loading";
import InboxLoading from "@/app/inbox/loading";
import ProfileEditLoading from "@/app/profile/edit/loading";

const TILE = 'data-variant="tile"';
const TITLE = 'data-variant="title"';

const BACK_ARROW = "skeleton-back-arrow";
const SUB_LINE = 'data-width="wide"';

const markupOf = (Loading: ComponentType): string => renderToStaticMarkup(<Loading />);

const tileHeaderOf = (markup: string): string => {
  const start = markup.indexOf('<header class="tile-header">');
  const end = markup.indexOf("</header>");
  return markup.slice(start, end);
};

const mainClassOf = (markup: string): string => markup.match(/<main class="([^"]*)"/)?.[1] ?? "";

describe("the loading shape of a page whose header has a tile", () => {
  it.each([
    ["the audit log", AuditLogLoading],
    ["the fees", FeesLoading],
    ["the settings", SettingsLoading],
    ["the team", TeamLoading],
    ["the verification", VerificationLoading],
    ["the profile editor", ProfileEditLoading],
  ])("shows the tile square before the title on %s", (_page, Loading) => {
    const markup = markupOf(Loading);

    expect(markup).toContain('<header class="tile-header">');
    expect(markup.indexOf(TILE)).toBeGreaterThan(-1);
    expect(markup.indexOf(TILE)).toBeLessThan(markup.indexOf(TITLE));
  });

  it("shows no tile on the inbox", () => {
    const markup = markupOf(InboxLoading);

    expect(markup).not.toContain(TILE);
    expect(markup).toContain('<header class="page-heading">');
  });

  it("keeps the plain heading of a skeleton that is not asked for a tile", () => {
    const markup = renderToStaticMarkup(<FormPageSkeleton />);

    expect(markup).not.toContain(TILE);
    expect(markup).toContain('<header class="page-heading">');
  });

  describe("the back arrow placeholder", () => {
    it.each([
      ["the audit log", AuditLogLoading],
      ["the fees", FeesLoading],
      ["the team", TeamLoading],
      ["the verification", VerificationLoading],
    ])("stands above the tile on %s", (_page, Loading) => {
      const header = tileHeaderOf(markupOf(Loading));

      expect(header).toContain(BACK_ARROW);
      expect(header.indexOf(BACK_ARROW)).toBeLessThan(header.indexOf(TILE));
    });

    it.each([
      ["the settings", SettingsLoading],
      ["the profile editor", ProfileEditLoading],
    ])("is not drawn on %s", (_page, Loading) => {
      expect(markupOf(Loading)).not.toContain(BACK_ARROW);
    });

    it("has the classes and size of the real back arrow", () => {
      expect(markupOf(TeamLoading)).toContain(
        'class="ui-icon-button skeleton-back-arrow" data-size="back"',
      );
    });
  });

  describe("the line under the title", () => {
    it.each([
      ["the audit log", AuditLogLoading],
      ["the verification", VerificationLoading],
      ["the profile editor", ProfileEditLoading],
    ])("is drawn on %s", (_page, Loading) => {
      expect(tileHeaderOf(markupOf(Loading))).toContain(SUB_LINE);
    });

    it.each([
      ["the fees", FeesLoading],
      ["the team", TeamLoading],
      ["the settings", SettingsLoading],
    ])("is not drawn on %s", (_page, Loading) => {
      expect(tileHeaderOf(markupOf(Loading))).not.toContain(SUB_LINE);
    });
  });

  describe("the width of the page", () => {
    it.each([
      ["the settings", SettingsLoading, "institution-form-page"],
      ["the verification", VerificationLoading, "institution-verification-page"],
      ["the profile editor", ProfileEditLoading, "profile-edit-page"],
    ])("is the one of the page itself on %s", (_page, Loading, pageClass) => {
      expect(mainClassOf(markupOf(Loading))).toContain(pageClass);
    });

    it.each([
      ["the audit log", AuditLogLoading],
      ["the fees", FeesLoading],
      ["the team", TeamLoading],
    ])("is the default page width on %s", (_page, Loading) => {
      expect(mainClassOf(markupOf(Loading))).toBe("page-shell app-page skeleton-page");
    });
  });

  it("keeps the action button on a table heading that has no tile", () => {
    expect(markupOf(InboxLoading)).toContain("page-heading-icon-action");
  });

  it("draws no action button in a tile header", () => {
    expect(markupOf(AuditLogLoading)).not.toContain("page-heading-icon-action");
  });

  it("gives the tile square the size of the tile it stands in for", () => {
    const stylesheet = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

    const skeletonTileRule = stylesheet.match(/\.skeleton\[data-variant="tile"\] \{([^}]*)\}/);
    const motifTileRule = stylesheet.match(/\n\.motif-tile \{([^}]*)\}/);

    expect(skeletonTileRule?.[1]).toMatch(/width:\s*var\(--edit-tile-size\);/);
    expect(skeletonTileRule?.[1]).toMatch(/height:\s*var\(--edit-tile-size\);/);
    expect(motifTileRule?.[1]).toMatch(/width:\s*var\(--edit-tile-size\);/);
    expect(motifTileRule?.[1]).toMatch(/height:\s*var\(--edit-tile-size\);/);
  });
});
