// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueueCard } from "./queue-card";

const renderCard = (subtitle?: string) =>
  render(
    <ul>
      <QueueCard
        title="Judul"
        subtitle={subtitle}
        main={<p>Isi kiri</p>}
        aside={<p>Isi kanan</p>}
      />
    </ul>,
  );

describe("QueueCard", () => {
  it("puts the title in a level 2 heading and the subtitle under it", () => {
    renderCard("Sub");
    const heading = screen.getByRole("heading", { level: 2, name: "Judul" });
    expect(heading.nextElementSibling?.textContent).toBe("Sub");
  });

  it("renders it as a list item inside a list", () => {
    renderCard("Sub");
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")[0]?.querySelector("h2")).not.toBeNull();
  });

  it("puts the main content before the aside content in document order", () => {
    renderCard("Sub");
    const main = screen.getByText("Isi kiri");
    const aside = screen.getByText("Isi kanan");
    const position = main.compareDocumentPosition(aside);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("omits the subtitle line when none is given", () => {
    renderCard();
    const heading = screen.getByRole("heading", { level: 2, name: "Judul" });
    expect(heading.nextElementSibling).toBeNull();
  });
});
