// @vitest-environment node

// The repost form pages of a poster and of staff. Each page runs for real with its guard, and only
// the services it reads are doubles. The returned element tree is read and never rendered, so a
// prop that a client component cannot receive from a server page is found here.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { getRedirectError } from "next/dist/client/components/redirect";
import { RepostForm } from "@/components/reposts/repost-form";
import { RepostLockedNotice } from "@/components/reposts/repost-locked-notice";
import { Feedback, FormPageSkeleton, PageHeader } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";
import { RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  roleGuard: vi.fn(),
  assertAccountMayActOnReposts: vi.fn(),
  listPostAsWorkspaces: vi.fn(),
  getManualRepostDetail: vi.fn(),
  getStaffRepostDetail: vi.fn(),
}));

vi.mock("@/server/auth/session", () => ({ getCurrentSession: mocks.session }));
vi.mock("next/navigation", () => ({
  redirect: (path: string): never => {
    throw getRedirectError(path, "replace");
  },
  notFound: (): never => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/server/auth/page-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/auth/page-guard")>()),
  requireRolePage: mocks.roleGuard,
}));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/server/reposts/repost-manual-mutation", () => ({
  assertAccountMayActOnReposts: mocks.assertAccountMayActOnReposts,
}));
vi.mock("@/server/reposts/repost-manual-service", () => ({
  listPostAsWorkspaces: mocks.listPostAsWorkspaces,
  getManualRepostDetail: mocks.getManualRepostDetail,
}));
vi.mock("@/server/reposts/repost-staff-service", () => ({
  getStaffRepostDetail: mocks.getStaffRepostDetail,
}));

import NewRepostPage from "./baru/page";
import EditManualRepostPage from "./[competitionId]/page";
import OldNewStaffRepostPage from "../admin/reposts/baru/page";
import EditStaffRepostPage from "../admin/reposts/[competitionId]/page";
import NewRepostLoading from "./baru/loading";
import EditPosterLoading from "./[competitionId]/loading";
import EditStaffLoading from "../admin/reposts/[competitionId]/loading";

const COMPETITION_ID = "11111111-1111-4111-8111-111111111111";
const POSTER_ID = "poster-1";
const WORKSPACE_NAME = "Himpunan Mahasiswa Informatika";
const NOT_CONFIRMED_MESSAGE = "Konfirmasi email Anda dulu sebelum menambahkan lomba.";
const CLAIMED_MESSAGE = "Repost ini sudah diklaim penyelenggara dan tidak bisa diubah dari sini.";
const TAKEN_DOWN_MESSAGE = "Repost ini sudah diturunkan dan tidak bisa diubah.";

const collectElements = (node: ReactNode, found: ReactElement[] = []): ReactElement[] => {
  if (Array.isArray(node)) {
    node.forEach((child) => collectElements(child, found));
    return found;
  }
  if (!isValidElement(node)) return found;
  found.push(node);
  collectElements((node.props as { children?: ReactNode }).children, found);
  return found;
};

const elementsOfType = (tree: ReactNode, type: unknown): ReactElement[] =>
  collectElements(tree).filter((element) => element.type === type);

const containsFunction = (value: unknown): boolean => {
  if (typeof value === "function") return true;
  if (Array.isArray(value)) return value.some(containsFunction);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).some(containsFunction);
  }
  return false;
};

const formPropsOf = (tree: ReactNode): Record<string, unknown> => {
  const [form] = elementsOfType(tree, RepostForm);
  if (!form) throw new Error("The page holds no RepostForm");
  return form.props as Record<string, unknown>;
};

const repostRow = (patch: Partial<RepostRow> = {}): RepostRow =>
  ({
    id: COMPETITION_ID,
    title: "Lomba Uji Poster",
    status: "draft",
    organizerDisplayName: null,
    organizerWebsiteUrl: null,
    originalPostUrl: null,
    sourcePlatform: null,
    sourcePlatformOther: null,
    sourceAccount: null,
    sourceTakenOn: null,
    registrationUrl: null,
    guidebookUrl: null,
    registrationStartAt: null,
    eventStartAt: null,
    eventEndAt: null,
    resultAnnouncementAt: null,
    location: null,
    locationCity: null,
    description: null,
    takenDownAt: null,
    claimedAt: null,
    ...patch,
  }) as unknown as RepostRow;

