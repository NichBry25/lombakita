// @vitest-environment jsdom

import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { formatDateIn } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { CompetitionTeamSection } from "./team-section";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const CAPTAIN = "user-captain";
const MEMBER = "user-member";
const CLOSES_AT = "2026-12-15T16:59:00.000Z";

const CAPTAIN_ROW = {
  membershipId: "m-1",
  role: "captain",
  name: "Rani",
  isViewer: true,
  accountDeleted: false,
};
const MEMBER_ROW = {
  membershipId: "m-2",
  role: "member",
  name: "Sari",
  isViewer: false,
  accountDeleted: false,
};
const THIRD_ROW = {
  membershipId: "m-3",
  role: "member",
  name: "Tono",
  isViewer: false,
  accountDeleted: false,
};

const INVITATION = {
  id: "inv-1",
  invitee: "budi@example.test",
  expiresAt: CLOSES_AT,
};

const FORMING_TEAM = { id: "team-1", name: "Tim Uji", viewerIsCaptain: true, status: "forming" };
const REGISTERED_TEAM = { ...FORMING_TEAM, status: "submitted" };

// What the server tells the card when the member above is the one looking.
const viewedByMember = (team: typeof FORMING_TEAM): Partial<CardProps> => ({
  expectedUserId: MEMBER,
  initialTeam: { ...team, viewerIsCaptain: false },
  initialMembers: [
    { ...CAPTAIN_ROW, isViewer: false },
    { ...MEMBER_ROW, isViewer: true },
  ],
});

type CardProps = ComponentProps<typeof CompetitionTeamSection>;

const renderCard = (language: AppLanguage, overrides: Partial<CardProps> = {}) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CompetitionTeamSection
          competitionId="comp-1"
          competitionMode="team"
          minTeamSize={2}
          maxTeamSize={4}
          registrationOpen
          expectedUserId={CAPTAIN}
          initialTeam={FORMING_TEAM}
          initialMembers={[CAPTAIN_ROW, MEMBER_ROW]}
          initialPendingInvitations={[INVITATION]}
          registrationWithheld={false}
          cancellationClosedByPaymentProof={false}
          isFreeCompetition={false}
          openInvitationCount={0}
          registrationClosesAt={null}
          registerAgainClosedByPaymentProof={false}
          offersCaptainRole
          {...overrides}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const CONTROL_NAMES = {
  id: {
    teamName: "Nama tim",
    createTeam: "Buat tim",
    inviteField: "Username atau Email",
    invite: "Undang",
    cancelInvitation: "Batalkan",
    handOver: "Serahkan peran kapten kepada Sari",
    takeBack: "Tarik tawaran",
    remove: "Keluarkan Sari dari tim",
    disband: "Bubarkan tim",
    leave: "Tinggalkan",
    register: "Daftarkan",
    cancelRegistration: "Batalkan pendaftaran tim",
    reason: /Alasan pembatalan/,
  },
  en: {
    teamName: "Team name",
    createTeam: "Create team",
    inviteField: "Username or email",
    invite: "Invite",
    cancelInvitation: "Cancel invitation",
    handOver: "Hand over the captain role to Sari",
    takeBack: "Take back offer",
    remove: "Remove Sari from the team",
    disband: "Disband team",
    leave: "Leave",
    register: "Register team",
    cancelRegistration: "Cancel team registration",
    reason: /Reason for canceling/,
  },
};

const pressButton = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

// The pop-up is drawn after the control that opened it, so its button of that name is the last one.
const pressLastButton = (name: string) => {
  const buttons = screen.getAllByRole("button", { name });
  fireEvent.click(buttons[buttons.length - 1]!);
};

const typeInto = (placeholder: string, value: string) =>
  fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });

type ActionName =
  | "create"
  | "invite"
  | "cancelInvitation"
  | "offerCaptain"
  | "withdrawOffer"
  | "removeMember"
  | "disband"
  | "leave"
  | "register"
  | "cancelRegistration";

type Action = (language: AppLanguage, overrides?: Partial<CardProps>) => void;

