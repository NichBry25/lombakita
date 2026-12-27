// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { COMPETITION_FREEZE_REFUSAL_COPY } from "@/lib/competitions/competition-freeze-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { IndividualRegistrationSection } from "./individual-section";
import { sessionFetch } from "@/lib/session/session-fetch";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/session/session-fetch", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    sessionFetch: vi.fn(async () => ({
      ok: true,
      json: async () => ({ registration: { id: "reg-1", status: "cancelled" } }),
    })),
  };
});

const renderCancelledCard = (overrides: {
  registerAgainClosedByPaymentProof: boolean;
  ctaState: "open" | "closed" | "not_yet_open";
  registrationWithheld?: boolean;
}) =>
  render(
    <UIPrimitivesProvider>
      <IndividualRegistrationSection
        competitionId="comp-1"
        competitionTitle="Seed Hackathon Nusantara"
        ctaState={overrides.ctaState}
        initialRegistration={{ id: "reg-1", status: "cancelled" }}
        expectedUserId="user-1"
        modeLabel="Daftar"
        cancellationClosedByPaymentProof={false}
        cancellationClosedForTeamRow={false}
        registrationWithheld={overrides.registrationWithheld ?? false}
        registerAgainClosedByPaymentProof={overrides.registerAgainClosedByPaymentProof}
      />
    </UIPrimitivesProvider>,
  );

const renderRegisterCard = (categoryId?: string, shownFeeAmount?: number | null) =>
  render(
    <UIPrimitivesProvider>
      <IndividualRegistrationSection
        competitionId="comp-1"
        competitionTitle="Seed Hackathon Nusantara"
        categoryId={categoryId}
        shownFeeAmount={shownFeeAmount}
        ctaState="open"
        initialRegistration={null}
        expectedUserId="user-1"
        modeLabel="Daftar"
        cancellationClosedByPaymentProof={false}
        cancellationClosedForTeamRow={false}
        registrationWithheld={false}
        registerAgainClosedByPaymentProof={false}
      />
    </UIPrimitivesProvider>,
  );

describe("the cancelled registration card", () => {
  it("offers the register button while registration is open", () => {
    renderCancelledCard({ registerAgainClosedByPaymentProof: false, ctaState: "open" });

    expect(
      screen.getByText("Anda dapat mendaftar lagi selama pendaftaran masih dibuka."),
    ).toBeTruthy();
    expect((screen.getByRole("button", { name: "Daftar" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("says registering again waits for an open registration", () => {
    renderCancelledCard({ registerAgainClosedByPaymentProof: false, ctaState: "closed" });

    expect(
      screen.getByText("Pendaftaran ulang hanya bisa dilakukan selama pendaftaran dibuka."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Daftar" })).toBeNull();
  });

  it("says registering again is not available after a payment proof", () => {
    renderCancelledCard({ registerAgainClosedByPaymentProof: true, ctaState: "open" });

    expect(
      screen.getByText(
        "Pendaftaran ulang tidak tersedia karena bukti transfer sudah dikirim untuk pendaftaran ini.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Daftar" })).toBeNull();
  });

  it("says registering again waits while the organiser cannot take payment", () => {
    renderCancelledCard({
      registerAgainClosedByPaymentProof: false,
      ctaState: "open",
      registrationWithheld: true,
    });

    expect(
      screen.getByText(
        "Pendaftaran ulang belum dapat dibuka selama penyelenggara belum bisa menerima pembayaran.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Daftar" })).toBeNull();
  });

  it("offers registering again right after a free registration is cancelled", async () => {
    render(
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={{ id: "reg-1", status: "confirmed" }}
          expectedUserId="user-1"
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batalkan pendaftaran" }));
    fireEvent.change(screen.getByLabelText(/Alasan pembatalan/), {
      target: { value: "jadwal bentrok" },
    });
    const confirmButtons = screen.getAllByRole("button", { name: "Batalkan pendaftaran" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    await waitFor(() =>
      expect(
        screen.getByText("Anda dapat mendaftar lagi selama pendaftaran masih dibuka."),
      ).toBeTruthy(),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Daftar" })).toBeTruthy());
  });
});

describe("the register button's refusals", () => {
  it("says why an owner or staff member of the competition's institution cannot register", async () => {
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "registration_host_of_competition" } }),
    } as unknown as Response);
    render(
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={null}
          expectedUserId="user-1"
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(
      await screen.findByText(
        "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.",
      ),
    ).toBeTruthy();
  });

  it("says the organiser is suspended when the register button is refused", async () => {
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "institution_suspended" } }),
    } as unknown as Response);
    render(
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={null}
          expectedUserId="user-1"
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(
      await screen.findByText(
        "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
      ),
    ).toBeTruthy();
  });

  it("says the competition is under review when the register button is refused", async () => {
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "competition_frozen" } }),
    } as unknown as Response);
    renderRegisterCard();

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(
      await screen.findByText(COMPETITION_FREEZE_REFUSAL_COPY.competition_frozen),
    ).toBeTruthy();
  });

  it("says registration has not opened again when the register button is refused while waiting", async () => {
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "competition_registration_paused" } }),
    } as unknown as Response);
    renderRegisterCard();

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(
      await screen.findByText(COMPETITION_FREEZE_REFUSAL_COPY.competition_registration_paused),
    ).toBeTruthy();
  });
});