const manualDetail = (patch: Partial<RepostRow> = {}, isHouseWorkspace = true) => ({
  repost: repostRow(patch),
  categories: [],
  contacts: [],
  images: [],
  guidebookFiles: [],
  guidebooks: [],
  stages: [],
  workspaceDisplayName: WORKSPACE_NAME,
  isHouseWorkspace,
  isWorkspaceSuspended: false,
  workerReview: null,
});

const newPageParams = (cameFrom?: string) => ({
  searchParams: Promise.resolve(cameFrom === undefined ? {} : { dari: cameFrom }),
});

const titleOf = (tree: ReactNode): unknown => {
  const [header] = elementsOfType(tree, PageHeader);
  return (header?.props as { title?: unknown } | undefined)?.title;
};

const signInAsPlatformStaff = () => {
  mocks.session.mockResolvedValue({
    user: { id: "staff-1", role: "platform_ops", verifiedRoles: ["platform_ops"] },
  });
};

const editPageParams = (competitionId = COMPETITION_ID) => ({
  params: Promise.resolve({ competitionId }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: POSTER_ID, role: "candidate" } });
  mocks.assertAccountMayActOnReposts.mockResolvedValue(undefined);
  mocks.listPostAsWorkspaces.mockResolvedValue([
    { institutionId: "workspace-1", displayName: WORKSPACE_NAME },
  ]);
  mocks.roleGuard.mockResolvedValue({ user: { id: "staff-1", role: "platform_ops" } });
});

describe("the new repost page for a poster", () => {
  it("sends a signed-out visitor to sign-in with that page as the callback", async () => {
    mocks.session.mockResolvedValue(null);

    await expect(NewRepostPage(newPageParams())).rejects.toMatchObject({
      digest: expect.stringContaining("/auth/login?callbackUrl=%2Frepost%2Fbaru"),
    });
    expect(mocks.assertAccountMayActOnReposts).not.toHaveBeenCalled();
  });

  it("shows the refusal message and no form to an account with an unconfirmed email", async () => {
    mocks.assertAccountMayActOnReposts.mockRejectedValue(
      new RepostError("repost_email_not_confirmed", 403, NOT_CONFIRMED_MESSAGE),
    );

    const tree = await NewRepostPage(newPageParams());

    expect(titleOf(tree)).toBe("Repost baru");
    const [feedback] = elementsOfType(tree, Feedback);
    expect(feedback?.props).toMatchObject({ tone: "warning", children: NOT_CONFIRMED_MESSAGE });
    expect(elementsOfType(tree, RepostForm)).toHaveLength(0);
    const links = collectElements(tree).filter(
      (element) => (element.props as { href?: string }).href === "/competitions",
    );
    expect(links).toHaveLength(1);
  });

  it("renders a RepostForm for the poster whose props hold no function", async () => {
    const tree = await NewRepostPage(newPageParams());

    expect(titleOf(tree)).toBeUndefined();
    const props = formPropsOf(tree);
    expect(props.heading).toBe("Repost baru");
    expect(containsFunction(props)).toBe(false);
    expect(props).toMatchObject({
      competitionId: null,
      status: "new",
      apiBasePath: "/api/v1/reposts",
      listHref: "/repost",
      editHrefBase: "/repost",
      poster: {
        expectedUserId: POSTER_ID,
        postAsOptions: [{ institutionId: "workspace-1", displayName: WORKSPACE_NAME }],
        lockedOrganizerName: null,
      },
    });
    expect(mocks.roleGuard).not.toHaveBeenCalled();
  });

  it.each(["finance_ops", "reviewer_or_judge"])(
    "saves the repost of a %s account as its own, since the staff address takes platform staff only",
    async (role) => {
      mocks.session.mockResolvedValue({ user: { id: POSTER_ID, role, verifiedRoles: [role] } });

      const tree = await NewRepostPage(newPageParams());

      expect(formPropsOf(tree)).toMatchObject({
        apiBasePath: "/api/v1/reposts",
        poster: { expectedUserId: POSTER_ID },
      });
      expect(mocks.roleGuard).not.toHaveBeenCalled();
    },
  );

  it("goes back to the chooser, or to Repost saya when it was opened from that list", async () => {
    const fromChooser = formPropsOf(await NewRepostPage(newPageParams()));
    const fromList = formPropsOf(await NewRepostPage(newPageParams("daftar")));
    const fromElsewhere = formPropsOf(await NewRepostPage(newPageParams("https://evil.example")));

    expect(fromChooser.back).toEqual({ href: "/tambah-lomba", label: "Kembali ke Tambah lomba" });
    expect(fromList.back).toEqual({ href: "/repost", label: "Kembali ke daftar repost" });
    expect(fromElsewhere.back).toEqual(fromChooser.back);
  });
});

