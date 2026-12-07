// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueueCard } from "./queue-card";

const renderCard = (meta?: string) =>
  render(
    <ul>
      <QueueCard
        title="Judul"
        meta={meta}
        main={<p>Isi kiri</p>}
        aside={<p>Isi kanan</p>}
        actions={<button type="button">Aksi</button>}
      />
    </ul>,
  );

describe("QueueCard", () => {
  it("puts the title in a level 2 heading and the meta under it", () => {
    renderCard("Meta");
    const heading = screen.getByRole("heading", { level: 2, name: "Judul" });
    expect(heading.nextElementSibling?.textContent).toBe("Meta");
  });

  it("renders it as a list item inside a list", () => {
    renderCard("Meta");
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")[0]?.querySelector("h2")).not.toBeNull();
  });

  it("puts the main content before the aside content in document order", () => {
    renderCard("Meta");
    const main = screen.getByText("Isi kiri");
    const aside = screen.getByText("Isi kanan");
    const position = main.compareDocumentPosition(aside);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("puts the actions after the main and aside content in document order", () => {
    renderCard("Meta");
    const main = screen.getByText("Isi kiri");
    const aside = screen.getByText("Isi kanan");
    const actions = screen.getByRole("button", { name: "Aksi" });
    expect(main.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(aside.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("omits the meta line when none is given", () => {
    renderCard();
    const heading = screen.getByRole("heading", { level: 2, name: "Judul" });
    expect(heading.nextElementSibling).toBeNull();
  });
});