const ACTIONS: Record<ActionName, Action> = {
  create: (language, overrides) => {
    renderCard(language, { initialTeam: null, ...overrides });
    typeInto(CONTROL_NAMES[language].teamName, "Tim Garuda");
    pressButton(CONTROL_NAMES[language].createTeam);
  },
  invite: (language, overrides) => {
    renderCard(language, overrides);
    typeInto(CONTROL_NAMES[language].inviteField, "budi");
    pressButton(CONTROL_NAMES[language].invite);
  },
  cancelInvitation: (language, overrides) => {
    renderCard(language, overrides);
    pressButton(CONTROL_NAMES[language].cancelInvitation);
  },
  offerCaptain: (language, overrides) => {
    renderCard(language, overrides);
    pressButton(CONTROL_NAMES[language].handOver);
  },
  withdrawOffer: (language, overrides) => {
    renderCard(language, {
      captainOffer: { id: "offer-1", toName: "Sari" },
      ...overrides,
    });
    pressButton(CONTROL_NAMES[language].takeBack);
  },
  removeMember: (language, overrides) => {
    renderCard(language, overrides);
    pressButton(CONTROL_NAMES[language].remove);
  },
  disband: (language, overrides) => {
    renderCard(language, overrides);
    pressButton(CONTROL_NAMES[language].disband);
    pressLastButton(CONTROL_NAMES[language].disband);
  },
  leave: (language, overrides) => {
    renderCard(language, { ...viewedByMember(FORMING_TEAM), ...overrides });
    pressButton(CONTROL_NAMES[language].leave);
    pressLastButton(CONTROL_NAMES[language].leave);
  },
  register: (language, overrides) => {
    renderCard(language, overrides);
    pressButton(CONTROL_NAMES[language].register);
  },
  cancelRegistration: (language, overrides) => {
    renderCard(language, { initialTeam: REGISTERED_TEAM, ...overrides });
    pressButton(CONTROL_NAMES[language].cancelRegistration);
    fireEvent.change(screen.getByLabelText(CONTROL_NAMES[language].reason), {
      target: { value: "jadwal bentrok" },
    });
    pressLastButton(CONTROL_NAMES[language].cancelRegistration);
  },
};

const answerWithCode = (code: string) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ error: { code } }), { status: 409 })),
  );

const answerWithoutCode = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 500 })),
  );

const neverAnswer = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );

type Refusal = [action: ActionName, code: string, english: string, indonesian: string];

