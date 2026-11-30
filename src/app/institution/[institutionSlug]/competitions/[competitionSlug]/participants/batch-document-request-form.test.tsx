// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { BatchDocumentRequestForm } from "./batch-document-request-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const PAUSED_NOTICE =
  "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat diminta sampai acara dimulai. Peserta tetap dapat mengunggah dokumen yang sudah diminta sebelumnya.";

const renderForm = (askingPausedUntilStart: boolean) =>
  render(
    <UIPrimitivesProvider>
      <BatchDocumentRequestForm
        institutionSlug="komunitas-pena"
        competitionId="comp-1"
        targets={[{ registrationId: "reg-1", label: "Rina", isTeam: false }]}
        allEligibleIds={["reg-1"]}
        maxBatchSize={100}
        askingPausedUntilStart={askingPausedUntilStart}
      />
    </UIPrimitivesProvider>,
  );

describe("the batch document section between the registration close and the event start", () => {
  it("in the window the batch section shows the line and no form", () => {
    renderForm(true);

    expect(screen.getByRole("heading", { name: "Minta dokumen" })).toBeTruthy();
    expect(screen.getByText(PAUSED_NOTICE)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Buka" })).toBeNull();
  });

  it("outside the window the section opens a form and shows no line", () => {
    renderForm(false);

    expect(screen.getByRole("button", { name: "Buka" })).toBeTruthy();
    expect(screen.queryByText(PAUSED_NOTICE)).toBeNull();
  });
});
