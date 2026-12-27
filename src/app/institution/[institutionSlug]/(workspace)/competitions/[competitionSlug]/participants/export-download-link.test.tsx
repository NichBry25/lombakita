// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";
import { ExportDownloadLink } from "./export-download-link";

const pressExport = () => {
  render(
    <UIPrimitivesProvider>
      <ExportDownloadLink
        href="/export/registrants"
        label="Pendaftar"
        fallbackFileName="pendaftar.csv"
      />
    </UIPrimitivesProvider>,
  );
  fireEvent.click(screen.getByRole("link", { name: "Pendaftar" }));
};

const refuseWith = (code: string) =>
  vi.fn(async () => new Response(JSON.stringify({ error: { code } }), { status: 403 }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("an export link on a page that was left open", () => {
  it("shows the notice for a host who now holds an entry", async () => {
    vi.stubGlobal("fetch", refuseWith(HOST_IS_ENTRANT_CODE));

    pressExport();

    expect(await screen.findByText(HOST_IS_ENTRANT_MESSAGE)).toBeTruthy();
  });

  it("keeps its own sentence for every other refusal", async () => {
    vi.stubGlobal("fetch", refuseWith("institution_suspended"));

    pressExport();

    expect(await screen.findByText("Gagal mengunduh ekspor. Coba lagi.")).toBeTruthy();
  });
});
