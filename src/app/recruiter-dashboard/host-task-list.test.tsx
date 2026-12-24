// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { HostTask } from "./host-dashboard-view";
import { HostTaskList } from "./host-task-list";

const NOW = "2026-12-16T03:00:00.000Z";

const taskFixture = (overrides: Partial<HostTask>): HostTask => ({
  key: "transfer_proofs:lomba-1",
  kind: "transfer_proofs",
  text: "4 bukti transfer menunggu keputusan",
  subject: "Lomba Esai",
  href: "/institution/seed-academy/competitions/lomba-esai/payments",
  dueAt: null,
  ...overrides,
});

const manyTasks = (count: number): HostTask[] =>
  Array.from({ length: count }, (_unused, index) =>
    taskFixture({ key: `task-${index}`, subject: `Lomba ${index + 1}` }),
  );

describe("Perlu tindakan", () => {
  it("shows each task with its lomba and one link that names both", () => {
    render(<HostTaskList tasks={[taskFixture({})]} nowIso={NOW} />);

    const section = screen.getByRole("region", { name: "Perlu tindakan" });
    const row = within(section).getByRole("listitem");
    expect(within(row).getByText("4 bukti transfer menunggu keputusan")).toBeTruthy();
    expect(within(row).getByText("Lomba Esai")).toBeTruthy();
    const link = within(row).getByRole("link", {
      name: "Buka: 4 bukti transfer menunggu keputusan, Lomba Esai",
    });
    expect(link.getAttribute("href")).toBe(
      "/institution/seed-academy/competitions/lomba-esai/payments",
    );
  });

  it("says since when a task is overdue and by when a coming one is due", () => {
    const overdue = taskFixture({ key: "a", dueAt: "2026-12-10T03:00:00.000Z" });
    const coming = taskFixture({ key: "b", dueAt: "2026-12-28T03:00:00.000Z" });

    render(<HostTaskList tasks={[overdue, coming]} nowIso={NOW} />);

    const [first, second] = screen.getAllByRole("listitem");
    expect(first?.querySelector(".host-task-due")?.textContent).toMatch(/^sejak /);
    expect(second?.querySelector(".host-task-due")?.textContent).toMatch(/^sebelum /);
  });

  it("names a task of the account itself without a lomba", () => {
    const task = taskFixture({ text: "Konfirmasi email organisasi", subject: null, href: "#x" });

    render(<HostTaskList tasks={[task]} nowIso={NOW} />);

    expect(screen.getByRole("link", { name: "Buka: Konfirmasi email organisasi" })).toBeTruthy();
  });

  it("shows six tasks at first and the rest on request", () => {
    render(<HostTaskList tasks={manyTasks(8)} nowIso={NOW} />);

    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    const more = screen.getByRole("button", { name: "Tampilkan 2 lainnya" });
    expect(more.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(more);

    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(screen.getByRole("button", { name: "Tampilkan lebih sedikit" })).toBeTruthy();
  });

  it("opens the rest with its words first and the chevron after them", () => {
    render(<HostTaskList tasks={manyTasks(8)} nowIso={NOW} />);

    const more = screen.getByRole("button", { name: "Tampilkan 2 lainnya" });

    expect(more.firstElementChild?.textContent).toBe("Tampilkan 2 lainnya");
    expect(more.lastElementChild?.getAttribute("class")).toContain("ui-table-chevron");
  });

  it("offers no control to show more when six or fewer tasks wait", () => {
    render(<HostTaskList tasks={manyTasks(6)} nowIso={NOW} />);

    expect(screen.queryByRole("button")).toBeNull();
  });
});
