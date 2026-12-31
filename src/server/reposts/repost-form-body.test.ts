// @vitest-environment node

// The four routes that take the body of the repost form. Each route and its check run for real, the
// services are mocked, and each body is the one the form builds.

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const repost = {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "lomba-contoh",
    status: "draft",
    publishedAt: null,
    takenDownAt: null,
  };
  return {
    createStaffRepostDraft: vi.fn(async () => repost),
    updateRepost: vi.fn(async () => repost),
    createManualRepostDraft: vi.fn(async () => repost),
    updateManualRepost: vi.fn(async () => repost),
  };
});

vi.mock("@/server/auth/session", () => ({
  requireSessionRole: async () => ({ user: { id: "user-1", role: "platform_ops" } }),
}));
vi.mock("@/server/reposts/repost-staff-service", () => ({
  createStaffRepostDraft: mocks.createStaffRepostDraft,
  updateRepost: mocks.updateRepost,
  deleteStaffRepostDraft: vi.fn(),
}));
vi.mock("@/server/reposts/repost-manual-service", () => ({
  createManualRepostDraft: mocks.createManualRepostDraft,
  updateManualRepost: mocks.updateManualRepost,
  deleteManualRepostDraft: vi.fn(),
}));

import { PATCH as staffSave } from "@/app/api/platform-ops/reposts/[competitionId]/route";
import { POST as staffCreate } from "@/app/api/platform-ops/reposts/route";
import { PATCH as posterSave } from "@/app/api/v1/reposts/[competitionId]/route";
import { POST as posterCreate } from "@/app/api/v1/reposts/route";
import {
  EMPTY_REPOST_FORM_VALUES,
  emptyRepostCabang,
  toRepostRequestBody,
} from "@/components/reposts/repost-form-values";

const COMPETITION_ID = "11111111-1111-4111-8111-111111111111";
const params = { params: Promise.resolve({ competitionId: COMPETITION_ID }) };

const requestOf = (body: unknown) =>
  new Request("http://localhost/api/reposts", {
    method: "POST",
    headers: { "X-Expected-User-Id": "user-1" },
    body: JSON.stringify(body),
  });

const ROUTES = [
  {
    name: "the staff first save",
    call: (body: unknown) => staffCreate(requestOf(body)),
    save: mocks.createStaffRepostDraft,
    status: 201,
  },
  {
    name: "the staff save",
    call: (body: unknown) => staffSave(requestOf(body), params),
    save: mocks.updateRepost,
    status: 200,
  },
  {
    name: "the poster first save",
    call: (body: unknown) => posterCreate(requestOf(body)),
    save: mocks.createManualRepostDraft,
    status: 201,
  },
  {
    name: "the poster save",
    call: (body: unknown) => posterSave(requestOf(body), params),
    save: mocks.updateManualRepost,
    status: 200,
  },
];

const bodyOfTheForm = () =>
  toRepostRequestBody({
    ...EMPTY_REPOST_FORM_VALUES,
    title: "Lomba Contoh",
    categories: [
      {
        ...emptyRepostCabang("Poster"),
        feeState: "stated",
        feeBasis: "per_person",
        feeWaves: [{ name: "", amount: "50000", endsOn: "", untilClose: true }],
      },
    ],
  });

const bodyWithoutStages = () => {
  const { stages, ...body } = bodyOfTheForm();
  expect(stages).toEqual([]);
  return body;
};

const bodyWithoutPriceNames = () => {
  const body = bodyOfTheForm();
  return {
    ...body,
    categories: body.categories.map((cabang) => ({
      ...cabang,
      feeWaves: cabang.feeWaves.map(({ amount, endsOn }) => ({ amount, endsOn })),
    })),
  };
};

const OLD_BODIES = [
  { name: "cabang and no stages key", bodyOf: bodyWithoutStages },
  { name: "a price row without the key name", bodyOf: bodyWithoutPriceNames },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a body of an old repost page", () => {
  describe.each(ROUTES)("$name", ({ call, save, status }) => {
    it.each(OLD_BODIES)("is refused when it holds $name", async ({ bodyOf }) => {
      const response = await call(bodyOf());

      expect(await response.json()).toMatchObject({
        error: { code: "repost_page_outdated" },
      });
      expect(response.status).toBe(400);
      expect(save).not.toHaveBeenCalled();
    });

    it("lets the body of the form through", async () => {
      const response = await call(bodyOfTheForm());

      expect(response.status).toBe(status);
      expect(save).toHaveBeenCalledTimes(1);
    });
  });
});
