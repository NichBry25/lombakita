// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MotifTile } from "@/components/brand/motif-tile";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import { InstitutionTeamShell } from "./institution-team-shell";

const refreshPage = vi.fn();
// One router object for every render, as the router of Next.js is.
const router = { refresh: refreshPage };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const motifTileHtml = (seedText: string): string => {
  const { container, unmount } = render(<MotifTile seedText={seedText} />);
  const html = container.querySelector(".motif-tile")!.outerHTML;
  unmount();
  return html;
};

const MEMBERS_URL = "/api/v1/institutions/academy/members";
const INVITATIONS_URL = "/api/v1/institutions/academy/invitations";
const INVITATION_CANCEL_URL = `${INVITATIONS_URL}/inv_1/cancel`;
const STAFF_ROLE_URL = `${MEMBERS_URL}/mem_staff/role`;
const INVITED_EMAIL = "calon@contoh.id";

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
    invitedEmail: INVITED_EMAIL,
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

let cancelAnswer: () => Response;
let listedMembers: ((typeof MEMBERS)[number] & { connectedApps?: string[] })[];
let inviteAnswer: () => Response;
let roleAnswer: () => Response;
let removeAnswer: () => Response;

const answerByUrlAndMethod = async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = `${init?.method ?? "GET"} ${String(input)}`;
  if (request === `GET ${MEMBERS_URL}`) return jsonResponse(200, { members: listedMembers });
  if (request === `GET ${INVITATIONS_URL}`) {
    return jsonResponse(200, { invitations: INVITATIONS });
  }
  if (request === `PATCH ${INVITATION_CANCEL_URL}`) return cancelAnswer();
  if (request === `PATCH ${STAFF_ROLE_URL}`) return roleAnswer();
  if (request === `POST ${INVITATIONS_URL}`) return inviteAnswer();
  if (request === `DELETE ${MEMBERS_URL}/mem_staff`) return removeAnswer();
  throw new Error(`unexpected request: ${request}`);
};

const fetchMock = vi.fn(answerByUrlAndMethod);

const writeRequests = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method !== undefined && init.method !== "GET");

const onlyWriteRequest = () => {
  const writes = writeRequests();
  expect(writes).toHaveLength(1);
  const [url, init] = writes[0]!;
  return { url: String(url), init };
};

const renderTeamPageAsOwner = async (logoUrl: string | null = null) => {
  render(
    <UIPrimitivesProvider>
      <InstitutionTeamShell
        institutionSlug="academy"
        actorUserId="user_owner"
        institutionName="Akademi Lama"
        logoUrl={logoUrl}
        actorIsOwner
      />
    </UIPrimitivesProvider>,
  );
  await screen.findByRole("button", { name: `Batalkan undangan untuk ${INVITED_EMAIL}` });
};

const pressInviteTrash = async () => {
  const trash = await screen.findByRole("button", {
    name: `Batalkan undangan untuk ${INVITED_EMAIL}`,
  });
  fireEvent.click(trash);
  return screen.findByRole("alertdialog");
};

beforeEach(() => {
  listedMembers = MEMBERS;
  cancelAnswer = () => jsonResponse(200, {});
  inviteAnswer = () => jsonResponse(201, { invitation: { id: "inv_2" } });
  roleAnswer = () => jsonResponse(200, {});
  removeAnswer = () => new Response(null, { status: 204 });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the tile in the team page header", () => {
  const headerOf = () => document.querySelector(".tile-header")!;

  it("shows the institution's logo when it has one", async () => {
    await renderTeamPageAsOwner("https://files.test/logo.png");

    expect(headerOf().querySelector('img[src="https://files.test/logo.png"]')).not.toBeNull();
    expect(headerOf().querySelector(".motif-tile")).toBeNull();
  });

  it("shows the motif tile when the institution has no logo", async () => {
    await renderTeamPageAsOwner(null);

    expect(headerOf().querySelector(".motif-tile")).not.toBeNull();
    expect(headerOf().querySelector("img")).toBeNull();
  });

  it("seeds the motif tile with the institution's name and not with the page title", async () => {
    await renderTeamPageAsOwner(null);

    const shownTile = headerOf().querySelector(".motif-tile")!.outerHTML;

    expect(shownTile).toBe(motifTileHtml("Akademi Lama"));
    expect(shownTile).not.toBe(motifTileHtml("Anggota institusi"));
  });

  it("gives way to the motif tile when the logo fails to load", async () => {
    await renderTeamPageAsOwner("https://files.test/expired.png");

    const logo = headerOf().querySelector("img");
    expect(logo).not.toBeNull();
    fireEvent.error(logo!);

    expect(headerOf().querySelector("img")).toBeNull();
    expect(headerOf().querySelector(".motif-tile")).not.toBeNull();
  });
});

