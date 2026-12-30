// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  CONNECTED_APP_UNUSED_LAPSE_MS,
  judgeConnectedAppGrant,
  type ConnectedAppAccount,
  type ConnectedAppGrantState,
} from "@/server/connected-apps/connected-app-live-check";

const HOUR_MS = 60 * 60 * 1000;

const ago = (milliseconds: number): Date => new Date(Date.now() - milliseconds);

const grantOf = (values: Partial<ConnectedAppGrantState> = {}): ConnectedAppGrantState => ({
  userId: "user-id",
  sessionSignedInAt: ago(2 * HOUR_MS),
  createdAt: ago(2 * HOUR_MS),
  lastUsedAt: null,
  endedAt: null,
  ...values,
});

const accountOf = (values: Partial<ConnectedAppAccount> = {}): ConnectedAppAccount => ({
  role: "candidate",
  suspendedAt: null,
  sessionsInvalidBefore: null,
  ...values,
});

describe("judgeConnectedAppGrant", () => {
  it.each([
    ["the grant has ended", grantOf({ endedAt: ago(HOUR_MS) }), accountOf()],
    [
      "the grant was unused for 30 days",
      grantOf({ createdAt: ago(CONNECTED_APP_UNUSED_LAPSE_MS) }),
      accountOf(),
    ],
    ["there is no account", grantOf(), null],
    ["the account is suspended", grantOf(), accountOf({ suspendedAt: ago(HOUR_MS) })],
    ["the account has a staff role", grantOf(), accountOf({ role: "platform_ops" })],
    ["the sign-in was revoked", grantOf(), accountOf({ sessionsInvalidBefore: ago(HOUR_MS) })],
  ])("gives not_live when %s", (_case, grant, account) => {
    expect(judgeConnectedAppGrant(grant, account)).toBe("not_live");
  });

  it("gives live when none of these holds", () => {
    expect(judgeConnectedAppGrant(grantOf(), accountOf())).toBe("live");
  });
});
