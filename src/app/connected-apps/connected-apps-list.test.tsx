// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { Modal } from "@/components/ui/primitives/modal";
import { ModalProvider } from "@/components/ui/primitives/modal-context";
import { ToastContainer } from "@/components/ui/primitives/toast";
import { ToastProvider } from "@/components/ui/primitives/toast-context";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { ConnectedApp } from "@/server/connected-apps/connected-app-list-service";
import { ConnectedAppsList } from "./connected-apps-list";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
  usePathname: () => "/connected-apps",
}));

const APP: ConnectedApp = {
  key: "claude",
  name: "Claude",
  host: "claude.ai",
  scopes: ["repost_details"],
  connectedAt: new Date("2026-11-20T05:00:00Z"),
  lastUsedAt: new Date("2026-12-01T05:00:00Z"),
};

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

const renderList = (apps: ConnectedApp[], language: AppLanguage = "id") =>
  render(
    <LanguageProvider language={language}>
      <ModalProvider>
        <ToastProvider>
          <ConnectedAppsList apps={apps} expectedUserId="user-1" />
          <Modal />
          <ToastContainer />
        </ToastProvider>
      </ModalProvider>
    </LanguageProvider>,
  );

const openDialog = () => {
  fireEvent.click(screen.getByRole("button", { name: "Putuskan" }));
  return screen.getByRole("alertdialog");
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a connected app in the list", () => {
  it.each([
    [
      "id" as const,
      "melihat lomba yang Anda kelola, termasuk draf, serta nama peserta dan tim, jumlah anggota tim, waktu dan status pendaftaran, dan status karya dan berkasnya",
    ],
    [
      "en" as const,
      "see the competitions you manage, drafts included, and the names of participants and teams, team sizes, the time and status of their registration, and the status of their submissions and files",
    ],
  ])("lists the organizer permission in the words of the consent, in %s", (language, words) => {
    renderList([{ ...APP, scopes: ["competitions_view"] }], language);

    expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toContain(words);
  });

  it.each([
    [
      "id" as const,
      ["Claude", "claude.ai", "Terhubung sejak 20 Nov 2026", "Terakhir dipakai 1 Des 2026"],
      "Claude dapat:",
      "membaca keterangan, cara mendaftar, link pendaftaran, kontak panitia, dan poster info lomba",
      "Hubungan berakhir sendiri setelah 30 hari tidak dipakai.",
    ],
    [
      "en" as const,
      ["Claude", "claude.ai", "Connected since 20 Nov 2026", "Last used 1 Dec 2026"],
      "Claude can:",
      "read the description, how to register, the registration link, the organizer's contacts and the posters of reposted competitions",
      "A connection ends by itself after 30 days without use.",
    ],
  ])("reads in %s", (language, lines, can, permission, note) => {
    const { container } = renderList([APP], language);

    const texts = [...container.querySelectorAll(".connected-app-name, .connected-app-fact")];
    expect(texts.map((entry) => entry.textContent)).toEqual([...lines, note]);
    expect(screen.getByRole("heading", { level: 3, name: can })).toBeTruthy();
    expect(screen.getByText(permission)).toBeTruthy();
  });

  it("shows three lines for a grant with all three permissions", () => {
    const scopes = ["repost_details", "competitions_view", "competitions_draft"] as const;

    renderList([{ ...APP, scopes: [...scopes] }]);

    expect(screen.getAllByRole("listitem").at(-1)!.textContent).toBe(
      "membuat draf lomba di institusi yang Anda kelola, serta mengisi dan mengubah lomba yang masih berupa draf",
    );
    expect(document.querySelectorAll(".consent-list li")).toHaveLength(3);
  });

  it.each([
    [
      "id" as const,
      "Jika Claude boleh melihat lomba yang Anda kelola, pemilik setiap institusi yang Anda kelola, sekarang atau nanti, melihat bahwa Claude terhubung ke akun Anda, tetapi tidak melihat apa yang dibaca Claude.",
    ],
    [
      "en" as const,
      "If Claude may see the competitions you manage, the owners of each institution you manage, now or later, see that Claude is connected to your account, but not what Claude reads.",
    ],
  ])("says in %s who sees a connection that may see competitions", (language, sentence) => {
    renderList([{ ...APP, scopes: ["competitions_view"] }], language);

    const note = screen.getByText(sentence);
    expect(note.className).toBe("connected-app-fact");
    expect(note.previousElementSibling?.className).toBe("consent-list");
  });

  it.each([
    [
      "id" as const,
      "melihat lomba yang Anda simpan, pendaftaran dan tim Anda, undangan dan tawaran menjadi kapten yang belum Anda jawab, nama dokumen yang diminta, serta status dan batas waktu karya, dokumen, dan pembayaran Anda",
      /pemilik setiap institusi/,
    ],
    [
      "en" as const,
      "see the competitions you saved, your registrations and teams, the invitations and offers to become captain you have not answered, the names of the documents asked for, and the status and last dates of your submissions, documents and payments",
      /owners of each institution/,
    ],
  ])(
    "shows the candidate permission in %s and says nothing about owners",
    (language, words, owners) => {
      renderList([{ ...APP, scopes: ["candidate_view"] }], language);

      expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toContain(words);
      expect(screen.queryByText(owners)).toBeNull();
    },
  );

  it.each([
    [
      "id" as const,
      "menyimpan lomba ke daftar lomba tersimpan Anda dan menghapusnya dari daftar itu",
    ],
    ["en" as const, "save competitions to your list of saved competitions and remove them from it"],
  ])("shows the save permission in %s as its own line", (language, words) => {
    renderList([{ ...APP, scopes: ["candidate_saves"] }], language);

    const lines = [...document.querySelectorAll(".consent-list li")];
    expect(lines.map((row) => row.textContent)).toEqual([words]);
  });

  it("says nothing about owners for a connection that reads reposts only", () => {
    renderList([APP]);

    expect(screen.queryByText(/pemilik setiap institusi/)).toBeNull();
  });

  it.each([
    ["id" as const, "Belum dipakai"],
    ["en" as const, "Not used yet"],
  ])("says in %s that an app was never used", (language, text) => {
    renderList([{ ...APP, lastUsedAt: null }], language);

    expect(screen.getByText(text)).toBeTruthy();
  });

  it.each([
    [
      "id" as const,
      "Belum ada aplikasi yang terhubung",
      "Aplikasi yang Anda izinkan memakai akun ini muncul di sini.",
    ],
    ["en" as const, "No connected apps", "Apps you allow to use this account appear here."],
  ])("shows the empty state in %s", (language, title, text) => {
    renderList([], language);

    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("disconnecting an app", () => {
  it("asks first, and the safe choice sends nothing", () => {
    renderList([APP]);

    const dialog = openDialog();

    expect(within(dialog).getByText("Putuskan Claude dari akun Anda?")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Claude langsung kehilangan akses. Anda dapat menghubungkannya lagi dari Claude.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ends the connection for the account on the page and says so", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    renderList([APP]);

    fireEvent.click(within(openDialog()).getByRole("button", { name: "Putuskan" }));

    expect(await screen.findByText("Claude sudah diputuskan.")).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/v1/me/connected-apps/claude");
    expect(init.method).toBe("DELETE");
    expect(new Headers(init.headers).get("x-expected-user-id")).toBe("user-1");
    expect(refresh).toHaveBeenCalled();
  });

  it.each([
    [
      "another account's session",
      () => Response.json({ error: { code: "session_user_mismatch" } }, { status: 409 }),
      "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    ],
  ])("keeps the dialog open and says why after %s", async (_case, answer, message) => {
    fetchMock.mockResolvedValue(answer());
    renderList([APP]);

    fireEvent.click(within(openDialog()).getByRole("button", { name: "Putuskan" }));

    expect(await within(screen.getByRole("alertdialog")).findByText(message)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["id" as const, "Putuskan", "Claude belum diputuskan. Coba lagi."],
    ["en" as const, "Disconnect", "Claude was not disconnected. Try again."],
  ])("says in %s that the app is still connected", async (language, button, message) => {
    const answers = [
      new Response(null, { status: 500 }),
      Response.json({ error: { code: "temporarily_unavailable" } }, { status: 503 }),
    ];
    for (const answer of answers) {
      fetchMock.mockResolvedValue(answer);
      const { unmount } = renderList([APP], language);
      fireEvent.click(screen.getByRole("button", { name: button }));
      const dialog = screen.getByRole("alertdialog");

      fireEvent.click(within(dialog).getByRole("button", { name: button }));

      expect(await within(dialog).findByText(message)).toBeTruthy();
      unmount();
    }
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["id" as const, "Putuskan", "Gagal mengirim permintaan karena gangguan koneksi."],
    ["en" as const, "Disconnect", "Could not send the request because of a connection problem."],
  ])("says in %s that a request never got an answer", async (language, button, message) => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderList([APP], language);
    fireEvent.click(screen.getByRole("button", { name: button }));
    const dialog = screen.getByRole("alertdialog");

    fireEvent.click(within(dialog).getByRole("button", { name: button }));

    expect(await within(dialog).findByText(message)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
