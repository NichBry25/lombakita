// @vitest-environment node

// The claim page runs for real with its guard, and only the services it reads are doubles. The
// returned element tree is read and never rendered, so a prop that a client component cannot receive
// from a server page is found here.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { getRedirectError } from "next/dist/client/components/redirect";
import { RepostClaimForm } from "@/components/reposts/repost-claim-form";
import { Feedback } from "@/components/ui";
import { RepostError } from "@/server/reposts/repost-error";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  assertAccountMayActOnReposts: vi.fn(),
  readClaimPageState: vi.fn(),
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
vi.mock("@/server/db/client", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/config/site-url", () => ({
  absoluteSiteUrl: (path: string) => `https://lombakita.test${path}`,
}));
vi.mock("@/server/reposts/repost-manual-mutation", () => ({
  assertAccountMayActOnReposts: mocks.assertAccountMayActOnReposts,
}));
vi.mock("@/server/reposts/repost-claim-service", () => ({
  CLAIM_DOCUMENT_RULES: {
    maxDocuments: 3,
    maxBytes: 10 * 1024 * 1024,
    mimeTypes: ["application/pdf", "image/jpeg", "image/png"],
  },
  readClaimPageState: mocks.readClaimPageState,
}));

import RepostClaimPage from "./page";

const COMPETITION_ID = "11111111-1111-4111-8111-111111111111";
const CLAIMANT_ID = "claimant-1";
const NOT_CONFIRMED_MESSAGE = "Konfirmasi email kamu dulu sebelum menambahkan lomba.";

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

const pageParams = (competitionId = COMPETITION_ID) => ({
  params: Promise.resolve({ competitionId }),
});

const claimPageState = (patch: Record<string, unknown> = {}) => ({
  title: "Lomba Uji Klaim",
  organizerLine: "Himpunan Uji",
  sourcePlatform: "instagram",
  offersOrganizationEmail: true,
  offersInstagramBio: true,
  targets: [
    { institutionId: "workspace-1", displayName: "Himpunan Resmi", slug: "himpunan-resmi" },
  ],
  repostPath: "/competitions/lombakita/lomba-uji",
  openClaim: null,
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: CLAIMANT_ID, role: "candidate" } });
  mocks.assertAccountMayActOnReposts.mockResolvedValue(undefined);
  mocks.readClaimPageState.mockResolvedValue(claimPageState());
});

describe("the claim page", () => {
  it("sends a signed-out visitor to sign-in with the claim page as the callback", async () => {
    mocks.session.mockResolvedValue(null);

    await expect(RepostClaimPage(pageParams())).rejects.toMatchObject({
      digest: expect.stringContaining(`/auth/login?callbackUrl=%2Fklaim%2F${COMPETITION_ID}`),
    });
    expect(mocks.readClaimPageState).not.toHaveBeenCalled();
  });

  it("answers not found for an id that is not shaped as an id, before any read", async () => {
    await expect(RepostClaimPage(pageParams("not-an-id"))).rejects.toThrow("NEXT_NOT_FOUND");

    expect(mocks.assertAccountMayActOnReposts).not.toHaveBeenCalled();
    expect(mocks.readClaimPageState).not.toHaveBeenCalled();
  });

  it("answers not found for a workspace post, a hosted competition and a missing repost", async () => {
    const refusals: [string, number][] = [
      ["repost_not_claimable", 409],
      ["repost_not_hosted", 404],
      ["repost_not_found", 404],
    ];

    for (const [code, status] of refusals) {
      mocks.readClaimPageState.mockRejectedValue(
        new RepostError(code as never, status as never, "x"),
      );
      await expect(RepostClaimPage(pageParams())).rejects.toThrow("NEXT_NOT_FOUND");
    }
  });

  it("shows the refusal message and no form to an account with an unconfirmed email", async () => {
    mocks.assertAccountMayActOnReposts.mockRejectedValue(
      new RepostError("repost_email_not_confirmed", 403, NOT_CONFIRMED_MESSAGE),
    );

    const tree = await RepostClaimPage(pageParams());

    const [feedback] = elementsOfType(tree, Feedback);
    expect(feedback?.props).toMatchObject({ tone: "warning", children: NOT_CONFIRMED_MESSAGE });
    expect(elementsOfType(tree, RepostClaimForm)).toHaveLength(0);
    expect(mocks.readClaimPageState).not.toHaveBeenCalled();
  });

  it("renders the claim form with props that hold no function", async () => {
    const tree = await RepostClaimPage(pageParams());

    const [form] = elementsOfType(tree, RepostClaimForm);
    expect(form).toBeDefined();
    const props = form!.props as Record<string, unknown>;
    expect(containsFunction(props)).toBe(false);
    expect(props).toMatchObject({
      competitionId: COMPETITION_ID,
      expectedUserId: CLAIMANT_ID,
      repostPath: "/competitions/lombakita/lomba-uji",
      repostUrl: "https://lombakita.test/competitions/lombakita/lomba-uji",
      offersOrganizationEmail: true,
      offersInstagramBio: true,
      openClaim: null,
      targets: [
        {
          institutionId: "workspace-1",
          displayName: "Himpunan Resmi",
          workspaceUrl: "https://lombakita.test/institution/himpunan-resmi",
        },
      ],
      documentRules: { maxDocuments: 3, maxBytes: 10 * 1024 * 1024 },
    });
    expect(mocks.readClaimPageState).toHaveBeenCalledWith(CLAIMANT_ID, COMPETITION_ID);
  });

  it("hands an open claim to the form", async () => {
    mocks.readClaimPageState.mockResolvedValue(
      claimPageState({ openClaim: { id: "claim-9", status: "pending", documentCount: 2 } }),
    );

    const tree = await RepostClaimPage(pageParams());

    const [form] = elementsOfType(tree, RepostClaimForm);
    expect((form!.props as Record<string, unknown>).openClaim).toEqual({
      id: "claim-9",
      status: "pending",
      documentCount: 2,
    });
  });
});
