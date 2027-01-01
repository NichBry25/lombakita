// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { InboxInviteActions } from "./invite-actions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

type InviteKind = "institution" | "team" | "captain_offer";
type InviteAction = "accept" | "decline";

const BUTTON_NAMES: Record<AppLanguage, Record<InviteAction, string>> = {
  id: { accept: "Terima", decline: "Tolak" },
  en: { accept: "Accept", decline: "Decline" },
};

const renderActions = (kind: InviteKind, language: AppLanguage, joinsRegisteredTeam = false) =>
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <InboxInviteActions
          {...(kind === "team" ? { kind, joinsRegisteredTeam } : { kind })}
          invitationId="inv-1"
          expectedUserId="user-1"
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );

const openPopUp = (language: AppLanguage, action: InviteAction) =>
  fireEvent.click(screen.getByRole("button", { name: BUTTON_NAMES[language][action] }));

const confirmPopUp = async (language: AppLanguage, action: InviteAction) => {
  const name = BUTTON_NAMES[language][action];
  await vi.waitFor(() => expect(screen.getAllByRole("button", { name })).toHaveLength(2));
  const [, confirmButton] = screen.getAllByRole("button", { name });
  fireEvent.click(confirmButton!);
};

const stubRefusal = (code: string) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code } }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
    ),
  );

const answerAndRead = async (
  language: AppLanguage,
  action: InviteAction,
  sentence: string,
): Promise<void> => {
  const { unmount } = renderActions("team", language);
  openPopUp(language, action);
  await confirmPopUp(language, action);
  expect(await screen.findByText(sentence)).toBeTruthy();
  unmount();
};

