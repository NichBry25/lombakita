// @vitest-environment jsdom

import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { WinnerTeamMembers } from "./winner-team-members";

const MEMBER_NAMES = ["Sari Putri Wijaya", "Budi"];

// jsdom drops pointerType from an event's init dictionary, so it is set on the event itself. React
// builds onPointerEnter and onPointerLeave from pointerover and pointerout.
const movePointer = (target: Element, direction: "in" | "out", pointerType: string) => {
  const event =
    direction === "in" ? createEvent.pointerOver(target) : createEvent.pointerOut(target);
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(target, event);
};

const renderControl = () => {
  const view = render(<WinnerTeamMembers teamName="Tim Garuda" memberNames={MEMBER_NAMES} />);
  const button = screen.getByRole("button", { name: "Tim Garuda" });
  const list = view.container.querySelector("ul") as HTMLUListElement;
  return { view, button, list };
};

describe("WinnerTeamMembers", () => {
  afterEach(() => {
    cleanup();
  });

  it("starts closed with the team name on a native button and the members in a hidden list", () => {
    const { button, list } = renderControl();

    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBe(list.id);
    expect(list.hasAttribute("hidden")).toBe(true);
    expect(list.getAttribute("aria-label")).toBe("Anggota tim Tim Garuda");
    expect(Array.from(list.querySelectorAll("li")).map((item) => item.textContent)).toEqual(
      MEMBER_NAMES,
    );
  });

  it("a click opens it and a second click closes it", () => {
    const { button, list } = renderControl();

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(list.hasAttribute("hidden")).toBe(false);

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(list.hasAttribute("hidden")).toBe(true);
  });

  it("a mouse entering opens it and leaving closes it", () => {
    const { view, button, list } = renderControl();
    const root = view.container.firstElementChild as HTMLElement;

    movePointer(root, "in", "mouse");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(list.hasAttribute("hidden")).toBe(false);

    movePointer(root, "out", "mouse");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(list.hasAttribute("hidden")).toBe(true);
  });

  it("a touch pointer entering does not open it", () => {
    const { view, button, list } = renderControl();
    const root = view.container.firstElementChild as HTMLElement;

    movePointer(root, "in", "touch");

    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(list.hasAttribute("hidden")).toBe(true);
  });

  it("a click while the mouse hovers keeps it open, leaving keeps it open until a second click", () => {
    const { view, button } = renderControl();
    const root = view.container.firstElementChild as HTMLElement;

    movePointer(root, "in", "mouse");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");

    movePointer(root, "out", "mouse");
    expect(button.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("Escape closes it and returns focus to the button", () => {
    const { button, list } = renderControl();
    fireEvent.click(button);
    list.querySelector("li")?.focus();

    fireEvent.keyDown(list, { key: "Escape" });

    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(button);
  });

  it("a press outside closes a pinned list", () => {
    const { button } = renderControl();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");

    fireEvent.pointerDown(document.body);

    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("carries no data attribute but the icon's size and no id but the list's", () => {
    const { view, list } = renderControl();
    const elements = Array.from(view.container.querySelectorAll("*"));

    const dataAttributes = elements.flatMap((element) =>
      element.getAttributeNames().filter((name) => name.startsWith("data-")),
    );
    const idBearers = elements.filter((element) => element.hasAttribute("id"));

    expect(dataAttributes).toEqual(["data-size"]);
    expect(idBearers).toEqual([list]);
    expect(
      elements.find((element) => element.hasAttribute("data-size"))?.tagName.toLowerCase(),
    ).toBe("svg");
  });
});

describe("the winner team in English", () => {
  afterEach(() => {
    cleanup();
  });

  it("names the member list after the team in English", () => {
    const view = render(
      <LanguageProvider language="en">
        <WinnerTeamMembers teamName="Tim Garuda" memberNames={MEMBER_NAMES} />
      </LanguageProvider>,
    );

    const list = view.container.querySelector("ul");
    expect(list?.getAttribute("aria-label")).toBe("Members of team Tim Garuda");
  });
});
