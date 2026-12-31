// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { InstitutionTeamShell } from "./institution-team-shell";

// One router object for every render, as the router of Next.js is.
const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const MEMBERS_URL = "/api/v1/institutions/academy/members";
const INVITATIONS_URL = "/api/v1/institutions/academy/invitations";

const MEMBERS = [
  {
    membershipId: "mem_owner",
    userId: "user_owner",
    name: "Rina Owner",
    email: "rina@contoh.id",
    role: "institution_owner",
    joinedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    membershipId: "mem_staff",
    userId: "user_staff",
    name: "Dina Kusuma",
    email: "dina@contoh.id",
    role: "institution_staff",
    joinedAt: "2026-02-01T00:00:00.000Z",
  },
];

const INVITATIONS = [
  {
    id: "inv_1",
    invitedEmail: "calon@contoh.id",
    invitedRole: "institution_staff",
    status: "pending",
    expiresAt: "2026-12-01T00:00:00.000Z",
    createdAt: "2026-11-01T00:00:00.000Z",
  },
];

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

let writeAnswer: () => Response;
let members: ((typeof MEMBERS)[number] & { connectedApps?: string[] })[];
let invitations: typeof INVITATIONS;

const answer = async (input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method) return writeAnswer();
  if (String(input) === MEMBERS_URL) return jsonResponse(200, { members });
  return jsonResponse(200, { invitations });
};