const REFUSALS: Array<[string, string, string]> = [
  [
    "registration_removed_by_host",
    "Anda telah dihapus dari lomba ini oleh penyelenggara dan tidak dapat mendaftar lagi.",
    "The organizer removed you from this competition, so you cannot register again.",
  ],
  ["captain_offer_not_found", "Tawaran tidak ditemukan.", "The offer was not found."],
  ["captain_offer_not_open", "Tawaran ini sudah tidak berlaku.", "This offer is no longer valid."],
  [
    "captain_offer_registration_closed",
    "Pendaftaran sudah ditutup. Kapten tetap seperti semula.",
    "Registration has closed. The captain stays the same.",
  ],
  [
    "captain_offer_lapsed",
    "Anda bukan lagi anggota aktif tim ini, jadi tawaran ini tidak berlaku.",
    "You are no longer an active member of this team, so this offer is not valid.",
  ],
  [
    "captain_offer_superseded",
    "Kapten tim ini sudah berganti, jadi tawaran ini tidak berlaku.",
    "The captain of this team has changed, so this offer is not valid.",
  ],
  [
    "captain_offer_target_invalid",
    "Pilih anggota aktif tim selain Anda.",
    "Choose an active team member other than yourself.",
  ],
  [
    "captain_offer_team_closed",
    "Tim ini tidak dapat berganti kapten.",
    "This team cannot change its captain.",
  ],
  [
    "team_captain_offer_payment_open",
    "Peran kapten tidak dapat diserahkan selama pembayaran tim belum selesai.",
    "The captain role cannot be handed over until the team's payment is finished.",
  ],
  [
    "team_captain_offer_open",
    "Tim ini masih punya tawaran kapten yang terbuka. Tarik tawaran itu dulu.",
    "This team still has an open captain offer. Take that offer back first.",
  ],
  [
    "invitation_not_found",
    "Undangan tidak ditemukan. Muat ulang halaman.",
    "The invitation was not found. Reload the page.",
  ],
  [
    "team_invite_not_found",
    "Undangan tidak ditemukan. Muat ulang halaman.",
    "The invitation was not found. Reload the page.",
  ],
  [
    "invitation_not_actionable",
    "Undangan ini sudah tidak berlaku.",
    "This invitation is no longer valid.",
  ],
  [
    "team_invite_not_actionable",
    "Undangan ini sudah tidak berlaku.",
    "This invitation is no longer valid.",
  ],
  [
    "invitation_role_verification_required",
    "Undangan ini hanya bisa diterima oleh akun penyelenggara yang sudah diverifikasi. Verifikasi akun penyelenggara Anda terlebih dahulu.",
    "Only a verified organizer account can accept this invitation. Verify your organizer account first.",
  ],
  [
    "invitation_already_member",
    "Anda sudah menjadi anggota institusi ini.",
    "You are already a member of this institution.",
  ],
  [
    "member_holds_competition_place",
    "Anda masih terdaftar di lomba lembaga ini yang belum selesai, jadi belum dapat menerima undangan sebagai pemilik atau staf.",
    "You are still registered for a competition of this institution that has not finished, so you cannot accept an invitation as an owner or staff member yet.",
  ],
  [
    "invitation_accept_retry",
    "Sedang ada perubahan lain pada lomba lembaga ini. Coba lagi.",
    "Something else is being changed in the competitions of this institution. Try again.",
  ],
  [
    "invitation_inviter_trust_removed",
    "Status tepercaya akun pengundang dicabut staf Lombakita, jadi undangan sebagai pemilik atau staf ini tidak dapat diterima. Minta pemilik lain di institusi itu mengirim undangan baru (undangan sebagai staf juga dapat dikirim staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
    "Lombakita staff removed the trusted status of the account that invited you, so this invitation as an owner or staff member cannot be accepted. Decline this invitation, then ask another owner of that institution to send a new one (for an invitation as a staff member, another staff member can also send it), or contact Lombakita staff through the Contact page.",
  ],
  [
    "invitation_inviter_not_owner",
    "Pengirim undangan ini bukan pemilik aktif institusi itu, jadi undangan sebagai pemilik ini tidak dapat diterima. Tolak undangan ini, lalu minta pemilik institusi itu mengirim undangan baru.",
    "The sender of this invitation is not an active owner of that institution, so this invitation as an owner cannot be accepted. Decline this invitation, then ask an owner of the institution to send a new one.",
  ],
  [
    "account_deactivated",
    "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
    "The data of this account has been deleted. This action is not available.",
  ],
  [
    "team_not_found",
    "Tim ini sudah tidak ada. Muat ulang halaman.",
    "This team no longer exists. Reload the page.",
  ],
  [
    "team_not_forming",
    "Tim ini sudah tidak menerima anggota baru.",
    "This team no longer takes new members.",
  ],
  [
    "team_competition_registration_closed",
    "Pendaftaran lomba ini sudah ditutup, jadi undangan tim ini tidak dapat diterima lagi.",
    "Registration for this competition has closed, so this team invitation can no longer be accepted.",
  ],
  [
    "team_competition_not_published",
    "Lomba ini sudah tidak membuka pendaftaran, jadi undangan tim ini tidak dapat diterima.",
    "This competition is no longer open for registration, so this team invitation cannot be accepted.",
  ],
  [
    "cabang_cancelled",
    "Cabang lomba ini sudah dibatalkan, jadi undangan tim ini tidak dapat diterima.",
    "This branch of the competition has been canceled, so this team invitation cannot be accepted.",
  ],
  [
    "team_at_capacity",
    "Tim ini sudah penuh, jadi undangan ini tidak dapat diterima.",
    "This team is full, so this invitation cannot be accepted.",
  ],
  [
    "team_member_already_registered",
    "Anda sudah terdaftar di lomba ini, jadi tidak dapat bergabung dengan tim ini.",
    "You are already registered for this competition, so you cannot join this team.",
  ],
  [
    "team_state_conflict",
    "Status tim baru saja berubah. Muat ulang halaman lalu coba lagi.",
    "The team's status has just changed. Reload the page, then try again.",
  ],
  [
    "team_invite_candidate_required",
    "Undangan tim hanya bisa diterima oleh akun kandidat. Verifikasi akun kandidat Anda terlebih dahulu.",
    "Only a candidate account can accept a team invitation. Verify your candidate account first.",
  ],
  [
    "team_host_of_competition",
    "Anda pemilik atau staf penyelenggara lomba ini, jadi tidak dapat ikut mendaftar.",
    "You are the owner or a staff member of this competition's organizer, so you cannot register for it.",
  ],
  [
    "institution_suspended",
    "Penyelenggara lomba ini sedang dinonaktifkan, jadi pendaftaran baru belum dapat diterima.",
    "The organizer of this competition is deactivated at the moment, so it cannot take new registrations yet.",
  ],
  [
    "competition_frozen",
    "Lomba ini sedang diperiksa. Coba lagi setelah pemeriksaan selesai.",
    "This competition is under review. Try again after the review is finished.",
  ],
  [
    "competition_registration_paused",
    "Pendaftaran belum dibuka kembali. Coba lagi nanti.",
    "Registration has not reopened yet. Try again later.",
  ],
  [
    "team_candidate_already_member",
    "Anda sudah tergabung dalam tim untuk lomba ini.",
    "You are already on a team for this competition.",
  ],
  [
    "forbidden",
    "Akun ini tidak dapat menerima undangan.",
    "This account cannot accept invitations.",
  ],
];