describe("the register button of a competition with cabang", () => {
  it("names its cabang when it registers", async () => {
    vi.mocked(sessionFetch).mockClear();
    let release: (response: Response) => void = () => {};
    const held = new Promise<Response>((resolve) => {
      release = resolve;
    });
    vi.mocked(sessionFetch).mockImplementationOnce(() => held);
    renderRegisterCard("cat_1");

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Daftar" }).getAttribute("aria-busy")).toBe("true"),
    );
    release({
      ok: true,
      json: async () => ({ registration: { id: "reg-1", status: "confirmed" } }),
    } as unknown as Response);
    await waitFor(() => expect(screen.getByText("Terdaftar")).toBeTruthy());
    expect(sessionFetch).toHaveBeenCalledTimes(1);
    expect(sessionFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/competitions/comp-1/registrations",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"categoryId":"cat_1"}',
      },
    );
  });

  it("tells that a cancelled cabang takes no registration", async () => {
    vi.mocked(sessionFetch).mockClear();
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "cabang_cancelled" } }),
    } as unknown as Response);
    renderRegisterCard("cat_1");

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(await screen.findByText("Cabang ini dibatalkan penyelenggara.")).toBeTruthy();
  });

  it("tells why a cabang was refused", async () => {
    vi.mocked(sessionFetch).mockClear();
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "registration_category_required" } }),
    } as unknown as Response);
    renderRegisterCard("cat_1");

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(await screen.findByText("Pilih cabang lomba yang ingin diikuti.")).toBeTruthy();
  });

  it("tells why a cabang that is not in the competition was refused", async () => {
    vi.mocked(sessionFetch).mockClear();
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "registration_category_not_found" } }),
    } as unknown as Response);
    renderRegisterCard("cat_1");

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(await screen.findByText("Cabang tidak ditemukan di lomba ini.")).toBeTruthy();
  });
});

