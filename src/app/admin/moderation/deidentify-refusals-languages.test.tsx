// @vitest-environment jsdom
//
// The refusals of the deletion of account data that name what stands in the way, in both
// languages, inside the real language provider and pop-up provider. fetch is the only stub.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { ModerationConsole } from "./moderation-console";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/admin/moderation",
  useSearchParams: () => new URLSearchParams(),
}));

const user = {
  id: "user_target",
  email: "target@example.test",
  name: "Bela Rahma",
  username: "bela_rahma",
  appRole: "recruiter",
  status: "active",
  recruiterVerificationTier: "verified",
  candidateVerifiedAt: null,
  recruiterVerifiedAt: "2026-01-02T00:00:00.000Z",
  suspendedAt: null,
  suspensionReason: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let refusalBody: unknown = {};

vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
  if ((init?.method ?? "GET") === "POST") return json(refusalBody, 409);
  const url = String(input);
  if (url.startsWith("/api/platform-ops/users/lookup")) return json({ user });
  return json({ suggestions: [], notes: [] });
});

afterEach(cleanup);

const DELETE_BUTTON = { id: "Hapus data akun", en: "Delete account data" } as const;

const sentenceOfRefusal = async (
  language: AppLanguage,
  error: { code: string; message?: string; details?: unknown },
  expected: string,
): Promise<void> => {
  cleanup();
  refusalBody = { error };
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <ModerationConsole initialEmail="target@example.test" />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  await screen.findByText("target@example.test");
  fireEvent.click(screen.getByRole("button", { name: DELETE_BUTTON[language] }));
  const dialog = screen.getByRole("alertdialog");
  const username = dialog.querySelector("#deidentify-confirm-username") as HTMLElement;
  const reason = dialog.querySelector("#deidentify-reason") as HTMLElement;
  fireEvent.change(username, { target: { value: "bela_rahma" } });
  fireEvent.change(reason, { target: { value: "permintaan pemilik" } });
  fireEvent.click(within(dialog).getByRole("button", { name: DELETE_BUTTON[language] }));
  expect(await within(dialog).findByText(expected)).toBeTruthy();
};

type Row = [
  name: string,
  code: string,
  details: Record<string, unknown>,
  indonesian: string,
  english: string,
];