describe("every refusal in both languages", () => {
  it.each(REFUSALS)("says %s in the language of the page", async (code, indonesian, english) => {
    stubRefusal(code);

    await answerAndRead("id", "accept", indonesian);
    await answerAndRead("en", "accept", english);
  });

  it.each<[InviteAction, string, string]>([
    [
      "accept",
      "Gagal menerima undangan. Coba lagi.",
      "Could not accept the invitation. Try again.",
    ],
    [
      "decline",
      "Gagal menolak undangan. Coba lagi.",
      "Could not decline the invitation. Try again.",
    ],
  ])("says that %s failed for a code without a sentence", async (action, indonesian, english) => {
    stubRefusal("a_code_without_a_sentence");

    await answerAndRead("id", action, indonesian);
    await answerAndRead("en", action, english);
  });
});

const INVITATION_ANSWERS: Array<[InviteAction, string, string, string]> = [
  [
    "accept",
    "Accept the invitation?",
    "You will join as described in this invitation.",
    "Invitation accepted.",
  ],
  [
    "decline",
    "Decline the invitation?",
    "This invitation will be declined, and this cannot be undone.",
    "Invitation declined.",
  ],
];

// A team that is not registered yet says what the organizer receives before the accept.
const FORMING_TEAM_ANSWERS = INVITATION_ANSWERS.map(
  ([action, question, body, done]): [InviteAction, string, string, string] => [
    action,
    question,
    action === "accept"
      ? "You will join as described in this invitation. When the captain registers the team, the organizer receives your name, username and email, and the submission and files you send. If you send a proof of transfer, the organizer also receives your full name."
      : body,
    done,
  ],
);

const CAPTAIN_ANSWERS: Array<[InviteAction, string, string, string]> = [
  [
    "accept",
    "Accept the captain role?",
    "You will become the captain of this team, and the current captain will become a member.",
    "Captain role accepted.",
  ],
  [
    "decline",
    "Decline this offer?",
    "This offer will be declined, and the captain of the team stays the same.",
    "Offer declined.",
  ],
];

const ANSWERS = [
  ...INVITATION_ANSWERS.map((answer) => ["institution" as const, ...answer] as const),
  ...FORMING_TEAM_ANSWERS.map((answer) => ["team" as const, ...answer] as const),
  ...CAPTAIN_ANSWERS.map((answer) => ["captain_offer" as const, ...answer] as const),
];

describe("the inbox actions in English", () => {
  it.each(ANSWERS)(
    "asks and reports for the %s card on %s",
    async (kind, action, question, body, done) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(null, { status: 204 })),
      );
      renderActions(kind, "en");

      openPopUp("en", action);

      expect(await screen.findByText(question)).toBeTruthy();
      expect(screen.getByText(body)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
      await confirmPopUp("en", action);
      expect(await screen.findByText(done)).toBeTruthy();
    },
  );

  it("puts the question of the captain role above what accepting does", async () => {
    renderActions("captain_offer", "en");

    openPopUp("en", "accept");

    await screen.findByRole("dialog");
    expect(document.querySelector(".modal-title")?.textContent).toBe("Accept the captain role?");
    expect(document.querySelector(".modal-body")?.textContent).toBe(
      "You will become the captain of this team, and the current captain will become a member.",
    );
  });

  it("says that the network failed when the connection breaks", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("connection lost");
      }),
    );

    await answerAndRead("en", "accept", "Something went wrong with the network. Try again.");
  });
});

const TEAM_POP_UP_BODIES: Array<
  [AppLanguage, InviteAction, string, { registered: string; notRegistered: string }]
> = [
  [
    "id",
    "accept",
    "Terima undangan?",
    {
      registered:
        "Tim ini sudah terdaftar. Jika Anda menerima undangan ini, Anda langsung terdaftar di lomba bersama tim. Penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
      notRegistered:
        "Anda akan bergabung sesuai undangan ini. Saat kapten mendaftarkan tim, penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim. Jika Anda mengirim bukti transfer, penyelenggara juga menerima nama lengkap Anda.",
    },
  ],
  [
    "en",
    "accept",
    "Accept the invitation?",
    {
      registered:
        "This team is already registered. If you accept this invitation, you are registered for the competition with the team right away. The organizer receives your name, username and email, and the submission and files you send.",
      notRegistered:
        "You will join as described in this invitation. When the captain registers the team, the organizer receives your name, username and email, and the submission and files you send. If you send a proof of transfer, the organizer also receives your full name.",
    },
  ],
  [
    "id",
    "decline",
    "Tolak undangan?",
    {
      registered: "Undangan ini akan ditolak dan tidak dapat dibatalkan.",
      notRegistered: "Undangan ini akan ditolak dan tidak dapat dibatalkan.",
    },
  ],
  [
    "en",
    "decline",
    "Decline the invitation?",
    {
      registered: "This invitation will be declined, and this cannot be undone.",
      notRegistered: "This invitation will be declined, and this cannot be undone.",
    },
  ],
];

