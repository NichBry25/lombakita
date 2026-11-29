// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { CompetitionTopicsEditor, saveCompetitionTopics } from "./competition-topics-editor";
import {
  CompetitionEditorPartsContext,
  type CompetitionPartSaveResult,
  type ReportCompetitionEditorPart,
} from "./competition-editor-parts";

const okJson = (body: unknown): Response =>
  ({ ok: true, json: async () => body }) as unknown as Response;

const chip = (label: RegExp | string) => screen.getByRole("checkbox", { name: label });

describe("CompetitionTopicsEditor", () => {
  it("in controlled mode reports each toggle through onChange and sends no request", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const onChange = vi.fn();

    render(
      <UIPrimitivesProvider>
        <CompetitionTopicsEditor value={["law"]} onChange={onChange} />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(chip("Esai"));
    expect(onChange).toHaveBeenLastCalledWith(["law", "essay"]);

    fireEvent.click(chip(/^Hukum/));
    expect(onChange).toHaveBeenLastCalledWith([]);

    expect(screen.queryByText("Memuat topik…")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows the heading, the hint and a pick number on each picked chip", () => {
    render(
      <UIPrimitivesProvider>
        <CompetitionTopicsEditor value={["law", "essay"]} onChange={vi.fn()} />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByRole("heading", { name: "Topik" })).toBeTruthy();
    expect(
      screen.getByText("Pilih 1 sampai 5 topik. Topik pertama tampil sebagai label utama."),
    ).toBeTruthy();
    expect(chip("Hukum (topik ke-1)")).toBeTruthy();
    expect(chip("Esai (topik ke-2)")).toBeTruthy();
  });

  it("disables the unpicked chips and says the limit once 5 are picked", () => {
    const onChange = vi.fn();
    render(
      <UIPrimitivesProvider>
        <CompetitionTopicsEditor
          value={["law", "essay", "debate", "film", "quiz"]}
          onChange={onChange}
        />
      </UIPrimitivesProvider>,
    );

    expect(screen.getByText("Maksimal 5 topik.")).toBeTruthy();
    expect((chip("Bisnis") as HTMLInputElement).disabled).toBe(true);
    expect((chip(/^Hukum/) as HTMLInputElement).disabled).toBe(false);
  });

  it("with a competitionId loads the stored topics and saves the order", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void input;
      if (init?.method === "PUT") return okJson({ topics: ["law", "essay"] });
      return okJson({ topics: ["law"] });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const reportPart = vi.fn<ReportCompetitionEditorPart>();
    const lastReportedPart = () => {
      const reports = reportPart.mock.calls.filter(([key]) => key === "topics");
      return reports[reports.length - 1]?.[1];
    };

    render(
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionTopicsEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>,
    );

    const law = await screen.findByRole("checkbox", { name: /^Hukum/ });
    expect((law as HTMLInputElement).checked).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/v1/competitions/comp_1/topics",
      expect.objectContaining({ cache: "no-store" }),
    );
    expect(lastReportedPart()?.isDirty).toBe(false);

    fireEvent.click(chip("Esai"));
    expect(lastReportedPart()?.isDirty).toBe(true);

    let result: CompetitionPartSaveResult | undefined;
    await act(async () => {
      result = await lastReportedPart()?.save();
    });

    expect(result).toEqual({ ok: true });
    const putCall = fetchSpy.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(putCall?.[0]).toBe("/api/v1/competitions/comp_1/topics");
    const headers = new Headers(putCall?.[1]?.headers);
    expect(headers.get("X-Expected-User-Id")).toBe("org_1");
    expect(JSON.parse(putCall?.[1]?.body as string)).toEqual({ topics: ["law", "essay"] });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(lastReportedPart()?.isDirty).toBe(false);
  });

  it("counts a change of order as a change", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => okJson({ topics: ["law", "essay"] })),
    );
    const reportPart = vi.fn<ReportCompetitionEditorPart>();
    const lastReportedPart = () => {
      const reports = reportPart.mock.calls.filter(([key]) => key === "topics");
      return reports[reports.length - 1]?.[1];
    };

    render(
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionTopicsEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>,
    );

    await screen.findByRole("checkbox", { name: "Hukum (topik ke-1)" });
    expect(lastReportedPart()?.isDirty).toBe(false);

    fireEvent.click(chip(/^Hukum/));
    fireEvent.click(chip("Hukum"));

    expect(chip("Esai (topik ke-1)")).toBeTruthy();
    expect(chip("Hukum (topik ke-2)")).toBeTruthy();
    expect(lastReportedPart()?.isDirty).toBe(true);
  });

  it("shows the load failure in place of the topics and reports no change", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 500 })),
    );
    const reportPart = vi.fn<ReportCompetitionEditorPart>();
    const lastReportedPart = () => {
      const reports = reportPart.mock.calls.filter(([key]) => key === "topics");
      return reports[reports.length - 1]?.[1];
    };

    render(
      <UIPrimitivesProvider>
        <CompetitionEditorPartsContext.Provider value={reportPart}>
          <CompetitionTopicsEditor competitionId="comp_1" expectedUserId="org_1" />
        </CompetitionEditorPartsContext.Provider>
      </UIPrimitivesProvider>,
    );

    expect(
      await screen.findByText("Topik gagal dimuat. Muat ulang halaman lalu coba lagi."),
    ).toBeTruthy();
    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(lastReportedPart()?.isDirty).toBe(false);
  });

  it("says a host whose trust staff removed keeps the topics of a live competition", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: "competition_public_edit_blocked_trust_removed", message: "x" },
            }),
            { status: 403 },
          ),
      ),
    );

    const result = await saveCompetitionTopics("org_1", "comp_1", ["law"]);

    expect(result).toEqual({
      ok: false,
      errorMessage:
        "Status tepercaya akun Anda dicabut staf, jadi isi kompetisi yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
    });
  });
});
