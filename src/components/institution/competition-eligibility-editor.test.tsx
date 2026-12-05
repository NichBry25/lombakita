// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import {
  CompetitionEditorPartsContext,
  type CompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { CompetitionEligibilityEditor } from "./competition-eligibility-editor";

const COMPETITION_ID = "comp_1";
const URL_OF_PART = `/api/v1/competitions/${COMPETITION_ID}/eligibility`;

type Loaded = { eligibilityNote: string | null; audience: string[] | null };

const reportedPart: { current: CompetitionEditorPart | null } = { current: null };

const stubEligibility = (loaded: Loaded, putAnswer?: Response) => {
  const putBodies: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "PUT") {
        putBodies.push(JSON.parse(String(init.body)));
        return putAnswer ?? new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response(JSON.stringify(loaded), { status: 200 });
    }),
  );
  return putBodies;
};

const mount = () =>
  render(
    <UIPrimitivesProvider>
      <CompetitionEditorPartsContext.Provider
        value={(key, part) => {
          if (key === "eligibility") reportedPart.current = part;
        }}
      >
        <CompetitionEligibilityEditor competitionId={COMPETITION_ID} expectedUserId="user_1" />
      </CompetitionEditorPartsContext.Provider>
    </UIPrimitivesProvider>,
  );

const saveReportedPart = async (): Promise<CompetitionPartSaveResult> => {
  const part = reportedPart.current;
  if (!part) throw new Error("the part reported nothing");
  return part.save();
};

const NOTE_LABEL = /^Catatan kelayakan/;

beforeEach(() => {
  reportedPart.current = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const typeNote = (text: string) =>
  fireEvent.change(screen.getByLabelText(NOTE_LABEL), { target: { value: text } });

describe("the audience of the eligibility part", () => {
  it("gives the reload copy when the server refuses to empty a published competition", async () => {
    stubEligibility(
      { eligibilityNote: null, audience: ["mahasiswa"] },
      new Response(
        JSON.stringify({ error: { code: "competition_changed_during_edit", message: "x" } }),
        { status: 409 },
      ),
    );
    mount();
    await screen.findByLabelText(NOTE_LABEL);

    typeNote("Catatan baru.");
    const result = await saveReportedPart();

    expect(result).toEqual({
      ok: false,
      errorMessage:
        "Kompetisi ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.",
    });
  });

  it("says a published competition keeps at least one choice when the server refuses to empty it", async () => {
    stubEligibility(
      { eligibilityNote: null, audience: ["mahasiswa"] },
      new Response(
        JSON.stringify({
          error: { code: "competition_audience_cannot_be_emptied", message: "x" },
        }),
        { status: 409 },
      ),
    );
    mount();
    await screen.findByLabelText(NOTE_LABEL);

    typeNote("Catatan baru.");
    const result = await saveReportedPart();

    expect(result).toEqual({
      ok: false,
      errorMessage:
        "Untuk tidak bisa dikosongkan setelah kompetisi terbit. Biarkan minimal satu pilihan.",
    });
  });

  it("says a host whose trust staff removed keeps the audience of a live competition", async () => {
    stubEligibility(
      { eligibilityNote: null, audience: ["umum"] },
      new Response(
        JSON.stringify({
          error: { code: "competition_public_edit_blocked_trust_removed", message: "x" },
        }),
        { status: 403 },
      ),
    );
    mount();
    await screen.findByLabelText(NOTE_LABEL);

    typeNote("Catatan baru.");
    const result = await saveReportedPart();

    expect(result).toEqual({
      ok: false,
      errorMessage:
        "Status tepercaya akun Anda dicabut staf, jadi isi kompetisi yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.",
    });
  });
});

describe("the eligibility request", () => {
  it("is the route the part has always used", async () => {
    stubEligibility({ eligibilityNote: null, audience: null });
    mount();
    await screen.findByLabelText(NOTE_LABEL);

    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(URL_OF_PART);
  });
});