const REFUSALS: Refusal[] = [
  [
    "create",
    "registration_removed_by_host",
    "The organizer removed you from this competition, so you cannot register again.",
    "Anda telah dihapus dari lomba ini oleh penyelenggara dan tidak dapat mendaftar lagi.",
  ],
  [
    "register",
    "team_member_removed_by_host",
    "The organizer removed a member of this team from the competition, so that member cannot be registered.",
    "Salah satu anggota tim ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat didaftarkan.",
  ],
  [
    "invite",
    "team_invitee_removed_by_host",
    "The organizer removed this person from the competition, so they cannot be invited.",
    "Orang ini telah dihapus dari lomba oleh penyelenggara dan tidak dapat diundang.",
  ],
  [
    "register",
    "registration_fee_changed",
    "The registration fee has changed. Reload the page to see the current fee.",
    "Biaya pendaftaran berubah. Muat ulang halaman untuk melihat biaya terbaru.",
  ],
  [
    "register",
    "rate_limited",
    "Too many requests. Try again in a few minutes.",
    "Terlalu banyak permintaan. Coba lagi dalam beberapa menit.",
  ],
  [
    "create",
    "forbidden",
    "Your account is not a candidate account. Sign in with a candidate account to continue.",
    "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
  ],
  [
    "create",
    "team_category_required",
    "Choose the competition branch you want to enter.",
    "Pilih cabang lomba yang ingin diikuti.",
  ],
  [
    "create",
    "team_category_not_found",
    "The branch was not found in this competition.",
    "Cabang tidak ditemukan di lomba ini.",
  ],
  [
    "create",
    "cabang_cancelled",
    "This branch was canceled by the organizer.",
    "Cabang ini dibatalkan penyelenggara.",
  ],
  [
    "create",
    "team_invalid_name",
    "A team name must have 2 to 80 characters.",
    "Nama tim harus 2 sampai 80 karakter.",
  ],
  ["create", "team_competition_not_found", "Competition not found.", "Lomba tidak ditemukan."],
  [
    "create",
    "team_competition_not_published",
    "This competition is not available for registration.",
    "Lomba tidak tersedia untuk pendaftaran.",
  ],
  [
    "create",
    "team_competition_mode_not_allowed",
    "This competition only accepts individual registrations.",
    "Lomba ini hanya menerima pendaftaran individu.",
  ],
  [
    "create",
    "team_competition_registration_closed",
    "The registration deadline has passed.",
    "Batas waktu pendaftaran telah terlewat.",
  ],
  [
    "create",
    "registration_not_yet_open",
    "Registration for this competition has not opened yet.",
    "Pendaftaran lomba ini belum dibuka.",
  ],
  [
    "create",
    "team_name_taken",
    "This team name is already used in this competition. Choose another name.",
    "Nama tim ini sudah dipakai di lomba ini. Pilih nama lain.",
  ],
  [
    "create",
    "team_candidate_already_member",
    "You are already on a team for this competition.",
    "Anda sudah tergabung dalam tim untuk lomba ini.",
  ],
  [
    "create",
    "team_host_of_competition",
    "You are the owner or a staff member of this competition's organizer, so you cannot register for it.",
    "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.",
  ],
  [
    "create",
    "institution_suspended",
    "The organizer of this competition is deactivated at the moment, so it cannot take new registrations yet.",
    "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
  ],
  [
    "create",
    "competition_frozen",
    "This competition is under review. Try again after the review is finished.",
    "Lomba ini sedang diperiksa. Coba lagi setelah pemeriksaan selesai.",
  ],
  [
    "create",
    "competition_registration_paused",
    "Registration has not reopened yet. Try again later.",
    "Pendaftaran belum dibuka kembali. Coba lagi nanti.",
  ],
  [
    "create",
    "a_code_without_a_sentence",
    "Could not create the team. Try again.",
    "Gagal membuat tim. Coba lagi.",
  ],
  [
    "invite",
    "team_invalid_identifier",
    "Enter a valid username or email address.",
    "Masukkan username atau alamat email yang valid.",
  ],
  [
    "invite",
    "team_invite_recipient_not_found",
    "There is no account with that username.",
    "Tidak ada akun dengan username tersebut.",
  ],
  [
    "invite",
    "team_candidate_already_member",
    "This person is already on the team.",
    "Orang ini sudah ada di tim.",
  ],
  [
    "invite",
    "team_at_capacity",
    "The team has reached its maximum size.",
    "Tim telah mencapai kapasitas maksimum.",
  ],
  [
    "invite",
    "team_invite_already_pending",
    "The invitation for this person is still waiting for an answer.",
    "Undangan untuk orang ini masih menunggu jawaban.",
  ],
  [
    "invite",
    "team_not_found",
    "This team no longer exists. Reload the page.",
    "Tim ini sudah tidak ada. Muat ulang halaman.",
  ],
  [
    "invite",
    "team_not_forming",
    "This team is no longer being formed. Reload the page.",
    "Tim ini sudah tidak dalam tahap pembentukan. Muat ulang halaman.",
  ],
  [
    "invite",
    "a_code_without_a_sentence",
    "Could not send the invitation.",
    "Gagal mengirim undangan.",
  ],
  [
    "cancelInvitation",
    "team_invite_not_found",
    "The invitation was not found. Reload the page.",
    "Undangan tidak ditemukan. Muat ulang halaman.",
  ],
  [
    "cancelInvitation",
    "team_invite_not_actionable",
    "This invitation is no longer valid.",
    "Undangan ini sudah tidak berlaku.",
  ],
  [
    "removeMember",
    "team_membership_not_found",
    "This member is no longer on the team. Reload the page.",
    "Anggota ini sudah tidak ada di tim. Muat ulang halaman.",
  ],
  [
    "removeMember",
    "team_member_not_in_team",
    "This member is no longer on the team. Reload the page.",
    "Anggota ini sudah tidak ada di tim. Muat ulang halaman.",
  ],
  [
    "removeMember",
    "team_captain_cannot_leave",
    "The captain cannot leave the team. Disband the team if you want to stop.",
    "Kapten tidak dapat meninggalkan tim. Bubarkan tim jika ingin berhenti.",
  ],
  [
    "removeMember",
    "team_forbidden",
    "Only the captain, or the members themselves, can take a member off the team.",
    "Hanya kapten atau anggota itu sendiri yang dapat mengeluarkan anggota.",
  ],
  [
    "register",
    "team_not_captain",
    "Only the team captain can do this.",
    "Hanya kapten tim yang dapat melakukan tindakan ini.",
  ],
  [
    "register",
    "team_registration_not_allowed",
    "This competition only accepts individual registrations.",
    "Lomba ini hanya menerima pendaftaran individu.",
  ],
  [
    "register",
    "registration_window_closed",
    "The registration deadline has passed.",
    "Batas waktu pendaftaran telah terlewat.",
  ],
  [
    "register",
    "team_member_host_of_competition",
    "This team has a member who is the owner or a staff member of this competition's organizer, so the team cannot be registered yet. Remove that member, then register the team again.",
    "Tim ini memiliki anggota yang merupakan pemilik atau staf penyelenggara lomba ini, jadi tim belum dapat didaftarkan. Keluarkan anggota tersebut, lalu daftarkan tim lagi.",
  ],
  [
    "register",
    "team_member_already_registered",
    "One or more team members are already registered for this competition.",
    "Satu atau lebih anggota tim sudah terdaftar di lomba ini.",
  ],
  [
    "register",
    "team_state_conflict",
    "The team's status has just changed. Reload the page, then try again.",
    "Status tim baru saja berubah. Muat ulang halaman lalu coba lagi.",
  ],
  [
    "register",
    "team_register_again_closed_by_payment_proof",
    "This team cannot register again because a proof of transfer was already sent for its registration.",
    "Pendaftaran ulang tim tidak tersedia karena bukti transfer sudah dikirim untuk pendaftaran tim ini.",
  ],
  [
    "register",
    "registration_payment_unavailable",
    "The organizer of this competition cannot receive payments yet, so paid registrations cannot be processed. Contact the organizer.",
    "Penyelenggara lomba ini belum dapat menerima pembayaran, jadi pendaftaran berbayar belum bisa diproses. Hubungi penyelenggara.",
  ],
  [
    "cancelRegistration",
    "team_not_submitted",
    "This team is not registered yet, so there is no registration to cancel.",
    "Tim ini belum didaftarkan, jadi tidak ada pendaftaran yang bisa dibatalkan.",
  ],
  [
    "cancelRegistration",
    "cancellation_reason_required",
    "A reason for canceling is required.",
    "Alasan pembatalan wajib diisi.",
  ],
  [
    "cancelRegistration",
    "cancellation_reason_too_long",
    "The reason for canceling is too long (500 characters at most).",
    "Alasan pembatalan terlalu panjang (maksimal 500 karakter).",
  ],
  [
    "cancelRegistration",
    "cancellation_not_supported_for_paid",
    "A registration cannot be canceled after the proof of transfer is sent.",
    "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim.",
  ],
  [
    "cancelRegistration",
    "cancellation_disabled_by_institution",
    "The organizer does not allow cancellations for this competition.",
    "Penyelenggara tidak mengizinkan pembatalan untuk lomba ini.",
  ],
  [
    "cancelRegistration",
    "cancellation_window_closed",
    "The cancellation deadline has passed.",
    "Batas waktu pembatalan telah terlewat.",
  ],
  [
    "offerCaptain",
    "captain_offer_not_found",
    "The offer was not found.",
    "Tawaran tidak ditemukan.",
  ],
  [
    "offerCaptain",
    "captain_offer_not_open",
    "This offer is no longer valid.",
    "Tawaran ini sudah tidak berlaku.",
  ],
  [
    "offerCaptain",
    "captain_offer_registration_closed",
    "Registration has closed. The captain stays the same.",
    "Pendaftaran sudah ditutup. Kapten tetap seperti semula.",
  ],
  [
    "offerCaptain",
    "captain_offer_lapsed",
    "You are no longer an active member of this team, so this offer is not valid.",
    "Anda bukan lagi anggota aktif tim ini, jadi tawaran ini tidak berlaku.",
  ],
  [
    "offerCaptain",
    "captain_offer_superseded",
    "The captain of this team has changed, so this offer is not valid.",
    "Kapten tim ini sudah berganti, jadi tawaran ini tidak berlaku.",
  ],
  [
    "offerCaptain",
    "captain_offer_target_invalid",
    "Choose an active team member other than yourself.",
    "Pilih anggota aktif tim selain Anda.",
  ],
  [
    "offerCaptain",
    "captain_offer_team_closed",
    "This team cannot change its captain.",
    "Tim ini tidak dapat berganti kapten.",
  ],
  [
    "offerCaptain",
    "team_captain_offer_payment_open",
    "The captain role cannot be handed over until the team's payment is finished.",
    "Peran kapten tidak dapat diserahkan selama pembayaran tim belum selesai.",
  ],
  [
    "offerCaptain",
    "team_captain_offer_open",
    "This team still has an open captain offer. Take that offer back first.",
    "Tim ini masih punya tawaran kapten yang terbuka. Tarik tawaran itu dulu.",
  ],
];