describe("cancelling a pending invite from the team page", () => {
  it("opens from a red icon-only button and ends in a red main button", async () => {
    await renderTeamPageAsOwner();
    const trash = screen.getByRole("button", { name: `Batalkan undangan untuk ${INVITED_EMAIL}` });

    expect(trash.getAttribute("data-tone")).toBe("danger");

    const dialog = await pressInviteTrash();
    const mainButton = within(dialog).getByRole("button", { name: "Batalkan undangan" });

    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });

  it("opens the pop-up titled with the invited email and sends no request", async () => {
    await renderTeamPageAsOwner();

    const dialog = await pressInviteTrash();

    const title = within(dialog).getByRole("heading");
    expect(title.textContent).toBe(`Batalkan undangan untuk ${INVITED_EMAIL}?`);
    expect(writeRequests()).toEqual([]);
  });

  it("closes the pop-up on Batal and sends no request", async () => {
    await renderTeamPageAsOwner();
    const dialog = await pressInviteTrash();

    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(writeRequests()).toEqual([]);
  });

  it("sends exactly one PATCH to the invitation cancel address on Batalkan undangan", async () => {
    await renderTeamPageAsOwner();
    const dialog = await pressInviteTrash();

    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan undangan" }));

    await waitFor(() => expect(writeRequests()).toHaveLength(1));
    const { url, init } = onlyWriteRequest();
    expect(url).toBe(INVITATION_CANCEL_URL);
    expect(init?.method).toBe("PATCH");
  });

  it("keeps the pop-up open and shows the failure message when the PATCH fails", async () => {
    cancelAnswer = () =>
      jsonResponse(409, { error: { code: "invitation_not_actionable", message: "x" } });
    await renderTeamPageAsOwner();
    const dialog = await pressInviteTrash();

    fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan undangan" }));

    await waitFor(() =>
      expect(
        within(screen.getByRole("alertdialog")).getByText(
          "Undangan ini sudah tidak aktif, jadi tidak dapat dibatalkan.",
        ),
      ).toBeTruthy(),
    );
    expect(writeRequests()).toHaveLength(1);
  });
});

describe("removing a member from the team page", () => {
  it("opens from a red icon-only button", async () => {
    await renderTeamPageAsOwner();

    const trash = screen.getByRole("button", { name: "Hapus anggota Dina Kusuma" });

    expect(trash.getAttribute("data-tone")).toBe("danger");
  });

  it("ends in a red main button", async () => {
    await renderTeamPageAsOwner();
    fireEvent.click(screen.getByRole("button", { name: "Hapus anggota Dina Kusuma" }));
    const dialog = await screen.findByRole("alertdialog");

    const mainButton = within(dialog).getByRole("button", { name: "Hapus anggota" });

    expect(mainButton.getAttribute("data-tone")).toBe("danger");
  });
});

