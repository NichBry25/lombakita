// @vitest-environment jsdom
//
// The branch card of the competition editor reads the language of the page.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { HostedCabangSection } from "./competition-cabang-section";
import { emptyHostedCabang, type HostedCabangValues } from "./competition-cabang-values";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/institution/inst/competitions/comp/edit",
  useSearchParams: () => new URLSearchParams(),
}));

const DRAFT_HINT =
  "One branch for each competition that participants enter. The branch list is locked after the competition goes live.";

const cabangOf = (patch: Partial<HostedCabangValues> = {}): HostedCabangValues => ({
  ...emptyHostedCabang(),
  ...patch,
});

const renderSection = ({
  cabang = [cabangOf()],
  locked = false,
  language = "en",
  onAdd = vi.fn(),
  onRemove = vi.fn(),
}: {
  cabang?: HostedCabangValues[];
  locked?: boolean;
  language?: AppLanguage;
  onAdd?: () => void;
  onRemove?: (position: number) => void;
}) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <HostedCabangSection
          cabang={cabang}
          errors={{}}
          locked={locked}
          onCabangChange={vi.fn()}
          onAdd={onAdd}
          onRemove={onRemove}
          prizesOf={() => null}
          prizeLockReasonOf={() => null}
          minimumOf={() => ({ isLowerable: false, message: null })}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

describe("the branch card in English", () => {
  it("names one branch's rows and fields", () => {
    renderSection({ cabang: [cabangOf({ mode: "team", feeState: "stated" })] });

    expect(screen.getByRole("heading", { name: "Competition details" })).toBeTruthy();
    for (const text of [
      "Branch schedule",
      "Participants",
      "Group links",
      "Description",
      "Prizes",
      "Date",
      "Time",
      "Results announcement",
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getByLabelText("Closing time")).toBeTruthy();
    expect(screen.getByLabelText("Announcement time")).toBeTruthy();
    expect(screen.getByPlaceholderText("Describe what this branch is about…")).toBeTruthy();
    expect(screen.getByPlaceholderText("No minimum")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Free" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Paid" })).toBeTruthy();
    expect(screen.getByLabelText("Minimum team members")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /^Individual or team: Team/ })).toBeTruthy();
    expect(screen.getAllByText("(required)").length).toBeGreaterThan(0);
    expect(screen.queryByText("(wajib)")).toBeNull();
  });

  it("offers the modes in English under an English placeholder", () => {
    renderSection({});

    const mode = screen.getByRole("combobox", { name: /^Individual or team/ });
    expect(mode.textContent).toBe("Choose");
    fireEvent.click(mode);
    expect(screen.getByRole("option", { name: "Individual" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Team" })).toBeTruthy();
  });

  it("adds a branch and deletes one of two", () => {
    const onAdd = vi.fn();
    const onRemove = vi.fn();
    renderSection({ cabang: [cabangOf(), cabangOf({ title: "Biologi" })], onAdd, onRemove });

    expect(screen.getByRole("heading", { name: "Competition branches" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Branch 1" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Biologi" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add competition branch" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Delete branch 1" }));
    expect(onRemove).toHaveBeenCalledWith(0);
    expect(document.body.textContent).toContain(DRAFT_HINT);
  });

  it("says why a published branch list and fee are locked", () => {
    renderSection({
      cabang: [cabangOf({ feeState: "free" }), cabangOf({ feeState: "free" })],
      locked: true,
    });

    const text = document.body.textContent;
    expect(text).toContain("The branch list is locked after publishing");
    expect(text).toContain(
      "The registration fee cannot be changed after the competition is published.",
    );
    expect(text).toContain("The mode cannot be changed after the competition is published.");
    expect(text).toContain(
      "The minimum number of participants cannot be changed after registration for the branch closes.",
    );
    expect(screen.queryByRole("button", { name: "Add competition branch" })).toBeNull();
  });
});

describe("the branch card in Indonesian", () => {
  it("reads as the site writes it", () => {
    renderSection({ language: "id" });

    expect(screen.getByRole("heading", { name: "Detail lomba" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tambah cabang lomba" })).toBeTruthy();
    expect(screen.getByText("Jadwal cabang")).toBeTruthy();
  });
});

const HINTS = [
  {
    language: "id",
    time: "Kosongkan bila hanya tanggal yang disebutkan. Berlaku pukul 23.59 WIB.",
    minimum:
      "Kosongkan bila tidak ada minimum. Satu individu atau satu tim dihitung satu pendaftaran.",
    prizes: "Nominal tunai hanya ditampilkan, karena pembayaran belum aktif.",
    groupLinkOfOnly:
      "Hanya peserta lomba ini yang melihatnya. Untuk lomba berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.",
    groupLinkOfSeveral:
      "Hanya peserta cabang ini yang melihatnya. Untuk cabang berbayar, tautan tampil setelah bukti transfer diterima. Tautan yang sudah terkirim tidak bisa ditarik. Ganti tautan grup jika ada peserta yang dikeluarkan. Peserta mendapat pemberitahuan saat tautan ditambah, diganti atau dihapus, dan tidak saat keterangannya saja yang diubah.",
  },
  {
    language: "en",
    time: "Leave this empty if only a date is stated. The time is then 23:59 WIB.",
    minimum:
      "Leave this empty if there is no minimum. One individual or one team counts as one registration.",
    prizes: "Cash amounts are only displayed, because payment is not active yet.",
    groupLinkOfOnly:
      "Only participants of this competition see it. For a paid competition, the link shows after the proof of transfer is accepted. A link that has been sent cannot be taken back. Replace the group link if a participant is removed. Participants are notified when a link is added, replaced or deleted, and not when only its description is changed.",
    groupLinkOfSeveral:
      "Only participants of this branch see it. For a paid branch, the link shows after the proof of transfer is accepted. A link that has been sent cannot be taken back. Replace the group link if a participant is removed. Participants are notified when a link is added, replaced or deleted, and not when only its description is changed.",
  },
] as const;

describe("the hints of the branch card in both languages", () => {
  it.each(HINTS)(
    "explains the time, the minimum and the prizes in $language",
    ({ language, time, minimum, prizes }) => {
      renderSection({ language });

      expect(screen.getByText(time)).toBeTruthy();
      expect(screen.getByText(minimum)).toBeTruthy();
      expect(screen.getByText(prizes)).toBeTruthy();
    },
  );

  it.each(HINTS)(
    "says in $language who sees the group link of a competition",
    ({ language, groupLinkOfOnly }) => {
      renderSection({ language });

      expect(screen.getByText(groupLinkOfOnly)).toBeTruthy();
    },
  );

  it.each(HINTS)(
    "says in $language who sees the group link of a branch",
    ({ language, groupLinkOfSeveral }) => {
      renderSection({ language, cabang: [cabangOf(), cabangOf({ title: "Biologi" })] });

      expect(screen.getAllByText(groupLinkOfSeveral)).toHaveLength(2);
    },
  );
});
