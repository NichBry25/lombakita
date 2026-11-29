// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Render a real <a> so renderToStaticMarkup can assert href attributes without a router context.
vi.mock("next/link", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require("react");
  return {
    default: ({ children, href, ...rest }: { children: unknown; href: string }) =>
      React.createElement("a", { href, ...rest }, children),
    useLinkStatus: () => ({ pending: false }),
  };
});

import { COMPETITION_GUIDELINES_INTRO } from "@/components/competitions/competition-guidelines-list";
import { CompetitionGuidelinesPanel } from "@/components/institution/competition-guidelines-panel";
import { COMPETITION_GUIDELINES } from "@/lib/competitions/competition-guidelines";

const html = renderToStaticMarkup(<CompetitionGuidelinesPanel />);

describe("CompetitionGuidelinesPanel", () => {
  it("names its section by the Pedoman kompetisi heading", () => {
    expect(html).toContain('<section aria-labelledby="competition-guidelines-heading"');
    expect(html).toContain('class="ui-panel stack-sm"');
    expect(html).toContain('<h3 id="competition-guidelines-heading">Pedoman kompetisi</h3>');
  });

  it("shows the intro and every guideline in module order", () => {
    expect(html).toContain(`<p>${COMPETITION_GUIDELINES_INTRO}</p>`);
    const items = [...html.matchAll(/<li>(.*?)<\/li>/g)].map(([, text]) => text);
    expect(items).toEqual(COMPETITION_GUIDELINES.map((guideline) => guideline.text));
  });

  it("links the guidelines section of the guide", () => {
    expect(html).toContain('<a href="/panduan#pedoman">Baca panduan lengkap</a>');
  });
});