const inBothLanguages = (refusals: Refusal[]) =>
  refusals.flatMap(([action, code, english, indonesian]) => [
    { action, code, language: "en" as const, sentence: english },
    { action, code, language: "id" as const, sentence: indonesian },
  ]);

type SizeRefusal = [
  code: "team_size_insufficient" | "team_size_exceeded",
  limit: number,
  isFreeCompetition: boolean,
  english: string,
  indonesian: string,
];

const SIZE_REFUSALS: SizeRefusal[] = [
  [
    "team_size_insufficient",
    1,
    false,
    "The team needs at least 1 active member.",
    "Tim membutuhkan minimal 1 anggota aktif.",
  ],
  [
    "team_size_insufficient",
    3,
    false,
    "The team needs at least 3 active members.",
    "Tim membutuhkan minimal 3 anggota aktif.",
  ],
  [
    "team_size_insufficient",
    1,
    true,
    "The team needs at least 1 person, counting members and invitations that are still valid.",
    "Tim membutuhkan minimal 1 orang, dihitung dari anggota dan undangan yang masih berlaku.",
  ],
  [
    "team_size_insufficient",
    3,
    true,
    "The team needs at least 3 people, counting members and invitations that are still valid.",
    "Tim membutuhkan minimal 3 orang, dihitung dari anggota dan undangan yang masih berlaku.",
  ],
  [
    "team_size_exceeded",
    1,
    false,
    "The team is over the maximum of 1 active member.",
    "Tim melebihi maksimum 1 anggota aktif.",
  ],
  [
    "team_size_exceeded",
    3,
    false,
    "The team is over the maximum of 3 active members.",
    "Tim melebihi maksimum 3 anggota aktif.",
  ],
  [
    "team_size_exceeded",
    1,
    true,
    "The team is over the maximum of 1 person, counting members and invitations that are still valid.",
    "Tim melebihi maksimum 1 orang, dihitung dari anggota dan undangan yang masih berlaku.",
  ],
  [
    "team_size_exceeded",
    3,
    true,
    "The team is over the maximum of 3 people, counting members and invitations that are still valid.",
    "Tim melebihi maksimum 3 orang, dihitung dari anggota dan undangan yang masih berlaku.",
  ],
];