describe("the cancel pop-up", () => {
  it("opens from a red text link and ends in a red main button", () => {
    render(
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={{ id: "reg-1", status: "confirmed" }}
          expectedUserId="user-1"
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );
    const opener = screen.getByRole("button", { name: "Batalkan pendaftaran" });

    expect(opener.getAttribute("data-variant")).toBe("link");
    expect(opener.classList.contains("danger-link")).toBe(true);

    fireEvent.click(opener);
    const confirmButtons = screen.getAllByRole("button", { name: "Batalkan pendaftaran" });
    const mainButton = confirmButtons[confirmButtons.length - 1]!;

    expect(mainButton.getAttribute("data-variant")).toBe("primary");
    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });

  it("names the competition, counts the reason, and an empty reason shows the field error and sends nothing", async () => {
    vi.mocked(sessionFetch).mockClear();
    render(
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={{ id: "reg-1", status: "confirmed" }}
          expectedUserId="user-1"
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batalkan pendaftaran" }));

    expect(screen.getByRole("heading", { name: "Batalkan pendaftaran Anda?" })).toBeTruthy();
    expect(
      screen.getByText("Pendaftaran Anda di Seed Hackathon Nusantara akan dibatalkan."),
    ).toBeTruthy();
    expect(screen.getByText("0 / 500")).toBeTruthy();

    const confirmButtons = screen.getAllByRole("button", { name: "Batalkan pendaftaran" });
    const mainButton = confirmButtons[confirmButtons.length - 1]! as HTMLButtonElement;
    expect(mainButton.disabled).toBe(false);
    fireEvent.click(mainButton);

    expect(
      await screen.findByText("Alasan belum diisi. Tulis alasan pembatalan Anda."),
    ).toBeTruthy();
    expect(sessionFetch).not.toHaveBeenCalled();
  });

  it("stays open and shows the failure inside when the server refuses, so the person can retry", async () => {
    vi.mocked(sessionFetch).mockClear();
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "cancellation_window_closed" } }),
    } as unknown as Response);
    render(
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={{ id: "reg-1", status: "confirmed" }}
          expectedUserId="user-1"
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batalkan pendaftaran" }));
    fireEvent.change(screen.getByLabelText(/Alasan pembatalan/), {
      target: { value: "jadwal bentrok" },
    });
    const confirmButtons = screen.getAllByRole("button", { name: "Batalkan pendaftaran" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(await screen.findByText("Batas waktu pembatalan telah terlewat.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("tells a stale page that the registration is a team row, and points to the team section", async () => {
    vi.mocked(sessionFetch).mockClear();
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "registration_team_row_use_team_flow" } }),
    } as unknown as Response);
    render(
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={{ id: "reg-1", status: "confirmed" }}
          expectedUserId="user-1"
          modeLabel="Daftar"
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
        />
      </UIPrimitivesProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Batalkan pendaftaran" }));
    fireEvent.change(screen.getByLabelText(/Alasan pembatalan/), {
      target: { value: "jadwal bentrok" },
    });
    const confirmButtons = screen.getAllByRole("button", { name: "Batalkan pendaftaran" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(
      await screen.findByText(
        "Pendaftaran ini terdaftar sebagai tim. Hanya ketua tim yang dapat membatalkan pendaftaran tim, lewat bagian Tim di halaman ini.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

const renderCardIn = (
  language: AppLanguage,
  overrides: Partial<ComponentProps<typeof IndividualRegistrationSection>> = {},
) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <IndividualRegistrationSection
          competitionId="comp-1"
          competitionTitle="Seed Hackathon Nusantara"
          ctaState="open"
          initialRegistration={null}
          expectedUserId="user-1"
          modeLabel={language === "en" ? "Register" : "Daftar"}
          cancellationClosedByPaymentProof={false}
          cancellationClosedForTeamRow={false}
          registrationWithheld={false}
          registerAgainClosedByPaymentProof={false}
          {...overrides}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const CARD_NAMES = {
  id: {
    register: "Daftar",
    cancel: "Batalkan pendaftaran",
    reason: /Alasan pembatalan/,
  },
  en: {
    register: "Register",
    cancel: "Cancel registration",
    reason: /Reason for canceling/,
  },
};

const refuseOnce = (code: string) =>
  vi.mocked(sessionFetch).mockResolvedValueOnce({
    ok: false,
    json: async () => ({ error: { code } }),
  } as unknown as Response);

const pressRegisterIn = (language: AppLanguage) => {
  renderCardIn(language);
  fireEvent.click(screen.getByRole("button", { name: CARD_NAMES[language].register }));
};

const confirmCancelIn = (language: AppLanguage) => {
  const names = CARD_NAMES[language];
  renderCardIn(language, { initialRegistration: { id: "reg-1", status: "confirmed" } });
  fireEvent.click(screen.getByRole("button", { name: names.cancel }));
  fireEvent.change(screen.getByLabelText(names.reason), { target: { value: "jadwal bentrok" } });
  const confirmButtons = screen.getAllByRole("button", { name: names.cancel });
  fireEvent.click(confirmButtons[confirmButtons.length - 1]!);
};

type Refusal = [code: string, english: string, indonesian: string];

const REGISTER_REFUSALS: Refusal[] = [
  [
    "registration_removed_by_host",
    "The organizer removed you from this competition, so you cannot register again.",
    "Anda telah dihapus dari lomba ini oleh penyelenggara dan tidak dapat mendaftar lagi.",
  ],
  [
    "competition_not_published",
    "This competition is not available for registration.",
    "Lomba tidak tersedia untuk pendaftaran.",
  ],
  [
    "competition_wrong_mode",
    "This competition only accepts team registrations.",
    "Lomba ini hanya menerima pendaftaran tim.",
  ],
  [
    "registration_deadline_passed",
    "The registration deadline has passed.",
    "Batas waktu pendaftaran telah terlewat.",
  ],
  [
    "registration_category_required",
    "Choose the competition branch you want to enter.",
    "Pilih cabang lomba yang ingin diikuti.",
  ],
  [
    "registration_category_not_found",
    "The branch was not found in this competition.",
    "Cabang tidak ditemukan di lomba ini.",
  ],
  [
    "cabang_cancelled",
    "This branch was canceled by the organizer.",
    "Cabang ini dibatalkan penyelenggara.",
  ],
  [
    "registration_already_exists",
    "You have registered for this competition before. You cannot register again.",
    "Anda sudah pernah mendaftar untuk lomba ini. Pendaftaran ulang tidak tersedia.",
  ],
  [
    "registration_host_of_competition",
    "You are the owner or a staff member of this competition's organizer, so you cannot register for it.",
    "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.",
  ],
  [
    "institution_suspended",
    "The organizer of this competition is deactivated at the moment, so it cannot take new registrations yet.",
    "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
  ],
  [
    "competition_frozen",
    "This competition is under review. Try again after the review is finished.",
    "Lomba ini sedang diperiksa. Coba lagi setelah pemeriksaan selesai.",
  ],
  [
    "competition_registration_paused",
    "Registration has not reopened yet. Try again later.",
    "Pendaftaran belum dibuka kembali. Coba lagi nanti.",
  ],
  ["competition_not_found", "Competition not found.", "Lomba tidak ditemukan."],
  [
    "registration_payment_unavailable",
    "The organizer of this competition cannot receive payments yet, so paid registrations cannot be processed. Contact the organizer.",
    "Penyelenggara lomba ini belum dapat menerima pembayaran, jadi pendaftaran berbayar belum bisa diproses. Hubungi penyelenggara.",
  ],
  [
    "registration_fee_changed",
    "The registration fee has changed. Reload the page to see the current fee.",
    "Biaya pendaftaran berubah. Muat ulang halaman untuk melihat biaya terbaru.",
  ],
  [
    "rate_limited",
    "Too many requests. Try again in a few minutes.",
    "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
  ],
];

const CANCEL_REFUSALS: Refusal[] = [
  ["registration_not_found", "The registration was not found.", "Pendaftaran tidak ditemukan."],
  [
    "registration_not_owner",
    "You cannot cancel someone else's registration.",
    "Anda tidak dapat membatalkan pendaftaran orang lain.",
  ],
  [
    "registration_wrong_status",
    "This registration has already been canceled.",
    "Pendaftaran ini sudah dibatalkan.",
  ],
  [
    "registration_team_row_use_team_flow",
    "This registration belongs to a team. Only the team captain can cancel a team registration, in the Team section of this page.",
    "Pendaftaran ini terdaftar sebagai tim. Hanya ketua tim yang dapat membatalkan pendaftaran tim, lewat bagian Tim di halaman ini.",
  ],
  [
    "cancellation_reason_required",
    "A reason for canceling is required.",
    "Alasan pembatalan wajib diisi.",
  ],
  [
    "cancellation_reason_too_long",
    "The reason for canceling is too long (500 characters at most).",
    "Alasan pembatalan terlalu panjang (maksimal 500 karakter).",
  ],
  [
    "cancellation_not_supported_for_paid",
    "A registration cannot be canceled after the proof of transfer is sent.",
    "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim.",
  ],
  [
    "cancellation_disabled_by_institution",
    "The organizer does not allow cancellations for this competition.",
    "Penyelenggara tidak mengizinkan pembatalan untuk lomba ini.",
  ],
  [
    "cancellation_window_closed",
    "The cancellation deadline has passed.",
    "Batas waktu pembatalan telah terlewat.",
  ],
  [
    "session_user_mismatch",
    "The session has changed to another account. Reload the page and try again.",
    "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
  ],
];

const inBothLanguages = (refusals: Refusal[]) =>
  refusals.flatMap(([code, english, indonesian]) => [
    { code, language: "en" as const, sentence: english },
    { code, language: "id" as const, sentence: indonesian },
  ]);

describe("the refusals in both languages", () => {
  it.each(inBothLanguages(REGISTER_REFUSALS))(
    "the register button answers $code in $language",
    async ({ code, language, sentence }) => {
      refuseOnce(code);

      pressRegisterIn(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each(inBothLanguages(CANCEL_REFUSALS))(
    "the cancel pop-up answers $code in $language",
    async ({ code, language, sentence }) => {
      refuseOnce(code);

      confirmCancelIn(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
      expect(screen.getByRole("dialog")).toBeTruthy();
    },
  );

  const unknownCode = inBothLanguages([
    [
      "a_code_without_a_sentence",
      "Something went wrong. Try again.",
      "Terjadi kesalahan. Coba lagi.",
    ],
  ]);

  it.each(unknownCode)(
    "the register button answers a code without a sentence in $language",
    async ({ code, language, sentence }) => {
      refuseOnce(code);

      pressRegisterIn(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each(unknownCode)(
    "the cancel pop-up answers a code without a sentence in $language",
    async ({ code, language, sentence }) => {
      refuseOnce(code);

      confirmCancelIn(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  const failedRequest = [
    {
      language: "en" as const,
      sentence: "Something went wrong with the network. Try again.",
    },
    { language: "id" as const, sentence: "Terjadi kesalahan jaringan. Coba lagi." },
  ];

  it.each(failedRequest)(
    "the register button tells a failed request in $language",
    async ({ language, sentence }) => {
      vi.mocked(sessionFetch).mockRejectedValueOnce(new Error("offline"));

      pressRegisterIn(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each(failedRequest)(
    "the cancel pop-up tells a failed request in $language",
    async ({ language, sentence }) => {
      vi.mocked(sessionFetch).mockRejectedValueOnce(new Error("offline"));

      confirmCancelIn(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});

describe("the individual card in English", () => {
  const confirmed = { initialRegistration: { id: "reg-1", status: "confirmed" as const } };
  const cancelled = { initialRegistration: { id: "reg-1", status: "cancelled" as const } };

  it("shows a confirmed registration with its cancel control", () => {
    renderCardIn("en", confirmed);

    expect(screen.getByRole("heading", { name: "Individual" })).toBeTruthy();
    expect(screen.getByText("Registered")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel registration" })).toBeTruthy();
    expect(screen.getByRole("tooltip", { hidden: true }).textContent).toBe(
      "Cancellation is subject to the organizer's policy.",
    );
  });

  it("says why a team row has no cancel control", () => {
    renderCardIn("en", { ...confirmed, cancellationClosedForTeamRow: true });

    expect(
      screen.getByText(
        "This registration belongs to a team. Only the team captain can cancel a team registration, in the Team section of this page.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel registration" })).toBeNull();
  });

  it("says why a sent proof of transfer leaves no cancel control", () => {
    renderCardIn("en", { ...confirmed, cancellationClosedByPaymentProof: true });

    expect(
      screen.getByText(
        "You cannot cancel a registration yourself after the proof of transfer is sent. Contact the organizer if something is wrong.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel registration" })).toBeNull();
  });

  it.each([
    {
      state: { registerAgainClosedByPaymentProof: true },
      sentence:
        "You cannot register again because a proof of transfer was already sent for this registration.",
    },
    {
      state: { ctaState: "closed" as const },
      sentence: "You can register again only while registration is open.",
    },
    {
      state: { registrationWithheld: true },
      sentence: "You cannot register again until the organizer can receive payments.",
    },
    { state: {}, sentence: "You can register again while registration is still open." },
  ])("says on a canceled card: $sentence", ({ state, sentence }) => {
    renderCardIn("en", { ...cancelled, ...state });

    expect(screen.getByText("Registration canceled")).toBeTruthy();
    expect(screen.getByText(sentence)).toBeTruthy();
  });

  it("says why individual registration is withheld", () => {
    renderCardIn("en", { registrationWithheld: true });

    expect(
      screen.getByText(
        "Individual registration cannot open until the organizer can receive payments.",
      ),
    ).toBeTruthy();
  });

  it("words the whole cancel pop-up and the message after a cancel", async () => {
    renderCardIn("en", confirmed);
    fireEvent.click(screen.getByRole("button", { name: "Cancel registration" }));

    expect(screen.getByRole("heading", { name: "Cancel your registration?" })).toBeTruthy();
    expect(
      screen.getByText("Your registration for Seed Hackathon Nusantara will be canceled."),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Reason for canceling/)).toBeTruthy();
    expect(screen.getByPlaceholderText("Example: I have a schedule conflict")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Go back" })).toBeTruthy();
    const confirmButtons = screen.getAllByRole("button", { name: "Cancel registration" });
    const mainButton = confirmButtons[confirmButtons.length - 1]!;
    fireEvent.click(mainButton);
    expect(
      await screen.findByText("The reason is empty. Write your reason for canceling."),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Reason for canceling/), {
      target: { value: "jadwal bentrok" },
    });
    fireEvent.click(mainButton);

    expect(await screen.findByText("Registration canceled.")).toBeTruthy();
  });
});

describe("the fee a person's registration states", () => {
  it.each([75000, 0, null])("sends %s, the fee the section was given", async (shownFeeAmount) => {
    vi.mocked(sessionFetch).mockClear();
    renderRegisterCard("cat_1", shownFeeAmount);

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    await waitFor(() => expect(sessionFetch).toHaveBeenCalledTimes(1));
    expect(sessionFetch).toHaveBeenCalledWith(
      "user-1",
      "/api/v1/competitions/comp-1/registrations",
      expect.objectContaining({
        body: JSON.stringify({ categoryId: "cat_1", expectedFeeAmount: shownFeeAmount }),
      }),
    );
  });

  it("says the fee changed when the server refuses it", async () => {
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "registration_fee_changed" } }),
    } as unknown as Response);
    renderRegisterCard("cat_1", 50000);

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(
      await screen.findByText(
        "Biaya pendaftaran berubah. Muat ulang halaman untuk melihat biaya terbaru.",
      ),
    ).toBeTruthy();
  });
});

describe("a person's registration over the request limit", () => {
  it("says there were too many requests", async () => {
    vi.mocked(sessionFetch).mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: { code: "rate_limited" } }),
    } as unknown as Response);
    renderRegisterCard("cat_1");

    fireEvent.click(screen.getByRole("button", { name: "Daftar" }));

    expect(
      await screen.findByText("Terlalu banyak permintaan. Coba lagi dalam beberapa menit."),
    ).toBeTruthy();
  });
});
