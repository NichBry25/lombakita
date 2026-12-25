// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { DetailLinimasa } from "./detail-linimasa";
import { fixedDateLinimasaNodes } from "./linimasa-nodes";

const NOW = "2027-09-01T03:00:00.000Z";
const CLOSE = "2027-09-22T16:59:00.000Z";

const renderTimeline = (language: AppLanguage) => {
  const nodes = fixedDateLinimasaNodes(
    {
      registrationStartAt: null,
      registrationEndAt: CLOSE,
      eventStartAt: null,
      eventEndAt: null,
      resultAnnouncementAt: null,
    },
    NOW,
    language,
  );
  return render(
    <LanguageProvider language={language}>
      <DetailLinimasa nodes={nodes} nowIso={NOW} />
    </LanguageProvider>,
  );
};

const textOf = (container: HTMLElement, selector: string): string | null | undefined =>
  container.querySelector(selector)?.textContent;

afterEach(cleanup);

describe("the timeline in English", () => {
  it("names its heading, the close, its time and a September date in English", () => {
    const { container } = renderTimeline("en");

    expect(screen.getByRole("heading").textContent).toBe("Timeline");
    expect(textOf(container, ".detail-linimasa-label")).toBe("Registration deadline");
    expect(textOf(container, ".detail-linimasa-meta")).toBe("at 23:59");
    expect(textOf(container, ".detail-linimasa-date")).toBe("22 Sep 2027");
    expect(textOf(container, ".detail-linimasa-date")).toBe(formatWib(CLOSE, "shortDate", "en"));
  });

  it("keeps the heading and the word before a time on an Indonesian page", () => {
    const { container } = renderTimeline("id");

    expect(screen.getByRole("heading").textContent).toBe("Linimasa");
    expect(textOf(container, ".detail-linimasa-meta")).toBe("pukul 23.59");
  });
});