const sizeCases = SIZE_REFUSALS.flatMap(([code, limit, isFree, english, indonesian]) => [
  { code, limit, isFree, language: "en" as const, sentence: english },
  { code, limit, isFree, language: "id" as const, sentence: indonesian },
]);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("every refusal in both languages", () => {
  it.each(inBothLanguages(REFUSALS))(
    "$action answers $code in $language",
    async ({ action, code, language, sentence }) => {
      answerWithCode(code);

      ACTIONS[action](language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each(sizeCases)(
    "register answers $code at a limit of $limit, free: $isFree, in $language",
    async ({ code, limit, isFree, language, sentence }) => {
      answerWithCode(code);
      const isMinimum = code === "team_size_insufficient";

      ACTIONS.register(language, {
        minTeamSize: isMinimum ? limit : null,
        maxTeamSize: isMinimum ? null : limit,
        isFreeCompetition: isFree,
        initialMembers: [CAPTAIN_ROW, MEMBER_ROW, THIRD_ROW].slice(0, limit),
        initialPendingInvitations: [],
      });

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each([
    { code: "team_size_insufficient", language: "en" as const },
    { code: "team_size_exceeded", language: "en" as const },
    { code: "team_size_insufficient", language: "id" as const },
    { code: "team_size_exceeded", language: "id" as const },
  ])(
    "register answers $code without a limit with its failure in $language",
    async ({ code, language }) => {
      answerWithCode(code);

      ACTIONS.register(language, { minTeamSize: null, maxTeamSize: null });

      const sentence = {
        en: "Could not register the team.",
        id: "Gagal mendaftarkan tim.",
      }[language];
      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});

type Failure = [action: ActionName, english: string, indonesian: string];

const FAILURES: Failure[] = [
  ["create", "Could not create the team. Try again.", "Gagal membuat tim. Coba lagi."],
  ["invite", "Could not send the invitation.", "Gagal mengirim undangan."],
  ["cancelInvitation", "Could not cancel the invitation.", "Gagal membatalkan undangan."],
  ["offerCaptain", "Could not hand over the captain role.", "Gagal menyerahkan peran kapten."],
  ["withdrawOffer", "Could not take the offer back.", "Gagal menarik tawaran."],
  ["removeMember", "Could not remove the member.", "Gagal menghapus anggota."],
  ["disband", "Could not disband the team.", "Gagal membubarkan tim."],
  ["leave", "Could not leave the team.", "Gagal meninggalkan tim."],
  ["register", "Could not register the team.", "Gagal mendaftarkan tim."],
  [
    "cancelRegistration",
    "Could not cancel the team registration. Try again.",
    "Gagal membatalkan pendaftaran tim. Coba lagi.",
  ],
];

const failureCases = (failures: Failure[]) =>
  failures.flatMap(([action, english, indonesian]) => [
    { action, language: "en" as const, sentence: english },
    { action, language: "id" as const, sentence: indonesian },
  ]);

// These two tell a request that never arrives in their own way.
const UNSENT: Failure[] = [
  [
    "create",
    "Could not send the request because of a connection problem.",
    "Gagal mengirim permintaan karena gangguan koneksi.",
  ],
  [
    "cancelRegistration",
    "Something went wrong with the network. Try again.",
    "Terjadi kesalahan jaringan. Coba lagi.",
  ],
];

const unsentActions = UNSENT.map(([action]) => action);
const unsentAsFailures = FAILURES.filter(([action]) => !unsentActions.includes(action));

describe("the failure of each action", () => {
  it.each(failureCases(FAILURES))(
    "$action tells a failed answer in $language",
    async ({ action, language, sentence }) => {
      answerWithoutCode();

      ACTIONS[action](language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );

  it.each(failureCases([...unsentAsFailures, ...UNSENT]))(
    "$action tells a request that never arrives in $language",
    async ({ action, language, sentence }) => {
      neverAnswer();

      ACTIONS[action](language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});

describe("the button that hands over the captain role", () => {
  it.each([
    { language: "id" as const, shownText: "Serahkan peran kapten" },
    { language: "en" as const, shownText: "Hand over the captain role" },
  ])("is announced with the words it shows in $language", ({ language, shownText }) => {
    renderCard(language);

    const button = screen.getByText(shownText).closest("button")!;
    const spokenName = button.getAttribute("aria-label")!;

    expect(spokenName.slice(0, shownText.length)).toBe(shownText);
  });
});

const registerButton = () =>
  screen.getByRole("button", { name: "Register team" }) as HTMLButtonElement;

const seatsLine = () => document.querySelector(".record-meta")?.textContent;

describe("the team card in English", () => {
  it("shows the captain a team that is being formed", () => {
    renderCard("en");

    expect(screen.getByRole("heading", { name: "Tim Uji" })).toBeTruthy();
    expect(screen.getByText("Forming")).toBeTruthy();
    expect(seatsLine()).toBe("3 / 4 seats used (range: 2 to 4)");
    expect(screen.getByRole("heading", { name: "Members" })).toBeTruthy();
    expect(screen.getByText("Captain")).toBeTruthy();
    expect(screen.getByText("Member")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Hand over the captain role to Sari" }).textContent,
    ).toBe("Hand over the captain role");
    expect(screen.getByRole("button", { name: "Remove Sari from the team" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Invitations sent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel invitation" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Invite" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Username or email")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite" })).toBeTruthy();
    expect(registerButton().disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Disband team" })).toBeTruthy();
  });

  it("shows a member of a forming team how to leave and who can register", async () => {
    renderCard("en", viewedByMember(FORMING_TEAM));

    expect(screen.getByRole("button", { name: "Leave" })).toBeTruthy();
    expect(
      await screen.findByText("Only the captain can register or disband the team."),
    ).toBeTruthy();
  });

  it.each([
    { viewer: "the captain", captainSentence: true },
    { viewer: "a member", captainSentence: false },
  ])("tells $viewer of a registered free team", ({ captainSentence }) => {
    renderCard("en", {
      initialTeam: REGISTERED_TEAM,
      ...(captainSentence ? {} : viewedByMember(REGISTERED_TEAM)),
      isFreeCompetition: true,
      registrationClosesAt: CLOSES_AT,
    });

    const closesOn = formatDateIn(new Date(CLOSES_AT), "longDateTime", undefined, "en");
    const note = `The team is registered. Unanswered invitations are valid until registration closes on ${closesOn}. Anyone who accepts before then is registered with the team right away.`;
    const forCaptain = " Until then, you can still cancel invitations and invite other people.";
    const expectedNote = captainSentence ? `${note}${forCaptain}` : note;
    expect(screen.getByText("Registered")).toBeTruthy();
    expect(document.querySelector(".feedback")?.textContent).toBe(expectedNote);
    expect(screen.queryByRole("button", { name: "Cancel team registration" }) !== null).toBe(
      captainSentence,
    );
  });

  it("shows an open captain offer", () => {
    renderCard("en", {
      captainOffer: { id: "offer-1", toName: "Sari $& {name}" },
    });

    expect(screen.getByText("Waiting for Sari $& {name} to accept the captain role.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take back offer" })).toBeTruthy();
  });

  it("says why a team cannot be created", () => {
    renderCard("en", { initialTeam: null, registrationWithheld: true });

    expect(screen.getByRole("heading", { name: "Team" })).toBeTruthy();
    expect(
      screen.getByText("Teams cannot be created until the organizer can receive payments."),
    ).toBeTruthy();
  });

  it("shows the form that creates a team", () => {
    renderCard("en", { initialTeam: null });

    expect(screen.getByRole("heading", { name: /^Create team/ })).toBeTruthy();
    expect(screen.getByRole("tooltip", { hidden: true }).textContent).toBe(
      "You become the captain after you create the team.",
    );
    expect(screen.getByPlaceholderText("Team name")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create team" })).toBeTruthy();
  });

  it("says that a team with a sent proof cannot register again", () => {
    renderCard("en", { registerAgainClosedByPaymentProof: true });

    expect(
      screen.getByText(
        "This team cannot register again because a proof of transfer was already sent for its registration.",
      ),
    ).toBeTruthy();
  });

  it("says that a team with a sent proof cannot cancel its registration", () => {
    renderCard("en", { initialTeam: REGISTERED_TEAM, cancellationClosedByPaymentProof: true });

    expect(
      screen.getByText(
        "You cannot cancel a team registration yourself after the proof of transfer is sent. Contact the organizer if something is wrong.",
      ),
    ).toBeTruthy();
  });

  it.each([
    {
      reason: "Registration for this competition has not opened yet or has closed",
      overrides: { registrationOpen: false },
    },
    {
      reason: "The team needs at least 3 active members",
      overrides: { minTeamSize: 3 },
    },
    {
      reason:
        "The team needs at least 3 people, counting members and invitations that are still valid",
      overrides: { minTeamSize: 3, isFreeCompetition: true },
    },
    {
      reason: "The team is over the maximum of 1 active member",
      overrides: { minTeamSize: null, maxTeamSize: 1 },
    },
    {
      reason:
        "The team is over the maximum of 1 person, counting members and invitations that are still valid",
      overrides: { minTeamSize: null, maxTeamSize: 1, isFreeCompetition: true },
    },
  ])("turns the register button off: $reason", ({ reason, overrides }) => {
    renderCard("en", overrides);

    expect(registerButton().disabled).toBe(true);
    expect(registerButton().getAttribute("title")).toBe(reason);
    expect(screen.getByText(reason)).toBeTruthy();
  });

  it.each([
    { minTeamSize: 2, maxTeamSize: 4, line: "2 / 4 seats used (range: 2 to 4)" },
    { minTeamSize: 2, maxTeamSize: null, line: "2 seats used (at least 2)" },
    { minTeamSize: null, maxTeamSize: 4, line: "2 / 4 seats used (up to 4)" },
    { minTeamSize: null, maxTeamSize: null, line: "2 seats used" },
  ])("counts the seats: $line", ({ minTeamSize, maxTeamSize, line }) => {
    renderCard("en", { minTeamSize, maxTeamSize, initialPendingInvitations: [] });

    expect(seatsLine()).toBe(line);
  });

  it("counts one seat in the singular", () => {
    renderCard("en", {
      minTeamSize: null,
      maxTeamSize: null,
      initialMembers: [CAPTAIN_ROW],
      initialPendingInvitations: [],
    });

    expect(seatsLine()).toBe("1 seat used");
  });
});

describe("the sentence under the invite form", () => {
  const SENTENCES = {
    id: "Setelah tim terdaftar, penyelenggara melihat username orang yang Anda undang selama undangannya belum dijawab.",
    en: "After the team is registered, the organizer sees the username of each person you invite while the invitation is unanswered.",
  };
  const LANGUAGES = ["id", "en"] as const;

  const describedTextOf = (element: HTMLElement): string | null => {
    const describedById = element.getAttribute("aria-describedby");
    return describedById ? (document.getElementById(describedById)?.textContent ?? null) : null;
  };

  it.each(LANGUAGES)("describes the input of a free lomba's captain in %s", (language) => {
    renderCard(language, { isFreeCompetition: true });

    const input = screen.getByPlaceholderText(CONTROL_NAMES[language].inviteField);
    expect(describedTextOf(input)).toBe(SENTENCES[language]);
  });

  it.each(LANGUAGES)("is not shown to a member in %s", (language) => {
    renderCard(language, { ...viewedByMember(FORMING_TEAM), isFreeCompetition: true });

    expect(screen.queryByText(SENTENCES[language])).toBeNull();
  });

  it.each(LANGUAGES)("is not shown for a priced lomba in %s", (language) => {
    renderCard(language, { isFreeCompetition: false });

    const input = screen.getByPlaceholderText(CONTROL_NAMES[language].inviteField);
    expect(input.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByText(SENTENCES[language])).toBeNull();
  });
});

const openDialog = () => within(screen.getByRole("dialog"));

// The pop-ups that disband or leave a team interrupt the reader, so their role differs.
const openAlert = () => within(screen.getByRole("alertdialog"));

describe("the pop-ups in English", () => {
  it("asks before it disbands the team", () => {
    renderCard("en");

    pressButton("Disband team");

    expect(openAlert().getByText("Disband this team?")).toBeTruthy();
    expect(openAlert().getByText("This cannot be undone.")).toBeTruthy();
    expect(openAlert().getByRole("button", { name: "Go back" })).toBeTruthy();
    expect(openAlert().getByRole("button", { name: "Disband team" })).toBeTruthy();
  });

  it("asks before a member leaves the team", () => {
    renderCard("en", viewedByMember(FORMING_TEAM));

    pressButton("Leave");

    expect(openAlert().getByText("Leave this team?")).toBeTruthy();
    expect(
      openAlert().getByText("To join again, you need a new invitation from the team captain."),
    ).toBeTruthy();
    expect(openAlert().getByRole("button", { name: "Go back" })).toBeTruthy();
    expect(openAlert().getByRole("button", { name: "Leave" })).toBeTruthy();
  });

  it("asks for a reason before it cancels the registration, then tells the cancel", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    renderCard("en", { initialTeam: REGISTERED_TEAM });

    pressButton("Cancel team registration");

    expect(openDialog().getByText("Cancel the team registration?")).toBeTruthy();
    expect(
      openDialog().getByText(
        "The team will go back to the forming stage, and the registration of every member will be canceled.",
      ),
    ).toBeTruthy();
    expect(openDialog().getByPlaceholderText("Example: I have a schedule conflict")).toBeTruthy();
    expect(openDialog().getByRole("button", { name: "Go back" })).toBeTruthy();

    fireEvent.click(openDialog().getByRole("button", { name: "Cancel team registration" }));

    expect(
      await screen.findByText("The reason is empty. Write your reason for canceling."),
    ).toBeTruthy();

    fireEvent.change(openDialog().getByLabelText(/Reason for canceling/), {
      target: { value: "schedule" },
    });
    fireEvent.click(openDialog().getByRole("button", { name: "Cancel team registration" }));

    expect(await screen.findByText("Team registration canceled.")).toBeTruthy();
  });
});

describe("the pop-up to leave a team in Indonesian", () => {
  it("says that joining again needs a new invitation", () => {
    renderCard("id", viewedByMember(FORMING_TEAM));

    pressButton("Tinggalkan");

    expect(openAlert().getByText("Tinggalkan tim ini?")).toBeTruthy();
    expect(
      openAlert().getByText("Untuk bergabung lagi, Anda perlu undangan baru dari kapten tim."),
    ).toBeTruthy();
  });
});

describe("what the pop-up to leave a team says about joining again", () => {
  const NEEDS_INVITATION = {
    id: "Untuk bergabung lagi, Anda perlu undangan baru dari kapten tim.",
    en: "To join again, you need a new invitation from the team captain.",
  };
  const LEAVES_FOR_GOOD = {
    id: "Anda tidak bisa bergabung lagi ke tim ini.",
    en: "You cannot join this team again.",
  };
  const PAST_CLOSE = "2020-01-01T00:00:00.000Z";
  const FUTURE_CLOSE = "2099-12-01T16:59:00.000Z";
  const CASES: Array<{
    situation: string;
    overrides: Partial<CardProps>;
    sentences: typeof NEEDS_INVITATION;
  }> = [
    {
      situation: "closed by a payment proof",
      overrides: { registerAgainClosedByPaymentProof: true },
      sentences: LEAVES_FOR_GOOD,
    },
    {
      situation: "a close in the past",
      overrides: { registrationClosesAt: PAST_CLOSE },
      sentences: LEAVES_FOR_GOOD,
    },
    {
      situation: "a close in the future",
      overrides: { registrationClosesAt: FUTURE_CLOSE },
      sentences: NEEDS_INVITATION,
    },
    {
      situation: "a close of null",
      overrides: { registrationClosesAt: null },
      sentences: NEEDS_INVITATION,
    },
  ];

  describe.each(["id", "en"] as const)("in %s", (language) => {
    it.each(CASES)("$situation", ({ overrides, sentences }) => {
      renderCard(language, { ...viewedByMember(FORMING_TEAM), ...overrides });

      pressButton(CONTROL_NAMES[language].leave);

      expect(openAlert().getByText(sentences[language])).toBeTruthy();
    });
  });
});

describe("a refusal that any route can send", () => {
  it.each(Object.keys(ACTIONS) as ActionName[])("%s says it in English", async (action) => {
    answerWithCode("unauthenticated");

    ACTIONS[action]("en");

    expect(
      await screen.findByText("Your session has ended. Sign in again, then try again."),
    ).toBeTruthy();
  });
});