const DETAILED: Row[] = [
  [
    "the last owner of one institution",
    "deidentify_last_owner",
    { institutionSlugs: ["seed-academy"] },
    "Akun ini pemilik terakhir institusi: seed-academy. Pindahkan kepemilikan terlebih dahulu.",
    "This account is the last owner of this institution: seed-academy. Transfer the ownership first.",
  ],
  [
    "the last owner of two institutions",
    "deidentify_last_owner",
    { institutionSlugs: ["seed-academy", "lk-univ"] },
    "Akun ini pemilik terakhir institusi: seed-academy, lk-univ. Pindahkan kepemilikan terlebih dahulu.",
    "This account is the last owner of these institutions: seed-academy, lk-univ. Transfer the ownership first.",
  ],
  [
    "an open invitation",
    "deidentify_sole_institution_has_open_invitation",
    { institutionSlugs: ["hadiah-pasti"] },
    "Institusi yang hanya dikelola akun ini masih punya undangan terbuka: hadiah-pasti. Batalkan undangannya dulu.",
    "An institution that only this account runs still has open invitations: hadiah-pasti. Ask the owner of this account to cancel the invitations first.",
  ],
  [
    "open invitations of two institutions",
    "deidentify_sole_institution_has_open_invitation",
    { institutionSlugs: ["hadiah-pasti", "lomba-budi"] },
    "Institusi yang hanya dikelola akun ini masih punya undangan terbuka: hadiah-pasti, lomba-budi. Batalkan undangannya dulu.",
    "Institutions that only this account runs still have open invitations: hadiah-pasti, lomba-budi. Ask the owner of this account to cancel the invitations first.",
  ],
  [
    "a proof that waits",
    "deidentify_sole_institution_has_transfer_awaiting_review",
    { institutionSlugs: ["hadiah-pasti"] },
    "Institusi yang hanya dikelola akun ini masih punya bukti transfer yang menunggu pemeriksaan: hadiah-pasti. Periksa buktinya dulu.",
    "An institution that only this account runs still has proofs of transfer that are waiting for a check: hadiah-pasti. Ask the owner of this account to check the proofs first.",
  ],
  [
    "an open payment",
    "deidentify_sole_institution_has_open_payment",
    { institutionSlugs: ["hadiah-pasti"] },
    "Institusi yang hanya dikelola akun ini masih punya pembayaran peserta yang belum selesai: hadiah-pasti. Tunggu sampai batas waktunya lewat atau pembayarannya selesai.",
    "An institution that only this account runs still has participant payments that are not finished: hadiah-pasti. Wait until each payment is finished or its deadline passes.",
  ],
  [
    "an institution named after the username",
    "deidentify_institution_named_after_username",
    { institutionSlugs: ["budi", "lomba-budi"] },
    "Ganti nama dan alamat institusi budi, lomba-budi dulu.",
    "Change the name and address of these institutions first: budi, lomba-budi.",
  ],
  [
    "the captain of one team",
    "deidentify_team_captain",
    { teamCount: 1 },
    "Akun ini kapten dari 1 tim yang masih dibentuk. Tim itu harus didaftarkan atau dibubarkan dulu.",
    "This account is the captain of 1 team that is still forming. The team must be registered or disbanded first.",
  ],
  [
    "the captain of two teams",
    "deidentify_team_captain",
    { teamCount: 2 },
    "Akun ini kapten dari 2 tim yang masih dibentuk. Tim itu harus didaftarkan atau dibubarkan dulu.",
    "This account is the captain of 2 teams that are still forming. The teams must be registered or disbanded first.",
  ],
  [
    "a retry after the files are deleted",
    "deidentify_retry",
    { filesDeleted: true },
    "Berkas sudah dihapus tetapi data akun belum diubah. Jalankan lagi untuk menyelesaikan.",
    "The files have been deleted, but the account data has not been changed yet. Run this again to finish.",
  ],
];

const SERVER_SENTENCE = "Kalimat dari server.";

const UNDETAILED: [code: string, english: string][] = [
  [
    "deidentify_last_owner",
    "This account is the last owner of an institution. Transfer the ownership first.",
  ],
  [
    "deidentify_sole_institution_has_open_invitation",
    "An institution that only this account runs still has open invitations. Ask the owner of this account to cancel the invitations first.",
  ],
  [
    "deidentify_sole_institution_has_transfer_awaiting_review",
    "An institution that only this account runs still has proofs of transfer that are waiting for a check. Ask the owner of this account to check the proofs first.",
  ],
  [
    "deidentify_sole_institution_has_open_payment",
    "An institution that only this account runs still has participant payments that are not finished. Wait until each payment is finished or its deadline passes.",
  ],
  [
    "deidentify_institution_named_after_username",
    "Change the name and address of the institution that is named after this username first.",
  ],
  [
    "deidentify_team_captain",
    "This account is the captain of a team that is still forming. The team must be registered or disbanded first.",
  ],
  ["deidentify_retry", "Something else is changing this account or institution. Try again."],
];

describe("every refusal in both languages", () => {
  it.each(DETAILED)("words %s", async (_name, code, details, indonesian, english) => {
    const error = { code, message: SERVER_SENTENCE, details };

    await sentenceOfRefusal("id", error, indonesian);
    await sentenceOfRefusal("en", error, english);
  });

  it.each(UNDETAILED)("answers %s without its detail", async (code, english) => {
    const error = { code, message: SERVER_SENTENCE };

    await sentenceOfRefusal("id", error, SERVER_SENTENCE);
    await sentenceOfRefusal("en", error, english);
  });

  it("answers a code without a sentence with the fallback", async () => {
    const error = { code: "unlisted_code", message: SERVER_SENTENCE };

    await sentenceOfRefusal(
      "id",
      error,
      "Data akun gagal dihapus. Muat ulang halaman lalu periksa statusnya.",
    );
    await sentenceOfRefusal(
      "en",
      error,
      "Could not delete the account data. Reload the page, then check its status.",
    );
  });
});