describe("the pop-up of a team invitation", () => {
  const readPopUp = async (
    language: AppLanguage,
    action: InviteAction,
    joinsRegisteredTeam: boolean,
  ) => {
    const { unmount } = render(
      <LanguageProvider language={language}>
        <UIPrimitivesProvider>
          <InboxInviteActions
            kind="team"
            invitationId="inv-1"
            expectedUserId="user-1"
            joinsRegisteredTeam={joinsRegisteredTeam}
          />
        </UIPrimitivesProvider>
      </LanguageProvider>,
    );
    openPopUp(language, action);
    await screen.findByRole(action === "decline" ? "alertdialog" : "dialog");
    const title = document.querySelector(".modal-title")?.textContent;
    const body = document.querySelector(".modal-body")?.textContent;
    unmount();
    return { title, body };
  };

  it.each(TEAM_POP_UP_BODIES)(
    "in %s on %s asks the same question and shows the text for a registered and an unregistered team",
    async (language, action, title, bodies) => {
      const registered = await readPopUp(language, action, true);
      const notRegistered = await readPopUp(language, action, false);

      expect(registered).toEqual({ title, body: bodies.registered });
      expect(notRegistered).toEqual({ title, body: bodies.notRegistered });
    },
  );
});

const stubAcceptedAnswer = (answer: Record<string, unknown>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(answer), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    ),
  );

describe("the message after a team invitation is answered", () => {
  it.each<[string, Record<string, unknown>, string, string]>([
    [
      "says the person is registered",
      { isRegistered: true },
      "Undangan diterima. Anda terdaftar di lomba bersama tim.",
      "Invitation accepted. You are registered for the competition with the team.",
    ],
    [
      "says the team is not registered",
      { isRegistered: false },
      "Undangan diterima, tetapi tim ini belum terdaftar di lomba.",
      "Invitation accepted, but this team is not registered for the competition yet.",
    ],
    [
      "says only that it was accepted when the answer lacks the field",
      {},
      "Undangan diterima.",
      "Invitation accepted.",
    ],
  ])("after an accept %s", async (_name, answer, indonesian, english) => {
    stubAcceptedAnswer(answer);

    await answerAndRead("id", "accept", indonesian);
    await answerAndRead("en", "accept", english);
  });

  it("after a decline says only that it was declined", async () => {
    stubAcceptedAnswer({ isRegistered: true });

    await answerAndRead("id", "decline", "Undangan ditolak.");
    await answerAndRead("en", "decline", "Invitation declined.");
  });

  it.each<[AppLanguage, string, string]>([
    [
      "id",
      "Tim ini sudah terdaftar. Jika Anda menerima undangan ini, Anda langsung terdaftar di lomba bersama tim. Penyelenggara menerima nama, username, dan email Anda, serta karya dan berkas yang Anda kirim.",
      "Undangan diterima, tetapi tim ini belum terdaftar di lomba.",
    ],
    [
      "en",
      "This team is already registered. If you accept this invitation, you are registered for the competition with the team right away. The organizer receives your name, username and email, and the submission and files you send.",
      "Invitation accepted, but this team is not registered for the competition yet.",
    ],
  ])(
    "in %s follows the answer when the pop-up said that the team is registered",
    async (language, popUpBody, message) => {
      stubAcceptedAnswer({ isRegistered: false });
      renderActions("team", language, true);

      openPopUp(language, "accept");
      expect(await screen.findByText(popUpBody)).toBeTruthy();
      await confirmPopUp(language, "accept");

      expect(await screen.findByText(message)).toBeTruthy();
    },
  );
});

describe("a refusal that any route can send", () => {
  it("is said in the language of the page", async () => {
    stubRefusal("unauthenticated");

    await answerAndRead("id", "accept", "Sesi Anda sudah berakhir. Masuk kembali lalu coba lagi.");
    await answerAndRead("en", "accept", "Your session has ended. Sign in again, then try again.");
  });
});
