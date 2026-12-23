// @vitest-environment node

import fs from "node:fs";
import path from "node:path";
import type { ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FormPageSkeleton } from "@/components/ui";
import AuditLogLoading from "@/app/institution/[institutionSlug]/audit-log/loading";
import FeesLoading from "@/app/institution/[institutionSlug]/fees/loading";
import SettingsLoading from "@/app/institution/[institutionSlug]/settings/loading";
import TeamLoading from "@/app/institution/[institutionSlug]/team/loading";
import VerificationLoading from "@/app/institution/[institutionSlug]/verification/loading";
import InboxLoading from "@/app/inbox/loading";
import ProfileEditLoading from "@/app/profile/edit/loading";

const TILE = 'data-variant="tile"';
const TITLE = 'data-variant="title"';

const markupOf = (Loading: ComponentType): string => renderToStaticMarkup(<Loading />);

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
