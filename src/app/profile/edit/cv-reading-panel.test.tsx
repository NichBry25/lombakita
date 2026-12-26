// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { CvProposal } from "@/server/user-profile/cv-reader-core";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { CvReadingPanel } from "./cv-reading-panel";

const USER_ID = "user-1";

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const renderPanel = () => {
  const onImported = vi.fn();
  const onFinished = vi.fn();
  render(
    <UIPrimitivesProvider>
      <CvReadingPanel
        expectedUserId={USER_ID}
        onImported={onImported}
        onFinished={onFinished}
        hasOpenInput={() => false}
        onImportStarted={vi.fn()}
        onImportFailed={vi.fn()}
      />
    </UIPrimitivesProvider>,
  );
  return { onImported, onFinished };
};

const PROPOSAL: CvProposal = {
  bio: "Pengembang backend dengan pengalaman lima tahun.",
  skills: [{ name: "Python" }, { name: "Go" }],
};

afterEach(() => {
  cleanup();
  refresh.mockClear();
  vi.unstubAllGlobals();
});

describe("CvReadingPanel", () => {
  it("shows the found sections checked and posts only the checked ones", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ proposal: PROPOSAL }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const { onImported, onFinished } = renderPanel();

    expect(screen.getByRole("status").textContent).toContain("Membaca CV...");
    await screen.findByRole("heading", { name: "CV" });
    expect(
      screen.getByText(
        "Bagian di bawah ini akan menggantikan isi profil Anda. Hapus centang pada bagian yang tidak ingin diganti.",
      ),
    ).toBeTruthy();
    const bioBox = screen.getByRole("checkbox", { name: "Ringkasan diri" }) as HTMLInputElement;
    const skillsBox = screen.getByRole("checkbox", { name: "Keahlian (2)" }) as HTMLInputElement;
    expect(bioBox.checked).toBe(true);
    expect(skillsBox.checked).toBe(true);
    expect(screen.getByText("Python, Go")).toBeTruthy();

    fireEvent.click(bioBox);
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(onFinished).toHaveBeenCalledOnce());
    const [readUrl, readInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(readUrl).toBe("/api/v1/users/me/profile/uploads/resume/reading");
    expect(readInit.method).toBe("POST");
    const [importUrl, importInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(importUrl).toBe("/api/v1/users/me/profile/resume-import");
    expect(importInit.method).toBe("POST");
    expect(JSON.parse(String(importInit.body))).toEqual({
      skills: [{ name: "Python" }, { name: "Go" }],
    });
    expect(new Headers(importInit.headers).get("X-Expected-User-Id")).toBe(USER_ID);
    expect(await screen.findByText("Profil diperbarui dari CV.")).toBeTruthy();
    expect(refresh).toHaveBeenCalledOnce();
    expect(onImported).toHaveBeenCalledWith(undefined);
  });

  const KEPT_FILES_SENTENCE = "Sertifikasi yang sudah memiliki berkas tetap disimpan.";

  const PROPOSAL_WITH_CERTIFICATIONS: CvProposal = {
    certifications: [
      {
        name: "AWS",
        issuer: "Amazon",
        issueDate: null,
        expiryDate: null,
        credentialId: null,
        credentialUrl: null,
      },
    ],
  };

  it("says certificates with a file are kept when the CV lists certifications", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(jsonResponse({ proposal: PROPOSAL_WITH_CERTIFICATIONS })),
    );
    renderPanel();

    await screen.findByRole("heading", { name: "CV" });

    expect(
      screen.getByText(
        `Bagian di bawah ini akan menggantikan isi profil Anda. Hapus centang pada bagian yang tidak ingin diganti. ${KEPT_FILES_SENTENCE}`,
      ),
    ).toBeTruthy();
  });

  it("says nothing about certificate files when the CV lists none", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonResponse({ proposal: PROPOSAL })));
    renderPanel();

    await screen.findByRole("heading", { name: "CV" });

    expect(screen.queryByText(new RegExp(KEPT_FILES_SENTENCE))).toBeNull();
  });

  it("names the limit when the import would pass it", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ proposal: PROPOSAL_WITH_CERTIFICATIONS }))
        .mockResolvedValueOnce(
          jsonResponse({ error: { code: "profile_collection_limit_reached", message: "x" } }, 409),
        ),
    );
    renderPanel();
    await screen.findByRole("heading", { name: "CV" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    expect(await screen.findByText("Satu bagian paling banyak berisi 50 entri.")).toBeTruthy();
  });

  it("hands the saved bio to the edit form", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ proposal: PROPOSAL }))
        .mockResolvedValueOnce(jsonResponse({ ok: true })),
    );
    const { onImported } = renderPanel();
    await screen.findByRole("heading", { name: "CV" });

    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));

    await waitFor(() => expect(onImported).toHaveBeenCalledWith(PROPOSAL.bio));
  });

  it("saves nothing and closes on Abaikan", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ proposal: PROPOSAL }));
    vi.stubGlobal("fetch", fetchMock);
    const { onFinished, onImported } = renderPanel();
    await screen.findByRole("heading", { name: "CV" });

    fireEvent.click(screen.getByRole("button", { name: "Abaikan" }));

    expect(onFinished).toHaveBeenCalledOnce();
    expect(onImported).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the panel and shows an error toast when the import is refused", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ proposal: PROPOSAL }))
        .mockResolvedValueOnce(
          jsonResponse({ error: { code: "profile_collection_invalid_value", message: "x" } }, 422),
        ),
    );
    const { onFinished } = renderPanel();
    await screen.findByRole("heading", { name: "CV" });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    });

    expect(await screen.findByText("Gagal menyimpan hasil baca CV. Coba lagi.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "CV" })).toBeTruthy();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it("shows the manual-fill message and no panel when nothing was found", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonResponse({ proposal: {} })));
    const { onFinished } = renderPanel();

    expect(
      await screen.findByText("CV ini tidak bisa dibaca otomatis. Isi profil secara manual."),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "CV" })).toBeNull();
    expect(onFinished).toHaveBeenCalledOnce();
  });
});
