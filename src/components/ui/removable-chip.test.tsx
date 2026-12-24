// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RemovableChip } from "./removable-chip";

afterEach(cleanup);

describe("RemovableChip", () => {
  it("is named by what its close button removes and takes it out on a press", () => {
    const onRemove = vi.fn();
    render(
      <RemovableChip removeLabel="Hapus topik Robotika" onRemove={onRemove}>
        Robotika
      </RemovableChip>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Hapus topik Robotika" }));

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("shows its words, then the drawn close icon, and no typed cross", () => {
    render(
      <RemovableChip removeLabel="Hapus topik Robotika" onRemove={() => {}}>
        Robotika
      </RemovableChip>,
    );

    const button = screen.getByRole("button", { name: "Hapus topik Robotika" });

    expect(button.textContent).toBe("");
    expect(button.querySelector("svg.ui-icon")).not.toBeNull();
    expect(button.previousElementSibling?.textContent).toBe("Robotika");
  });

  it("does not press while disabled", () => {
    const onRemove = vi.fn();
    render(
      <RemovableChip removeLabel="Lepas" onRemove={onRemove} disabled>
        Satu
      </RemovableChip>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Lepas" }));

    expect(onRemove).not.toHaveBeenCalled();
  });
});