describe("the new repost page for platform staff", () => {
  beforeEach(signInAsPlatformStaff);

  it("renders the same form saving through the staff address, with no poster", async () => {
    const tree = await NewRepostPage(newPageParams());

    expect(titleOf(tree)).toBeUndefined();
    const props = formPropsOf(tree);
    expect(props.heading).toBe("Repost baru");
    expect(containsFunction(props)).toBe(false);
    expect(props).toMatchObject({
      competitionId: null,
      status: "new",
      apiBasePath: "/api/platform-ops/reposts",
      listHref: "/admin/reposts",
      editHrefBase: "/admin/reposts",
    });
    expect(props.poster ?? null).toBeNull();
  });

  it("runs the staff page guard for that page, and asks nothing about a poster", async () => {
    await NewRepostPage(newPageParams());

    expect(mocks.roleGuard).toHaveBeenCalledWith("platform_ops", { callbackPath: "/repost/baru" });
    expect(mocks.assertAccountMayActOnReposts).not.toHaveBeenCalled();
    expect(mocks.listPostAsWorkspaces).not.toHaveBeenCalled();
  });

  it("shows no form when the staff page guard turns the account away", async () => {
    mocks.roleGuard.mockRejectedValue(new Error("NEXT_REDIRECT to the second sign-in step"));

    await expect(NewRepostPage(newPageParams())).rejects.toThrow("NEXT_REDIRECT");
  });

  it("goes back to the chooser, or to the staff list when it was opened from that list", async () => {
    const fromChooser = formPropsOf(await NewRepostPage(newPageParams()));
    const fromList = formPropsOf(await NewRepostPage(newPageParams("daftar")));

    expect(fromChooser.back).toEqual({ href: "/tambah-lomba", label: "Kembali ke Tambah lomba" });
    expect(fromList.back).toEqual({ href: "/admin/reposts", label: "Kembali ke daftar repost" });
  });
});

describe("the old staff address of the new repost form", () => {
  it("forwards platform staff to the one form, as opened from the staff list", async () => {
    await expect(OldNewStaffRepostPage()).rejects.toMatchObject({
      digest: expect.stringContaining("/repost/baru?dari=daftar"),
    });
    expect(mocks.roleGuard).toHaveBeenCalledWith("platform_ops", {
      callbackPath: "/admin/reposts/baru",
    });
  });

  it("forwards nobody the staff page guard turns away", async () => {
    mocks.roleGuard.mockRejectedValue(new Error("turned away by the guard"));

    await expect(OldNewStaffRepostPage()).rejects.toThrow("turned away by the guard");
  });
});

