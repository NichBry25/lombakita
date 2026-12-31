// @vitest-environment node
//
// Step 6.5.1 — listUserInbox + countUnreadInboxItems unit tests.
//
// The project does not run live-DB integration tests, so behavioural filtering (tenant isolation,
// null-target exclusion, expiry exclusion) is proven two ways here: (1) the merge/sort/shape of the
// returned items given canned rows, and (2) by rendering the actual WHERE conditions the service
// hands to Drizzle and asserting they scope by user/target_user_id, status='pending', and
// expires_at > now. The live row-level behaviour is re-verified by the manual checklist at step 9.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Column, getTableName, is } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

vi.mock("@/server/runtime/assert-server-only", () => ({ assertServerOnly: vi.fn() }));
vi.mock("@/server/db/client", () => ({ getDb: vi.fn() }));

import { countUnreadInboxItems, listOpenTeamRequests, listUserInbox } from "./inbox-service";

const dialect = new PgDialect();
const render = (cond: unknown) => dialect.sqlToQuery(cond as never);

// Chain mock: each select() shifts the next canned result set and records the WHERE condition it is
// given. The chain is thenable (so a query terminated by .where() resolves) and also resolves on
// .limit().
function makeInboxDb(resultQueue: unknown[][], whereSink: unknown[]) {
  let i = 0;
  const select = () => {
    const rows = resultQueue[i++] ?? [];
    const chain: Record<string, unknown> = {
      from: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      where: (cond: unknown) => {
        whereSink.push(cond);
        return chain;
      },
      orderBy: () => chain,
      limit: () => Promise.resolve(rows),
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
        Promise.resolve(rows).then(resolve, reject),
    };
    return chain;
  };
  return { select } as never;
}

const notifRow = (overrides: Record<string, unknown> = {}) => ({
  id: "n1",
  type: "registration_confirmed",
  title: "Pendaftaran dikonfirmasi",
  body: "Pendaftaran Anda telah dikonfirmasi.",
  readAt: null,
  createdAt: new Date("2026-06-01T00:00:00.000Z"),
  openRegistrationId: null,
  ...overrides,
});

const instRow = (overrides: Record<string, unknown> = {}) => ({
  id: "i1",
  institutionName: "Universitas Contoh",
  invitedRole: "institution_staff",
  expiresAt: new Date("2026-07-01T00:00:00.000Z"),
  createdAt: new Date("2026-06-02T00:00:00.000Z"),
  ...overrides,
});

const teamRow = (overrides: Record<string, unknown> = {}) => ({
  id: "t1",
  teamName: "Tim Hebat",
  competitionTitle: "Hackathon 2026",
  expiresAt: new Date("2026-07-01T00:00:00.000Z"),
  createdAt: new Date("2026-05-30T00:00:00.000Z"),
  ...overrides,
});

const offerRow = (overrides: Record<string, unknown> = {}) => ({
  id: "o1",
  captainName: "Andi",
  teamName: "Tim Hebat",
  competitionTitle: "Hackathon 2026",
  createdAt: new Date("2026-06-03T00:00:00.000Z"),
  ...overrides,
});

describe("a captain offer in the inbox", () => {
  afterEach(() => vi.clearAllMocks());

  it("surfaces an open offer as a typed item, newest first", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[notifRow()], [], [], [offerRow()]], whereSink);

    const items = await listUserInbox("user_1", db);

    expect(items.map((item) => item.kind)).toEqual(["captain_offer", "notification"]);
    expect(items[0]).toMatchObject({
      kind: "captain_offer",
      id: "o1",
      captainName: "Andi",
      teamName: "Tim Hebat",
      competitionTitle: "Hackathon 2026",
    });
  });

  it("asks only for an offer made to the user that is open and not past the close", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[], [], [], []], whereSink);

    await listUserInbox("user_1", db);

    const offerCondition = render(whereSink[3]);
    expect(offerCondition.sql).toContain('"to_user_id"');
    expect(offerCondition.params).toContain("user_1");
    expect(offerCondition.params).toContain("open");
    expect(offerCondition.sql).toMatch(/"team_cabang"\."registration_end_at"\s*>/);
    expect(offerCondition.sql).toContain('"captain_id"');
  });

  it("counts an open offer as it counts an open team invitation", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb(
      [[{ value: 0 }], [{ value: 0 }], [{ value: 1 }], [{ value: 1 }]],
      whereSink,
    );

    expect(await countUnreadInboxItems("user_1", db)).toBe(2);
  });
});

