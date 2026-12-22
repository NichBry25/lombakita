// @vitest-environment jsdom

import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { QueueCard } from "./queue-card";

type RenderOptions = { meta?: string; headerAside?: ReactNode; main?: ReactNode };

const renderCard = ({ meta, headerAside, main }: RenderOptions = {}) =>
  render(
    <ul>
      <QueueCard
        title="Judul"
        meta={meta}
        headerAside={headerAside}
        main={main}
        status={<p>Status</p>}
        actions={<button type="button">Aksi</button>}
      />
    </ul>,
  );

const headerOf = (): HTMLElement => {
  const header = screen.getByRole("heading", { level: 2, name: "Judul" }).closest("header");
  if (header === null) throw new Error("No header");
  return header;
};

const footerOf = (): HTMLElement => {
  const footer = screen.getByText("Status").closest("footer");
  if (footer === null) throw new Error("No footer");
  return footer;
};

const isBefore = (first: Element, second: Element): boolean =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe("QueueCard", () => {
  it("puts the title in a level 2 heading inside the header and the meta under it", () => {
    renderCard({ meta: "Meta" });
    const heading = within(headerOf()).getByRole("heading", { level: 2, name: "Judul" });
    expect(heading.nextElementSibling?.textContent).toBe("Meta");
  });

  it("puts the header aside in the header after the title", () => {
    renderCard({ meta: "Meta", headerAside: <p>Sisi kanan</p> });
    const aside = within(headerOf()).getByText("Sisi kanan");
    const heading = screen.getByRole("heading", { level: 2, name: "Judul" });
    expect(isBefore(heading, aside)).toBe(true);
  });

  it("draws the main content between the header and the footer", () => {
    renderCard({ main: <p>Isi</p> });
    const main = screen.getByText("Isi");
    expect(isBefore(headerOf(), main)).toBe(true);
    expect(isBefore(main, footerOf())).toBe(true);
    expect(headerOf().contains(main)).toBe(false);
    expect(footerOf().contains(main)).toBe(false);
  });

  it("draws no main content when none is given", () => {
    const { container } = renderCard();
    expect(container.querySelector(".queue-card-main")).toBeNull();
  });

  it("puts the status group before the actions group in the footer in document order", () => {
    renderCard();
    const status = within(footerOf()).getByText("Status");
    const action = within(footerOf()).getByRole("button", { name: "Aksi" });
    expect(isBefore(status, action)).toBe(true);
  });

  it("omits the meta line when none is given", () => {
    renderCard();
    const heading = screen.getByRole("heading", { level: 2, name: "Judul" });
    expect(heading.nextElementSibling).toBeNull();
  });

  it("renders it as a list item inside a list", () => {
    renderCard({ meta: "Meta" });
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")[0]?.querySelector("h2")).not.toBeNull();
  });

  it("shows the status under the meta line on a phone when asked", () => {
    render(
      <ul>
        <QueueCard
          title="Judul"
          meta="Meta"
          headerAside={<p>Sisi kanan</p>}
          status={<p>Status</p>}
          statusUnderMetaOnPhone
          actions={<button type="button">Aksi</button>}
        />
      </ul>,
    );
    const [phoneCopy, footerCopy, ...others] = screen.getAllByText("Status");
    expect(others).toHaveLength(0);
    if (phoneCopy === undefined || footerCopy === undefined) throw new Error("Two copies expected");
    const underMeta = phoneCopy.closest(".queue-card-status");
    const inFooter = footerCopy.closest(".queue-card-status");
    expect(underMeta?.classList.contains("queue-card-status-under-meta")).toBe(true);
    expect(underMeta?.closest(".queue-card-title-block")).not.toBeNull();
    expect(inFooter?.classList.contains("queue-card-status-in-footer")).toBe(true);
    expect(inFooter?.closest("footer")).not.toBeNull();
    expect(isBefore(screen.getByText("Meta"), phoneCopy)).toBe(true);
    expect(isBefore(phoneCopy, screen.getByText("Sisi kanan"))).toBe(true);
  });

  it("draws the status once, in the footer, when not asked", () => {
    renderCard({ meta: "Meta" });
    expect(screen.getAllByText("Status")).toHaveLength(1);
  });
});