describe("the edit poster page", () => {
  it("renders a RepostForm whose props hold no function", async () => {
    mocks.getManualRepostDetail.mockResolvedValue(manualDetail());

    const tree = await EditManualRepostPage(editPageParams());

    const props = formPropsOf(tree);
    expect(containsFunction(props)).toBe(false);
    expect(props).toMatchObject({
      competitionId: COMPETITION_ID,
      status: "draft",
      editHrefBase: "/repost",
      poster: { expectedUserId: POSTER_ID, lockedOrganizerName: null },
    });
    expect(mocks.getManualRepostDetail).toHaveBeenCalledWith(
      { userId: POSTER_ID, role: "candidate" },
      COMPETITION_ID,
    );
  });

  it("offers the draft's own poster the choice of who to post as, on the draft only", async () => {
    mocks.getManualRepostDetail.mockResolvedValue(
      manualDetail({ createdByUserId: POSTER_ID, institutionId: "workspace-1" }, false),
    );
    const ownDraft = formPropsOf(await EditManualRepostPage(editPageParams()));
    mocks.getManualRepostDetail.mockResolvedValue(
      manualDetail({ createdByUserId: "someone-else", institutionId: "workspace-1" }, false),
    );
    const othersDraft = formPropsOf(await EditManualRepostPage(editPageParams()));
    mocks.getManualRepostDetail.mockResolvedValue(
      manualDetail({ createdByUserId: POSTER_ID, status: "published" }),
    );
    const published = formPropsOf(await EditManualRepostPage(editPageParams()));

    expect(ownDraft.poster).toMatchObject({
      postAsOptions: [{ institutionId: "workspace-1", displayName: WORKSPACE_NAME }],
      postAsInstitutionId: "workspace-1",
    });
    expect(othersDraft.poster).toMatchObject({ postAsOptions: [] });
    expect(published.poster).toMatchObject({ postAsOptions: [], postAsInstitutionId: "" });
  });

  it("locks the organiser name to the workspace of a workspace post", async () => {
    mocks.getManualRepostDetail.mockResolvedValue(manualDetail({}, false));

    const tree = await EditManualRepostPage(editPageParams());

    expect(formPropsOf(tree)).toMatchObject({ poster: { lockedOrganizerName: WORKSPACE_NAME } });
  });

  it("sends a signed-out visitor to sign-in with that page as the callback", async () => {
    mocks.session.mockResolvedValue(null);

    await expect(EditManualRepostPage(editPageParams())).rejects.toMatchObject({
      digest: expect.stringContaining(`/auth/login?callbackUrl=%2Frepost%2F${COMPETITION_ID}`),
    });
  });

  it("is not found for an id that is not shaped as an id, before any read", async () => {
    await expect(EditManualRepostPage(editPageParams("not-an-id"))).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );
    expect(mocks.getManualRepostDetail).not.toHaveBeenCalled();
  });

  it("is not found when the reader may not edit the repost", async () => {
    mocks.getManualRepostDetail.mockRejectedValue(new RepostError("forbidden", 403, "x"));

    await expect(EditManualRepostPage(editPageParams())).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("is not found for a staff repost", async () => {
    mocks.getManualRepostDetail.mockRejectedValue(new RepostError("repost_not_found", 404, "x"));

    await expect(EditManualRepostPage(editPageParams())).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it.each([
    [
      "a claimed repost the service reads",
      () =>
        mocks.getManualRepostDetail.mockResolvedValue(
          manualDetail({ claimedAt: new Date("2026-12-01T00:00:00Z") }),
        ),
      CLAIMED_MESSAGE,
    ],
    [
      "a claim the service refuses with repost_claimed",
      () =>
        mocks.getManualRepostDetail.mockRejectedValue(new RepostError("repost_claimed", 409, "x")),
      CLAIMED_MESSAGE,
    ],
    [
      "a taken-down repost",
      () =>
        mocks.getManualRepostDetail.mockResolvedValue(
          manualDetail({ takenDownAt: new Date("2026-12-01T00:00:00Z") }),
        ),
      TAKEN_DOWN_MESSAGE,
    ],
  ])("shows the locked notice and no form for %s", async (_name, arrange, message) => {
    arrange();

    const tree = await EditManualRepostPage(editPageParams());

    const [notice] = elementsOfType(tree, RepostLockedNotice);
    expect(notice?.props).toMatchObject({ message, listHref: "/repost" });
    expect(elementsOfType(tree, RepostForm)).toHaveLength(0);
  });
});

describe("the poster form loading screens", () => {
  it("the new page shows the form skeleton under its own name", () => {
    const newPage = NewRepostLoading();

    expect(newPage.type).toBe(FormPageSkeleton);
    expect(newPage.props).toEqual({
      label: { id: "Memuat formulir repost", en: "Loading repost form" },
      fields: 8,
    });
  });

  it("the edit page shows the form skeleton the staff edit page shows", () => {
    const poster = EditPosterLoading();
    const staff = EditStaffLoading();

    expect(poster.type).toBe(FormPageSkeleton);
    expect(poster.props).toEqual({ ...staff.props, label: loadingNamePairOf("repost") });
    expect(staff.props.label).toEqual(loadingNamePairOf("repost"));
  });
});

describe("the staff edit page", () => {
  it("the edit page renders a RepostForm whose props hold no function", async () => {
    mocks.getStaffRepostDetail.mockResolvedValue(manualDetail());

    const tree = await EditStaffRepostPage(editPageParams());

    const props = formPropsOf(tree);
    expect(containsFunction(props)).toBe(false);
    expect(props).toMatchObject({ competitionId: COMPETITION_ID, editHrefBase: "/admin/reposts" });
    expect(props.poster ?? null).toBeNull();
  });
});