describe("changing a staff member's role from the team page", () => {
  it("sends exactly one PATCH to the member role address with institution_member", async () => {
    await renderTeamPageAsOwner();

    fireEvent.click(screen.getByRole("button", { name: "Ubah peran Dina Kusuma" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Jadikan anggota" }));

    await waitFor(() => expect(writeRequests()).toHaveLength(1));
    const { url, init } = onlyWriteRequest();
    expect(url).toBe(STAFF_ROLE_URL);
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({ role: "institution_member" });
  });
});

describe("the team page for a host whose trust staff removed", () => {
  it("tells a host whose trust staff removed that an owner or staff invitation is not sent", async () => {
    inviteAnswer = () =>
      jsonResponse(403, { error: { code: "invitation_blocked_trust_removed", message: "x" } });
    await renderTeamPageAsOwner();

    fireEvent.change(screen.getByPlaceholderText("Username atau Email"), {
      target: { value: "rudi@contoh.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Undang" }));

    expect(
      await screen.findByText(
        "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat mengundang pemilik atau staf. Minta pemilik lain di institusi ini mengirim undangannya (undangan sebagai staf juga dapat dikirim staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Undangan gagal dikirim. Coba lagi.")).toBeNull();
    expect(writeRequests()).toHaveLength(1);
  });

  it("tells a host whose trust staff removed that the role is not changed", async () => {
    roleAnswer = () =>
      jsonResponse(403, { error: { code: "member_role_blocked_trust_removed", message: "x" } });
    await renderTeamPageAsOwner();

    fireEvent.click(screen.getByRole("button", { name: "Ubah peran Dina Kusuma" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Jadikan pemilik" }));

    expect(
      await screen.findByText(
        "Status tepercaya akun Anda dicabut staf, jadi Anda tidak dapat menjadikan siapa pun pemilik atau staf. Minta pemilik lain di institusi ini mengubah perannya (peran staf juga dapat diberikan staf lain), atau hubungi staf Lombakita lewat halaman Kontak.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Peran gagal diperbarui. Coba lagi.")).toBeNull();
  });
});

describe("the owner role on the team page", () => {
  const renderForViewer = async (actorIsOwner: boolean) => {
    render(
      <UIPrimitivesProvider>
        <InstitutionTeamShell
          institutionSlug="academy"
          actorUserId="user_viewer"
          institutionName="Akademi Lama"
          logoUrl={null}
          actorIsOwner={actorIsOwner}
        />
      </UIPrimitivesProvider>,
    );
    await screen.findByRole("button", { name: "Ubah peran Dina Kusuma" });
  };

  const openStaffRoleMenu = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Ubah peran Dina Kusuma" }));
    await screen.findByRole("menuitem", { name: "Jadikan anggota" });
  };

  const offeredInviteRoles = () => {
    fireEvent.click(screen.getByRole("combobox", { name: /^Peran/ }));
    return screen.getAllByRole("option").map((option) => option.textContent);
  };

  it("gives a viewer who is staff no button on an owner's row", async () => {
    await renderForViewer(false);

    expect(screen.queryByRole("button", { name: "Ubah peran Rina Owner" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus anggota Rina Owner" })).toBeNull();
    expect(screen.getByRole("button", { name: "Hapus anggota Dina Kusuma" })).toBeTruthy();
  });

  it("offers a viewer who is staff no owner role for another staff member", async () => {
    await renderForViewer(false);

    await openStaffRoleMenu();

    expect(screen.queryByRole("menuitem", { name: "Jadikan pemilik" })).toBeNull();
  });

  it("offers a viewer who is staff no owner role in the invitation form", async () => {
    await renderForViewer(false);

    expect(offeredInviteRoles()).toEqual(["Staf", "Anggota"]);
  });

  it("gives a viewer who is an owner no button on another owner's row", async () => {
    await renderForViewer(true);

    expect(screen.queryByRole("button", { name: "Ubah peran Rina Owner" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hapus anggota Rina Owner" })).toBeNull();
  });

  it("offers a viewer who is an owner the owner role for a staff member and an invitation", async () => {
    await renderForViewer(true);

    await openStaffRoleMenu();
    expect(screen.getByRole("menuitem", { name: "Jadikan pemilik" })).toBeTruthy();
    expect(offeredInviteRoles()).toEqual(["Pemilik", "Staf", "Anggota"]);
  });

  it("says only an owner can change an owner when the role change is refused for it", async () => {
    roleAnswer = () =>
      jsonResponse(403, { error: { code: "member_owner_action_forbidden", message: "x" } });
    await renderForViewer(false);

    await openStaffRoleMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Jadikan anggota" }));

    expect(
      await screen.findByText(
        "Hanya pemilik institusi yang dapat menambah, mengubah, atau menghapus pemilik.",
      ),
    ).toBeTruthy();
  });

  it("says only an owner can invite an owner when the invitation is refused for it", async () => {
    inviteAnswer = () =>
      jsonResponse(403, { error: { code: "invitation_owner_role_forbidden", message: "x" } });
    await renderForViewer(false);

    fireEvent.change(screen.getByPlaceholderText("Username atau Email"), {
      target: { value: "rudi@contoh.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Undang" }));

    expect(
      await screen.findByText("Hanya pemilik institusi yang dapat mengundang pemilik."),
    ).toBeTruthy();
  });
});

describe("an owner stepping down on the team page", () => {
  const OWN_ROLE_URL = `${MEMBERS_URL}/mem_owner/role`;

  const answerOwnRole = (answer: () => Response) => {
    fetchMock.mockImplementation(async (input, init) =>
      String(input) === OWN_ROLE_URL ? answer() : answerByUrlAndMethod(input, init),
    );
  };

  afterEach(() => {
    fetchMock.mockImplementation(answerByUrlAndMethod);
  });

  const openStepDown = async () => {
    await renderTeamPageAsOwner();
    fireEvent.click(screen.getByRole("button", { name: "Ubah peran Rina Owner" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Mundur sebagai pemilik" }));
    return screen.findByRole("alertdialog");
  };

  const confirmStepDown = async () => {
    const dialog = await openStepDown();
    fireEvent.click(within(dialog).getByRole("button", { name: "Mundur sebagai pemilik" }));
  };

  it("offers an owner that one action on the own row and no removal", async () => {
    await renderTeamPageAsOwner();

    fireEvent.click(screen.getByRole("button", { name: "Ubah peran Rina Owner" }));
    await screen.findByRole("menuitem", { name: "Mundur sebagai pemilik" });

    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Hapus anggota Rina Owner" })).toBeNull();
  });

  it("asks first, and sends nothing on Batal", async () => {
    const dialog = await openStepDown();

    expect(within(dialog).getByRole("heading").textContent).toBe("Mundur sebagai pemilik?");
    expect(
      within(dialog).getByText(
        "Anda menjadi staf institusi ini. Pemilik lain dapat mengubah peran Anda atau mengeluarkan Anda setelah itu.",
      ),
    ).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Batal" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(writeRequests()).toEqual([]);
  });

  it("moves the own membership to staff and reads the page's rights again", async () => {
    answerOwnRole(() => jsonResponse(200, { updated: true }));

    await confirmStepDown();

    await waitFor(() => expect(refreshPage).toHaveBeenCalledTimes(1));
    const { url, init } = onlyWriteRequest();
    expect(url).toBe(OWN_ROLE_URL);
    expect(JSON.parse(String(init?.body))).toEqual({ role: "institution_staff" });
  });

  it("shows the refusal when no other acting owner remains, and keeps the rights", async () => {
    answerOwnRole(() =>
      jsonResponse(409, { error: { code: "member_last_acting_owner", message: "x" } }),
    );

    await confirmStepDown();

    expect(
      await screen.findByText(
        "Tunjuk pemilik lain terlebih dahulu. Jika tidak bisa, hubungi tim Lombakita.",
      ),
    ).toBeTruthy();
    expect(refreshPage).not.toHaveBeenCalled();
  });
});

describe("the paging of the team page", () => {
  const membersOf = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...MEMBERS[1]!,
      membershipId: `mem_${index + 1}`,
      userId: `user_${index + 1}`,
      name: `Anggota ${index + 1}`,
      email: `anggota${index + 1}@contoh.id`,
    }));

  const invitationsOf = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...INVITATIONS[0]!,
      id: `inv_${index + 1}`,
      invitedEmail: `undangan${index + 1}@contoh.id`,
    }));

  const mountWith = async (memberCount: number, invitationCount: number) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input) === MEMBERS_URL
          ? jsonResponse(200, { members: membersOf(memberCount) })
          : jsonResponse(200, { invitations: invitationsOf(invitationCount) }),
      ),
    );
    render(
      <UIPrimitivesProvider>
        <InstitutionTeamShell
          institutionSlug="academy"
          actorUserId="user_owner"
          institutionName="Akademi Lama"
          logoUrl={null}
          actorIsOwner
        />
      </UIPrimitivesProvider>,
    );
    await waitFor(() => expect(screen.queryByLabelText("Memuat anggota")).toBeNull());
    await waitFor(() => expect(screen.queryByLabelText("Memuat undangan")).toBeNull());
  };

  it("shows 10 of 11 members and 10 of 11 invitations, each with its paging label", async () => {
    await mountWith(11, 11);

    expect(screen.getByText("Anggota 10")).toBeTruthy();
    expect(screen.queryByText("Anggota 11")).toBeNull();
    expect(screen.getByText("undangan10@contoh.id")).toBeTruthy();
    expect(screen.queryByText("undangan11@contoh.id")).toBeNull();
    expect(screen.getByRole("navigation", { name: "Halaman anggota" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Halaman undangan" })).toBeTruthy();
  });

  it("shows no paging when there are no members and no invitations", async () => {
    await mountWith(0, 0);

    expect(screen.queryByRole("navigation", { name: "Halaman anggota" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Halaman undangan" })).toBeNull();
    expect(screen.queryByText(/ dari /)).toBeNull();
  });
});

const sendInvitationToRudi = async () => {
  fireEvent.change(screen.getByPlaceholderText("Username atau Email"), {
    target: { value: "rudi@contoh.example" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Undang" }));
};

const makeStaffAMember = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Ubah peran Dina Kusuma" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Jadikan anggota" }));
};

const removeStaffMember = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Hapus anggota Dina Kusuma" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Hapus anggota" }));
};

const cancelPendingInvitation = async () => {
  const dialog = await pressInviteTrash();
  fireEvent.click(within(dialog).getByRole("button", { name: "Batalkan undangan" }));
};

describe("the account a write of the team page is sent for", () => {
  it("sends every write with the account the page was drawn for", async () => {
    await renderTeamPageAsOwner();

    await sendInvitationToRudi();
    await screen.findByText("Undangan berhasil dikirim.");
    await makeStaffAMember();
    await screen.findByText("Peran berhasil diperbarui.");
    await removeStaffMember();
    await screen.findByText("Anggota berhasil dihapus.");
    await cancelPendingInvitation();
    await screen.findByText("Undangan dibatalkan.");

    const accounts = writeRequests().map(([, init]) =>
      new Headers(init?.headers).get("X-Expected-User-Id"),
    );
    expect(accounts).toEqual(["user_owner", "user_owner", "user_owner", "user_owner"]);
  });
});

describe.each([
  { write: "the invitation", send: sendInvitationToRudi, isShownInPopUp: false },
  { write: "the role change", send: makeStaffAMember, isShownInPopUp: false },
  { write: "the removal", send: removeStaffMember, isShownInPopUp: true },
  { write: "the cancel", send: cancelPendingInvitation, isShownInPopUp: true },
])("$write refused for another account", ({ send, isShownInPopUp }) => {
  it("says that the account changed", async () => {
    const refusal = () =>
      jsonResponse(409, { error: { code: "session_user_mismatch", message: "x" } });
    inviteAnswer = refusal;
    roleAnswer = refusal;
    removeAnswer = refusal;
    cancelAnswer = refusal;
    await renderTeamPageAsOwner();

    await send();

    const sentence = await screen.findByText(
      "Sesi telah berubah ke akun lain. Muat ulang halaman dan coba lagi.",
    );
    const isInPopUp = sentence.closest('[role="alertdialog"]') !== null;
    expect(isInPopUp).toBe(isShownInPopUp);
  });
});

describe("the connected apps on the team page", () => {
  const NOTE =
    "Aplikasi yang terhubung dapat membaca lomba institusi ini dan nama pesertanya, dan dengan " +
    "izin orangnya juga membuat dan mengubah draf, selama orangnya menjadi pemilik atau staf di sini.";

  it("names the app under its person and says what it can read", async () => {
    listedMembers = [MEMBERS[0]!, { ...MEMBERS[1]!, connectedApps: ["Claude"] }];

    await renderTeamPageAsOwner();

    const line = screen.getByText("Claude terhubung");
    expect(line.classList.contains("record-meta")).toBe(true);
    expect(line.closest("tr")!.textContent).toContain("Dina Kusuma");
    expect(screen.getByText(NOTE).closest(".section-heading")).not.toBeNull();
    expect(screen.getAllByText("Claude terhubung")).toHaveLength(1);
  });

  it("shows no line and no sentence when nobody has a connected app", async () => {
    await renderTeamPageAsOwner();

    await screen.findByText("Dina Kusuma");
    expect(screen.queryByText(/terhubung/)).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("shows no line and no sentence to a person who is not an owner", async () => {
    listedMembers = [MEMBERS[0]!, { ...MEMBERS[1]!, connectedApps: ["Claude"] }];

    render(
      <UIPrimitivesProvider>
        <InstitutionTeamShell
          institutionSlug="academy"
          actorUserId="user_staff"
          institutionName="Akademi Lama"
          logoUrl={null}
          actorIsOwner={false}
        />
      </UIPrimitivesProvider>,
    );

    await screen.findByText("Dina Kusuma");
    expect(screen.queryByText(/terhubung/)).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});

describe("a member list that could not be loaded", () => {
  const FAILED_TITLE = "Daftar anggota belum dapat dimuat";

  // Each read of the members takes the next answer, and the last answer stays.
  const answerMemberReads = (...answers: (() => Response)[]) => {
    let reads = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const isMemberRead = String(input) === MEMBERS_URL && !init?.method;
      if (!isMemberRead) return answerByUrlAndMethod(input, init);
      const answer = answers[Math.min(reads, answers.length - 1)]!;
      reads += 1;
      return answer();
    });
  };

  const serverError = () => jsonResponse(500, { error: { code: "internal", message: "x" } });
  const droppedConnection = (): Response => {
    throw new TypeError("Failed to fetch");
  };
  const listOfMembers = () => jsonResponse(200, { members: MEMBERS });
  const refusal = (status: number, code: string) => () =>
    jsonResponse(status, { error: { code, message: "x" } });

  afterEach(() => {
    fetchMock.mockImplementation(answerByUrlAndMethod);
  });

  it.each([
    ["401", refusal(401, "unauthenticated")],
    ["403", refusal(403, "forbidden")],
  ])("reads the page's rights again, once, when the read answers %s", async (_, answer) => {
    answerMemberReads(answer);

    await renderTeamPageAsOwner();

    await screen.findByText(FAILED_TITLE);
    expect(refreshPage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["answers 500", serverError],
    ["throws", droppedConnection],
  ])("says so, and not that the team is empty, when the read %s", async (_, failure) => {
    answerMemberReads(failure);

    await renderTeamPageAsOwner();

    const title = await screen.findByText(FAILED_TITLE);
    const state = title.closest(".empty-state")!;
    expect(state.getAttribute("data-kind")).toBe("not-found");
    expect(state.getAttribute("data-size")).toBe("compact");
    expect(screen.getByText("Muat ulang untuk mencoba lagi.")).toBeTruthy();
    expect(screen.queryByText("Belum ada anggota aktif")).toBeNull();
    expect(screen.queryByLabelText("Memuat anggota")).toBeNull();
    expect(refreshPage).not.toHaveBeenCalled();
  });

  it("loads the list on Muat ulang, and shows that it is loading", async () => {
    answerMemberReads(serverError, listOfMembers);
    await renderTeamPageAsOwner();

    fireEvent.click(await screen.findByRole("button", { name: "Muat ulang" }));

    expect(screen.getByLabelText("Memuat anggota")).toBeTruthy();
    expect(await screen.findByText("Dina Kusuma")).toBeTruthy();
    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
  });

  it("keeps the list on screen when the read after a change of a role fails", async () => {
    answerMemberReads(listOfMembers, serverError);
    await renderTeamPageAsOwner();

    await makeStaffAMember();
    await screen.findByText("Peran berhasil diperbarui.");

    await waitFor(() => expect(screen.queryByLabelText("Memuat anggota")).toBeNull());
    expect(screen.getByText("Dina Kusuma")).toBeTruthy();
    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
  });

  it("still says that the team is empty when the list was read and holds nobody", async () => {
    listedMembers = [];

    await renderTeamPageAsOwner();

    expect(await screen.findByText("Belum ada anggota aktif")).toBeTruthy();
    expect(screen.queryByText(FAILED_TITLE)).toBeNull();
  });
});