describe("listUserInbox", () => {
  afterEach(() => vi.clearAllMocks());

  it("returns the user's own notifications with the notification discriminant", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[notifRow()], [], []], whereSink);

    const items = await listUserInbox("user_1", db);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "notification",
      id: "n1",
      title: "Pendaftaran dikonfirmasi",
      readAt: null,
    });
  });

  it("scopes the notification query by the requesting user (tenant isolation)", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[], [], []], whereSink);

    await listUserInbox("user_1", db);

    // First WHERE is the notifications query — it must bind user_1 on user_id, so another user's
    // rows can never be returned.
    const notifCond = render(whereSink[0]);
    expect(notifCond.sql).toContain('"user_id"');
    expect(notifCond.params).toContain("user_1");
  });

  it("surfaces pending invitations resolved by target_user_id (not invited_email) and excludes expired", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[], [instRow()], [teamRow()]], whereSink);

    const items = await listUserInbox("user_1", db);

    expect(items.map((x) => x.kind).sort()).toEqual(["institution_invite", "team_invite"]);

    // Institution-invite WHERE (2nd) and team-invite WHERE (3rd): both query by target_user_id,
    // require status='pending', and require expires_at > now. target_user_id equality inherently
    // excludes NULL targets; the expires_at predicate excludes expired invitations.
    for (const cond of [render(whereSink[1]), render(whereSink[2])]) {
      expect(cond.sql).toContain('"target_user_id"');
      expect(cond.sql).not.toContain('"invited_email"');
      expect(cond.params).toContain("user_1");
      expect(cond.params).toContain("pending");
      expect(cond.sql).toMatch(/"expires_at"\s*>/);
    }
  });

  it("merges all three sources sorted by createdAt descending", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[notifRow()], [instRow()], [teamRow()]], whereSink);

    const items = await listUserInbox("user_1", db);

    // i1 (06-02) > n1 (06-01) > t1 (05-30)
    expect(items.map((x) => x.id)).toEqual(["i1", "n1", "t1"]);
  });
});

describe("the address of an inbox notice", () => {
  afterEach(() => vi.clearAllMocks());

  const linkHrefOfOnly = async (row: Record<string, unknown>) => {
    const db = makeInboxDb([[row], [], [], []], []);
    const [item] = await listUserInbox("user_1", db);
    return item && item.kind === "notification" ? item.linkHref : undefined;
  };

  it.each(["payment_outcome", "participant_removal_undone"])(
    "gives a notice the address of a registration the read says the recipient can open (%s)",
    async (type) => {
      const linkHref = await linkHrefOfOnly(notifRow({ type, openRegistrationId: "reg_1" }));

      expect(linkHref).toBe("/candidate-dashboard/registrations/reg_1");
    },
  );

  it.each([
    "registration_document_requested",
    "registration_documents_requested",
    "registration_document_reviewed",
  ])("gives a document notice the Pembayaran dan dokumen tab (%s)", async (type) => {
    const linkHref = await linkHrefOfOnly(notifRow({ type, openRegistrationId: "reg_1" }));

    expect(linkHref).toBe("/candidate-dashboard/registrations/reg_1?tab=pembayaran-dokumen");
  });

  it("gives no address to a notice the read says the recipient cannot open", async () => {
    const linkHref = await linkHrefOfOnly(
      notifRow({ type: "payment_outcome", openRegistrationId: null }),
    );

    expect(linkHref).toBeNull();
  });

  it("reads the same number of times for one linked notice and for three", async () => {
    const countSelectCalls = async (rows: Record<string, unknown>[]) => {
      const inner = makeInboxDb([rows, [], [], []], []) as unknown as { select: () => unknown };
      let selectCalls = 0;
      const db = {
        select: () => {
          selectCalls += 1;
          return inner.select();
        },
      } as never;
      await listUserInbox("user_1", db);
      return selectCalls;
    };
    const linked = (id: string) =>
      notifRow({ id, type: "payment_outcome", openRegistrationId: `reg_${id}` });

    const oneNotice = await countSelectCalls([linked("a")]);
    const threeNotices = await countSelectCalls([linked("a"), linked("b"), linked("c")]);

    expect(threeNotices).toBe(oneNotice);
  });
});

describe("countUnreadInboxItems", () => {
  afterEach(() => vi.clearAllMocks());

  it("sums unread notifications plus pending invitations", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[{ value: 2 }], [{ value: 1 }], [{ value: 1 }]], whereSink);

    const total = await countUnreadInboxItems("user_1", db);

    expect(total).toBe(4);
  });

  it("filters notifications to unread rows for the requesting user", async () => {
    const whereSink: unknown[] = [];
    const db = makeInboxDb([[{ value: 0 }], [{ value: 0 }], [{ value: 0 }]], whereSink);

    await countUnreadInboxItems("user_1", db);

    const unreadCond = render(whereSink[0]);
    expect(unreadCond.sql).toContain('"user_id"');
    expect(unreadCond.params).toContain("user_1");
    expect(unreadCond.sql).toMatch(/"read_at"\s+is null/i);
  });
});

// Every column the read selects and every table it reads or joins, as SQL text and table names.
const readOfOpenTeamRequests = async () => {
  const selected: unknown[] = [];
  const tables: unknown[] = [];
  const chain: Record<string, unknown> = {
    from: (table: unknown) => {
      tables.push(table);
      return chain;
    },
    innerJoin: (table: unknown) => {
      tables.push(table);
      return chain;
    },
    leftJoin: (table: unknown) => {
      tables.push(table);
      return chain;
    },
    where: () => chain,
    orderBy: () => chain,
    limit: () => Promise.resolve([]),
  };
  const select = (columns: Record<string, unknown>) => {
    selected.push(...Object.values(columns));
    return chain;
  };

  await listOpenTeamRequests("user_1", { select } as never);

  const columns = selected.map((column) =>
    is(column, Column) ? getTableName(column.table) : render(column).sql,
  );
  return { columns, tables: tables.map((table) => getTableName(table as never)) };
};

describe("listOpenTeamRequests", () => {
  it("selects no column of users", async () => {
    const { columns, tables } = await readOfOpenTeamRequests();

    expect(columns.length).toBeGreaterThan(0);
    for (const column of columns) expect(column).not.toMatch(/^users$|"users"/);
    expect(tables).not.toContain("users");
  });
});
