// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import {
  PARTICIPANT_REMOVAL_MESSAGES,
  type ParticipantRemovalErrorCode,
} from "@/server/participants/participant-removal-core";
import {
  ParticipantRemovalPanel,
  type ParticipantRemovalPanelState,
} from "./participant-removal-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const INDIVIDUAL: ParticipantRemovalPanelState = {
  kind: "removable",
  participantName: "Rina Wulandari",
  teamName: null,
  isTeamMember: false,
  isCaptain: false,
  otherMembers: [],
};

const REMOVED: ParticipantRemovalPanelState = {
  kind: "removed",
  reason: "Karya bukan buatan sendiri",
  removedAt: "2027-01-04T03:00:00.000Z",
  canUndo: true,
};

const BUTTONS = {
  id: { remove: "Hapus", undo: "Batalkan penghapusan", reason: /^Alasan/ },
  en: { remove: "Remove", undo: "Undo the removal", reason: /^Reason/ },
} as const;

type Refusal = { code?: string; message?: string };

const refuseWith = (refusal: Refusal) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error: refusal }), { status: 409 })),
  );
};

const renderPanel = (language: AppLanguage, state: ParticipantRemovalPanelState) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <ParticipantRemovalPanel
          expectedUserId="user_1"
          institutionSlug="komunitas-pena"
          competitionId="comp_a"
          registrationId="reg_1"
          state={state}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const sendRemoval = (language: AppLanguage) => {
  const buttons = BUTTONS[language];
  renderPanel(language, INDIVIDUAL);
  fireEvent.click(screen.getByRole("button", { name: buttons.remove }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText(buttons.reason), {
    target: { value: "Tidak hadir" },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: buttons.remove }));
};

const sendUndo = (language: AppLanguage) => {
  const buttons = BUTTONS[language];
  renderPanel(language, REMOVED);
  fireEvent.click(screen.getByRole("button", { name: buttons.undo }));
  const dialog = screen.getByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: buttons.undo }));
};

// As [code, Indonesian, English].
const REFUSALS: ReadonlyArray<readonly [ParticipantRemovalErrorCode, string, string]> = [
  [
    "participant_removal_invalid_payload",
    "Permintaan penghapusan peserta tidak valid.",
    "The request to remove a participant is not valid.",
  ],
  [
    "participant_removal_reason_invalid",
    "Tulis alasan penghapusan, paling banyak 1000 karakter.",
    "Write the reason for the removal, up to 1,000 characters.",
  ],
  ["participant_removal_not_found", "Peserta tidak ditemukan.", "The participant was not found."],
  [
    "participant_removal_closed",
    "Peserta tidak dapat dihapus setelah acara dimulai.",
    "Participants cannot be removed after the event has started.",
  ],
  [
    "participant_removal_unavailable",
    "Penghapusan peserta tidak tersedia untuk lomba ini saat ini.",
    "Removing participants is not available for this competition right now.",
  ],
  [
    "participant_removal_host_participant",
    "Anda terdaftar sebagai peserta di lomba ini, jadi tidak dapat menghapus peserta.",
    "You are registered for this competition as a participant, so you cannot remove participants.",
  ],
  [
    "participant_removal_conflict",
    "Data peserta baru saja berubah. Muat ulang halaman lalu coba lagi.",
    "The participant's data has just changed. Reload the page, then try again.",
  ],
  [
    "participant_removal_undo_unavailable",
    "Penghapusan ini tidak dapat dibatalkan lagi.",
    "This removal can no longer be undone.",
  ],
  [
    "payment_transfer_awaiting_review",
    "Periksa bukti transfer peserta ini terlebih dahulu sebelum menghapusnya.",
    "Check this participant's proof of transfer before you remove them.",
  ],
  [
    "team_removal_needs_whole_team",
    "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.",
    "The team would have fewer members than the minimum. Confirm to remove the whole team.",
  ],
  [
    "team_removal_captain_payment_open",
    "Selesaikan pembayaran tim terlebih dahulu, atau hapus seluruh tim.",
    "The team's payment must be verified before you can remove this participant. Or remove the whole team, which removes every member.",
  ],
  [
    "team_removal_new_captain_required",
    "Pilih kapten baru dari anggota tim yang tersisa.",
    "Choose a new captain from the remaining team members.",
  ],
  [
    "team_removal_new_captain_invalid",
    "Kapten baru harus anggota aktif tim ini.",
    "The new captain must be an active member of this team.",
  ],
  [
    "team_removal_new_captain_with_whole_team",
    "Kapten baru tidak dipilih saat seluruh tim dihapus.",
    "No new captain is chosen when the whole team is removed.",
  ],
  [
    "host_is_entrant",
    "Anda terdaftar di lomba ini, jadi tidak dapat menilai peserta atau membuka karya dan dokumen mereka. Minta pemilik atau staf lain untuk melakukannya.",
    "You are registered for this competition, so you cannot review its participants or open their submissions and documents. Ask another owner or staff member to do it.",
  ],
];

const UNDO_CODES: ReadonlyArray<ParticipantRemovalErrorCode> = [
  "participant_removal_not_found",
  "participant_removal_undo_unavailable",
  "participant_removal_host_participant",
];

const bothLanguages = (rows: typeof REFUSALS) =>
  rows.flatMap(([code, indonesian, english]) => [
    ["id", code, indonesian] as const,
    ["en", code, english] as const,
  ]);

describe("every refusal in both languages", () => {
  it("covers every code of the removal", () => {
    const listedCodes = REFUSALS.map(([code]) => code);

    expect([...listedCodes].sort()).toEqual(Object.keys(PARTICIPANT_REMOVAL_MESSAGES).sort());
  });

  it.each(bothLanguages(REFUSALS))("says in %s why %s", async (language, code, sentence) => {
    refuseWith({ code, message: PARTICIPANT_REMOVAL_MESSAGES[code] });

    sendRemoval(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  const UNDO_REFUSALS = REFUSALS.filter(([code]) => UNDO_CODES.includes(code));

  it.each(bothLanguages(UNDO_REFUSALS))(
    "says in %s why the undo answered %s",
    async (language, code, sentence) => {
      refuseWith({ code, message: PARTICIPANT_REMOVAL_MESSAGES[code] });

      sendUndo(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each(bothLanguages(REFUSALS))(
    "says in %s why, from an answer with %s and no sentence",
    async (language, code, sentence) => {
      refuseWith({ code });

      sendRemoval(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each([
    ["id", "Anda tidak punya akses untuk tindakan ini."],
    ["en", "You do not have access to this action."],
  ] as const)("says in %s the shared sentence of a shared code", async (language, sentence) => {
    refuseWith({ code: "forbidden", message: "Kalimat dari server." });

    sendRemoval(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", "Peserta gagal dihapus. Muat ulang halaman lalu coba lagi."],
    ["en", "Could not remove the participant. Reload the page, then try again."],
  ] as const)("says in %s that the removal failed without a code", async (language, sentence) => {
    refuseWith({});

    sendRemoval(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });

  it.each([
    ["id", "Penghapusan gagal dibatalkan. Muat ulang halaman lalu coba lagi."],
    ["en", "Could not undo the removal. Reload the page, then try again."],
  ] as const)("says in %s that the undo failed without a code", async (language, sentence) => {
    refuseWith({});

    sendUndo(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});
