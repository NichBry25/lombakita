// @vitest-environment node

import { describe, expect, it } from "vitest";
import type { CompetitionPrizeInput } from "@/server/competitions/competition-prizes-core";
import {
  planPrizeCorrections,
  type StoredPrizeForCorrection,
} from "@/server/competitions/competition-prize-corrections";

const P1: StoredPrizeForCorrection = {
  id: "p1",
  rankLabel: "Juara 1",
  title: "Juara satu",
  description: "Piala.",
  cashAmount: "1000000.00",
  isCertificate: true,
};
const P2: StoredPrizeForCorrection = {
  id: "p2",
  rankLabel: "Juara 2",
  title: "Juara dua",
  description: null,
  cashAmount: "500000.00",
  isCertificate: false,
};
const P3: StoredPrizeForCorrection = {
  id: "p3",
  rankLabel: null,
  title: "Sertifikat",
  description: null,
  cashAmount: null,
  isCertificate: true,
};
const STORED = [P1, P2, P3];

const keep = (
  stored: StoredPrizeForCorrection,
  overrides: Partial<CompetitionPrizeInput> = {},
): CompetitionPrizeInput => ({
  id: stored.id,
  rankLabel: stored.rankLabel,
  title: stored.title,
  description: stored.description,
  cashAmount: stored.cashAmount,
  isCertificate: stored.isCertificate,
  ...overrides,
});

const keepAll = (): CompetitionPrizeInput[] => STORED.map((stored) => keep(stored));

const NEW_FOURTH: CompetitionPrizeInput = {
  rankLabel: "Juara 3",
  title: "Juara tiga",
  description: null,
  cashAmount: "250000.00",
  isCertificate: false,
};
const NEW_FIFTH: CompetitionPrizeInput = {
  rankLabel: null,
  title: "Hiburan",
  description: null,
  cashAmount: "50000.00",
  isCertificate: false,
};

describe("planPrizeCorrections", () => {
  it("plans nothing for an unchanged list", () => {
    expect(planPrizeCorrections(STORED, keepAll())).toEqual({ updates: [], additions: [] });
  });

  it("plans an update for a raised amount", () => {
    const requested = [keep(P1, { cashAmount: "1500000.00" }), keep(P2), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toEqual({
      updates: [{ id: "p1", title: "Juara satu", cashAmount: "1500000.00" }],
      additions: [],
    });
  });

  it("plans an update for a corrected title", () => {
    const requested = [keep(P1), keep(P2, { title: "Juara dua (revisi)" }), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toEqual({
      updates: [{ id: "p2", title: "Juara dua (revisi)", cashAmount: "500000.00" }],
      additions: [],
    });
  });

  it("compares amounts as numbers", () => {
    const small = { ...P2, cashAmount: "99.00" };
    const raised = planPrizeCorrections([small], [keep(small, { cashAmount: "100.00" })]);
    const lowered = planPrizeCorrections(
      [{ ...P2, cashAmount: "100.00" }],
      [keep(P2, { cashAmount: "99.99" })],
    );
    expect(raised).toEqual({
      updates: [{ id: "p2", title: "Juara dua", cashAmount: "100.00" }],
      additions: [],
    });
    expect(lowered).toBeNull();
  });

  it("lets a prize with no amount take one", () => {
    const taking = planPrizeCorrections(STORED, [
      keep(P1),
      keep(P2),
      keep(P3, { cashAmount: "100.00" }),
    ]);
    const staying = planPrizeCorrections(STORED, [
      keep(P1),
      keep(P2),
      keep(P3, { cashAmount: null }),
    ]);
    expect(taking).toEqual({
      updates: [{ id: "p3", title: "Sertifikat", cashAmount: "100.00" }],
      additions: [],
    });
    expect(staying).toEqual({ updates: [], additions: [] });
  });

  it("plans an addition for an entry with no id, in request order", () => {
    const requested = [...keepAll(), NEW_FOURTH, NEW_FIFTH];
    expect(planPrizeCorrections(STORED, requested)).toEqual({
      updates: [],
      additions: [NEW_FOURTH, NEW_FIFTH],
    });
  });

  it("accepts additions on an empty stored list", () => {
    expect(planPrizeCorrections([], [NEW_FOURTH])).toEqual({
      updates: [],
      additions: [NEW_FOURTH],
    });
  });

  it("refuses a lowered amount", () => {
    const requested = [keep(P1, { cashAmount: "900000.00" }), keep(P2), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toBeNull();
  });

  it("refuses an emptied amount of a prize that had one", () => {
    const requested = [keep(P1, { cashAmount: null }), keep(P2), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toBeNull();
  });

  it("refuses a certificate turned off", () => {
    const requested = [keep(P1, { isCertificate: false }), keep(P2), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toBeNull();
  });

  it("refuses a certificate turned on", () => {
    const requested = [keep(P1), keep(P2, { isCertificate: true }), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toBeNull();
  });

  it("refuses a changed rank label", () => {
    const requested = [keep(P1), keep(P2, { rankLabel: "Juara 9" }), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toBeNull();
  });

  it("refuses a changed description and a description given to a prize that had none", () => {
    const changed = [keep(P1, { description: "Piala besar." }), keep(P2), keep(P3)];
    const given = [keep(P1), keep(P2, { description: "Baru." }), keep(P3)];
    expect(planPrizeCorrections(STORED, changed)).toBeNull();
    expect(planPrizeCorrections(STORED, given)).toBeNull();
  });

  it("refuses a missing stored prize", () => {
    expect(planPrizeCorrections(STORED, [keep(P1), keep(P2)])).toBeNull();
  });

  it("refuses an unknown id", () => {
    const requested = [keep(P1), keep(P2), keep(P3, { id: "tidak-ada" })];
    expect(planPrizeCorrections(STORED, requested)).toBeNull();
  });

  it("refuses an id sent twice", () => {
    const requested = [keep(P1), keep(P1, { cashAmount: "1500000.00" }), keep(P2), keep(P3)];
    expect(planPrizeCorrections(STORED, requested)).toBeNull();
  });

  it("refuses a stored prize sent without its id", () => {
    const withoutId: CompetitionPrizeInput = {
      rankLabel: P3.rankLabel,
      title: P3.title,
      description: P3.description,
      cashAmount: P3.cashAmount,
      isCertificate: P3.isCertificate,
    };
    expect(planPrizeCorrections(STORED, [keep(P1), keep(P2), withoutId])).toBeNull();
  });
});
