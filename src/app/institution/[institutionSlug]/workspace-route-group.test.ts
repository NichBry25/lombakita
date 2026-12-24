import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const INSTITUTION_APP_FOLDER = path.join(process.cwd(), "src/app/institution/[institutionSlug]");
const WORKSPACE_GROUP = "(workspace)";
const HUB_PAGE = "page.tsx";

function pageFilesBelow(folder: string): string[] {
  const entries = readdirSync(folder, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const entryPath = path.join(folder, entry.name);
    if (entry.isDirectory()) return pageFilesBelow(entryPath);
    return entry.name === HUB_PAGE ? [entryPath] : [];
  });
}

describe("the pages of an institution's app folder", () => {
  it("keeps every page except the hub inside the (workspace) route group, so each gets the bar", () => {
    const pages = pageFilesBelow(INSTITUTION_APP_FOLDER);
    const relativePages = pages.map((page) => path.relative(INSTITUTION_APP_FOLDER, page));
    const outsideTheGroup = relativePages.filter(
      (page) => page !== HUB_PAGE && !page.startsWith(`${WORKSPACE_GROUP}${path.sep}`),
    );

    expect(outsideTheGroup).toEqual([]);
  });

  it("still finds the pages of the group, so the scan above is not reading an empty folder", () => {
    const pages = pageFilesBelow(INSTITUTION_APP_FOLDER);
    const relativePages = pages.map((page) => path.relative(INSTITUTION_APP_FOLDER, page));

    expect(relativePages).toContain(HUB_PAGE);
    expect(relativePages).toContain(path.join(WORKSPACE_GROUP, "team", HUB_PAGE));
  });
});
