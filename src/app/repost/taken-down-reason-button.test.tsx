// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { TakenDownReasonButton } from "./taken-down-reason-button";

const REASON = "Diturunkan oleh pengunggah.";

afterEach(() => cleanup());

describe("TakenDownReasonButton", () => {
  it("opens the stored reason and closes with Tutup", async () => {
    render(
      <UIPrimitivesProvider>
        <TakenDownReasonButton title="Lomba Diturunkan" reason={REASON} />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Lihat alasan/ }));
    const dialog = await screen.findByRole("dialog", { name: "Alasan repost diturunkan" });

    expect(within(dialog).getByText(REASON)).toBeTruthy();
    expect(within(dialog).getAllByRole("button", { name: "Tutup" })).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Tutup" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