beforeEach(() => {
  writeAnswer = () => jsonResponse(200, {});
  members = MEMBERS;
  invitations = INVITATIONS;
  vi.stubGlobal("fetch", vi.fn(answer));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NAMES = {
  id: {
    loadingMembers: "Memuat anggota",
    loadingInvitations: "Memuat undangan",
    changeRole: "Ubah peran Dina Kusuma",
    makeMember: "Jadikan anggota",
    removeMember: "Hapus anggota Dina Kusuma",
    confirmRemoval: "Hapus anggota",
    cancelInvitation: "Batalkan undangan untuk calon@contoh.id",
    confirmCancel: "Batalkan undangan",
    identifier: "Username atau Email",
    invite: "Undang",
  },
  en: {
    loadingMembers: "Loading members",
    loadingInvitations: "Loading invitations",
    changeRole: "Change role of Dina Kusuma",
    makeMember: "Change to member",
    removeMember: "Remove member Dina Kusuma",
    confirmRemoval: "Remove member",
    cancelInvitation: "Cancel the invitation for calon@contoh.id",
    confirmCancel: "Cancel invitation",
    identifier: "Username or email",
    invite: "Invite",
  },
};

const renderTeam = async (language: AppLanguage = "en") => {
  const { container } = render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <InstitutionTeamShell
          institutionSlug="academy"
          actorUserId="user_owner"
          institutionName="Akademi Lama"
          logoUrl={null}
          actorIsOwner
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  const names = NAMES[language];
  await waitFor(() => expect(screen.queryByLabelText(names.loadingMembers)).toBeNull());
  await waitFor(() => expect(screen.queryByLabelText(names.loadingInvitations)).toBeNull());
  return container;
};

const openRoleMenu = (language: AppLanguage) =>
  fireEvent.click(screen.getByRole("button", { name: NAMES[language].changeRole }));

const changeRole = async (language: AppLanguage) => {
  openRoleMenu(language);
  fireEvent.click(await screen.findByRole("menuitem", { name: NAMES[language].makeMember }));
};

const askToRemove = async (language: AppLanguage) => {
  fireEvent.click(screen.getByRole("button", { name: NAMES[language].removeMember }));
  return screen.findByRole("alertdialog");
};

const removeMember = async (language: AppLanguage) => {
  const dialog = await askToRemove(language);
  fireEvent.click(within(dialog).getByRole("button", { name: NAMES[language].confirmRemoval }));
};

const askToCancel = async (language: AppLanguage) => {
  fireEvent.click(screen.getByRole("button", { name: NAMES[language].cancelInvitation }));
  return screen.findByRole("alertdialog");
};

const cancelInvitation = async (language: AppLanguage) => {
  const dialog = await askToCancel(language);
  fireEvent.click(within(dialog).getByRole("button", { name: NAMES[language].confirmCancel }));
};

const sendInvitation = async (language: AppLanguage) => {
  fireEvent.change(screen.getByPlaceholderText(NAMES[language].identifier), {
    target: { value: "rudi@contoh.example" },
  });
  fireEvent.click(screen.getByRole("button", { name: NAMES[language].invite }));
};

const textsOf = (elements: Iterable<Element>): string[] =>
  Array.from(elements, (element) => (element.textContent ?? "").trim());

describe("the members in English", () => {
  it("reads the header, the headings and the form", async () => {
    await renderTeam();

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Institution members");
    expect(screen.getByRole("link", { name: "Back" }).getAttribute("href")).toBe(
      "/en/institution/academy",
    );
    expect(textsOf(screen.getAllByRole("heading", { level: 2 }))).toEqual([
      "Institution access list",
      "Add a manager",
      "Sent invitations",
    ]);
    expect(screen.getByLabelText(/^Username or email/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Invite" })).toBeTruthy();
  });

  it("reads both tables", async () => {
    const container = await renderTeam();

    const [memberTable, invitationTable] = Array.from(container.querySelectorAll("table"));
    expect(textsOf(memberTable!.querySelectorAll("thead th"))).toEqual([
      "Name",
      "Email",
      "Role",
      "Joined",
      "Actions",
    ]);
    expect(textsOf(invitationTable!.querySelectorAll("thead th"))).toEqual([
      "Email",
      "Role",
      "Expires",
      "Actions",
    ]);
    const ownerRow = memberTable!.querySelector("tbody tr")!;
    expect(ownerRow.textContent).toContain("Rina Owner (You)");
    expect(ownerRow.textContent).toContain("Owner");
    expect(invitationTable!.querySelector("tbody tr")!.textContent).toContain("Staff");
  });

  it("says which app of a person is connected, and what it can read", async () => {
    members = [MEMBERS[0]!, { ...MEMBERS[1]!, connectedApps: ["Claude"] }];

    await renderTeam();

    expect(screen.getByText("Claude connected").closest("tr")!.textContent).toContain(
      "Dina Kusuma",
    );
    expect(
      screen.getByText(
        "A connected app can read this institution's competitions and the names of their " +
          "participants, and with its person's permission also make and change drafts, for as long " +
          "as its person is an owner or staff member here.",
      ),
    ).toBeTruthy();
  });

  it("says nothing of connected apps when nobody has one", async () => {
    await renderTeam();

    expect(screen.queryByText(/connected/i)).toBeNull();
  });

  it("says that the member list could not be loaded, and offers to reload it", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input) === MEMBERS_URL ? jsonResponse(500, {}) : answer(input, init),
      ),
    );

    await renderTeam();

    expect(await screen.findByText("The member list cannot be loaded yet")).toBeTruthy();
    expect(screen.getByText("Reload to try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });

  it("names the paging of both tables", async () => {
    members = Array.from({ length: 11 }, (_, index) => ({
      ...MEMBERS[1]!,
      membershipId: `mem_${index}`,
      userId: `user_${index}`,
    }));
    invitations = Array.from({ length: 11 }, (_, index) => ({
      ...INVITATIONS[0]!,
      id: `inv_${index}`,
    }));

    await renderTeam();

    expect(screen.getByRole("navigation", { name: "Member pages" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Invitation pages" })).toBeTruthy();
  });

  it("offers the roles by their English names", async () => {
    await renderTeam();

    openRoleMenu("en");
    expect(textsOf(await screen.findAllByRole("menuitem"))).toEqual([
      "Change to owner",
      "Change to member",
    ]);
    fireEvent.keyDown(screen.getAllByRole("menuitem")[0]!, { key: "Escape" });

    fireEvent.click(screen.getByRole("combobox", { name: /^Role/ }));
    expect(textsOf(screen.getAllByRole("option"))).toEqual(["Owner", "Staff", "Member"]);
  });

  it("says that nobody is there and nothing is pending", async () => {
    members = [];
    invitations = [];

    await renderTeam();

    expect(screen.getByText("No active members yet")).toBeTruthy();
    expect(screen.getByText("Invite a manager in the form below to add a member.")).toBeTruthy();
    expect(screen.getByText("No pending invitations")).toBeTruthy();
    expect(
      screen.getByText(
        "Invitations that are sent appear here until they are answered or canceled.",
      ),
    ).toBeTruthy();
  });

  it("says that a role is updated", async () => {
    await renderTeam();

    await changeRole("en");

    expect(await screen.findByText("Role updated.")).toBeTruthy();
  });

  it("asks before it removes a member and then says that the member is removed", async () => {
    await renderTeam();

    const dialog = await askToRemove("en");
    expect(within(dialog).getByRole("heading").textContent).toBe("Remove this member?");
    expect(dialog.textContent).toContain(
      "Dina Kusuma will be removed from the institution. This cannot be undone.",
    );
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove member" }));

    expect(await screen.findByText("Member removed.")).toBeTruthy();
  });

  it("says that an invitation is sent", async () => {
    writeAnswer = () => jsonResponse(201, {});
    await renderTeam();

    await sendInvitation("en");

    expect(await screen.findByText("Invitation sent.")).toBeTruthy();
  });

  it("asks before it cancels an invitation and then says that it is canceled", async () => {
    await renderTeam();

    const dialog = await askToCancel("en");
    expect(within(dialog).getByRole("heading").textContent).toBe(
      "Cancel the invitation for calon@contoh.id?",
    );
    expect(dialog.textContent).toContain(
      "This invitation will no longer be valid. You can send a new invitation at any time.",
    );
    expect(within(dialog).getByRole("button", { name: "Go back" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel invitation" }));

    expect(await screen.findByText("Invitation canceled.")).toBeTruthy();
  });
});

describe("an invitation budget that is spent", () => {
  it.each([
    ["id", "Terlalu banyak permintaan. Coba lagi dalam beberapa menit."],
    ["en", "Too many requests. Try again in a few minutes."],
  ] as const)("shows the sentence of the refusal in %s", async (language, sentence) => {
    writeAnswer = () => jsonResponse(429, { error: { code: "rate_limited", message: "x" } });
    await renderTeam(language);

    await sendInvitation(language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("an owner stepping down in both languages", () => {
  it.each([
    {
      language: "id",
      changeOwnRole: "Ubah peran Rina Owner",
      entry: "Mundur sebagai pemilik",
      title: "Mundur sebagai pemilik?",
      body: "Anda menjadi staf institusi ini. Pemilik lain dapat mengubah peran Anda atau mengeluarkan Anda setelah itu.",
      keepButton: "Batal",
      stepDownButton: "Mundur sebagai pemilik",
    },
    {
      language: "en",
      changeOwnRole: "Change role of Rina Owner",
      entry: "Step down as owner",
      title: "Step down as owner?",
      body: "You become a staff member of this institution. After that, owners and other staff members can change your role or remove you.",
      keepButton: "Go back",
      stepDownButton: "Step down as owner",
    },
  ] as const)("in $language: reads the entry of the own row and its pop-up", async (texts) => {
    await renderTeam(texts.language);

    fireEvent.click(screen.getByRole("button", { name: texts.changeOwnRole }));
    const entries = await screen.findAllByRole("menuitem");
    expect(textsOf(entries)).toEqual([texts.entry]);
    fireEvent.click(entries[0]!);

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByRole("heading").textContent).toBe(texts.title);
    expect(within(dialog).getByText(texts.body)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: texts.keepButton })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: texts.stepDownButton })).toBeTruthy();
  });
});

const CONTROLS = {
  role: changeRole,
  remove: removeMember,
  invite: sendInvitation,
  cancel: cancelInvitation,
};

describe("every refusal in both languages", () => {
  const REFUSALS = [
    [
      "role",
      "forbidden",
      "Hanya pemilik atau staf institusi yang dapat mengelola anggota.",
      "Only an owner or a staff member of the institution can manage members.",
    ],
    [
      "role",
      "member_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "invite",
      "invitation_invalid_payload",
      "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
      "The request cannot be processed. Reload the page, then try again.",
    ],
    [
      "role",
      "member_invalid_role",
      "Peran yang dipilih tidak valid. Muat ulang halaman lalu coba lagi.",
      "The chosen role is not valid. Reload the page, then try again.",
    ],
    [
      "remove",
      "member_not_found",
      "Anggota tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      "The member was not found. Reload the page, then try again.",
    ],
    [
      "role",
      "member_self_action",
      "Anda tidak dapat mengubah peran atau menghapus akun Anda sendiri.",
      "You cannot change your own role or remove your own account.",
    ],
    [
      "role",
      "role_escalation_forbidden",
      "Akun ini harus menyelesaikan verifikasi penyelenggara sebelum dapat menjadi pemilik atau staf.",
      "This account must complete organizer verification before it can become an owner or a staff member.",
    ],
    [
      "remove",
      "member_owner_protected",
      "Pemilik tidak dapat mengubah peran atau mengeluarkan pemilik lain. Pemilik tersebut dapat mundur sendiri.",
      "An owner cannot change the role of another owner or remove them. That owner can step down on their own.",
    ],
    [
      "role",
      "member_holds_competition_place",
      "Anggota ini masih terdaftar di lomba lembaga ini yang belum selesai, jadi belum dapat dijadikan pemilik atau staf.",
      "This member is still registered for a competition of this institution that has not finished, so this member cannot be made an owner or a staff member yet.",
    ],
    [
      "role",
      "member_role_retry",
      "Sedang ada perubahan lain pada lomba lembaga ini. Coba lagi.",
      "Something else is being changed in the competitions of this institution. Try again.",
    ],
    [
      "role",
      "member_last_acting_owner",
      "Tunjuk pemilik lain terlebih dahulu. Jika tidak bisa, hubungi tim Lombakita.",
      "Make someone else an owner first. If that is not possible, contact Lombakita staff.",
    ],
    [
      "invite",
      "invitation_invalid_identifier",
      "Masukkan username atau alamat email yang valid.",
      "Enter a valid username or email address.",
    ],
    [
      "invite",
      "invitation_invalid_role",
      "Peran undangan tidak valid. Muat ulang halaman lalu coba lagi.",
      "The invitation role is not valid. Reload the page, then try again.",
    ],
    [
      "invite",
      "invitation_recipient_not_found",
      "Tidak ada akun dengan username ini.",
      "There is no account with this username.",
    ],
    [
      "invite",
      "invitation_already_member",
      "Orang ini sudah menjadi anggota institusi.",
      "This person is already a member of the institution.",
    ],
    [
      "invite",
      "invitation_already_pending",
      "Undangan untuk orang ini masih menunggu jawaban.",
      "The invitation for this person is still waiting for an answer.",
    ],
    [
      "cancel",
      "invitation_not_found",
      "Undangan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
      "The invitation was not found. Reload the page, then try again.",
    ],
    [
      "cancel",
      "invitation_not_actionable",
      "Undangan ini sudah tidak aktif, jadi tidak dapat dibatalkan.",
      "This invitation is no longer active, so it cannot be canceled.",
    ],
    [
      "role",
      "member_owner_action_forbidden",
      "Hanya pemilik institusi yang dapat menambah, mengubah, atau menghapus pemilik.",
      "Only an owner of the institution can add, change or remove an owner.",
    ],
    [
      "invite",
      "invitation_owner_role_forbidden",
      "Hanya pemilik institusi yang dapat mengundang pemilik.",
      "Only an owner of the institution can invite an owner.",
    ],
    [
      "invite",
      "invitation_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat mengundang pemilik atau staf. Minta pemilik lain di institusi ini mengirim undangannya (undangan sebagai staf juga dapat dikirim staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
      "Staff removed the trusted status of your account, so you cannot invite an owner or a staff member. Ask another owner of this institution to send the invitation (another staff member can also send an invitation as staff), or contact Lombakita staff through the Contact page.",
    ],
    [
      "role",
      "member_role_blocked_trust_removed",
      "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat menjadikan siapa pun pemilik atau staf. Minta pemilik lain di institusi ini mengubah perannya (peran staf juga dapat diberikan staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
      "Staff removed the trusted status of your account, so you cannot make anyone an owner or a staff member. Ask another owner of this institution to change the role (another staff member can also give the staff role), or contact Lombakita staff through the Contact page.",
    ],
    [
      "role",
      "code_without_a_sentence",
      "Peran gagal diperbarui. Coba lagi.",
      "Could not update the role. Try again.",
    ],
    [
      "remove",
      "code_without_a_sentence",
      "Anggota gagal dihapus. Coba lagi.",
      "Could not remove the member. Try again.",
    ],
    [
      "invite",
      "code_without_a_sentence",
      "Undangan gagal dikirim. Coba lagi.",
      "Could not send the invitation. Try again.",
    ],
    [
      "cancel",
      "code_without_a_sentence",
      "Undangan gagal dibatalkan. Coba lagi.",
      "Could not cancel the invitation. Try again.",
    ],
  ] as const;

  const CASES = REFUSALS.flatMap(([control, code, indonesian, english]) => [
    ["id", control, code, indonesian] as const,
    ["en", control, code, english] as const,
  ]);

  it.each(CASES)("in %s: %s refused with %s", async (language, control, code, sentence) => {
    writeAnswer = () => jsonResponse(409, { error: { code, message: "x" } });
    await renderTeam(language);

    await CONTROLS[control](language);

    expect(await screen.findByText(sentence)).toBeTruthy();
  });
});

describe("a sentence any route can send, on the members page in English", () => {
  it.each(["role", "remove", "invite", "cancel"] as const)(
    "reads in English from %s",
    async (control) => {
      writeAnswer = () => jsonResponse(401, { error: { code: "unauthenticated" } });
      await renderTeam("en");

      await CONTROLS[control]("en");

      expect(
        await screen.findByText("Your session has ended. Sign in again, then try again."),
      ).toBeTruthy();
    },
  );
});

describe("a write refused for another account in English", () => {
  it("says that the account changed", async () => {
    const sentence = "The session has changed to another account. Reload the page and try again.";
    writeAnswer = () =>
      jsonResponse(409, { error: { code: "session_user_mismatch", message: "x" } });
    await renderTeam("en");

    await changeRole("en");
    const toast = await screen.findByText(sentence);
    expect(toast.closest('[role="alertdialog"]')).toBeNull();

    await removeMember("en");
    const popUp = screen.getByRole("alertdialog");
    expect(await within(popUp).findByText(sentence)).toBeTruthy();
  });
});
