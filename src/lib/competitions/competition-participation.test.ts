import { describe, expect, it } from "vitest";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import {
  canCancelCompetitionForInsufficientParticipation,
  canConfirmCompetitionWillProceed,
  deriveCompetitionParticipationState,
  getCompetitionCancellationReasonLabel,
  getCompetitionParticipationStateLabel,
  isParticipantCancellationClosedByRegistrationClose,
  type CompetitionParticipationInput,
} from "./competition-participation";

const registrationEndAt = new Date("2026-08-10T00:00:00.000Z");
const eventStartAt = new Date("2026-08-20T00:00:00.000Z");

const input = (
  overrides: Partial<CompetitionParticipationInput> = {},
): CompetitionParticipationInput => ({
  minimumParticipantEntries: 10,
  registrationEndAt,
  participationConfirmedAt: null,
  eventStartAt,
  cancelledAt: null,
  participantEntryCount: 9,
  ...overrides,
});

describe("deriveCompetitionParticipationState", () => {
  it("returns not_configured when the minimum rule is absent", () => {
    expect(
      deriveCompetitionParticipationState(
        input({ minimumParticipantEntries: null, registrationEndAt: null }),
        registrationEndAt,
      ),
    ).toBe("not_configured");
  });

  it("collects entries before the registration close even when the current count is low", () => {
    expect(deriveCompetitionParticipationState(input(), new Date("2026-08-09T23:59:59.999Z"))).toBe(
      "collecting_entries",
    );
  });

  it("becomes confirmed at the registration close when the minimum is met", () => {
    expect(
      deriveCompetitionParticipationState(input({ participantEntryCount: 10 }), registrationEndAt),
    ).toBe("confirmed");
  });

  it("requires a decision at the registration close when the minimum is unmet", () => {
    expect(deriveCompetitionParticipationState(input(), registrationEndAt)).toBe("decision_due");
  });

  it("stays confirmed after an organizer commits to proceed below the minimum", () => {
    expect(
      deriveCompetitionParticipationState(
        input({ participationConfirmedAt: registrationEndAt }),
        new Date("2026-08-11T00:00:00.000Z"),
      ),
    ).toBe("confirmed");
  });

  it("treats an uncancelled competition as proceeding once the event starts", () => {
    expect(deriveCompetitionParticipationState(input(), eventStartAt)).toBe("confirmed");
  });

  it("gives terminal cancellation precedence over every other state", () => {
    expect(
      deriveCompetitionParticipationState(
        input({
          cancelledAt: registrationEndAt,
          participationConfirmedAt: registrationEndAt,
          participantEntryCount: 12,
        }),
        eventStartAt,
      ),
    ).toBe("cancelled");
  });
});

describe("participation decision availability", () => {
  it("offers both organizer decisions only while the minimum is unmet and the event has not begun", () => {
    expect(canCancelCompetitionForInsufficientParticipation(input(), registrationEndAt)).toBe(true);
    expect(canConfirmCompetitionWillProceed(input(), registrationEndAt)).toBe(true);
  });

  it("offers neither decision once the minimum is met", () => {
    const met = input({ participantEntryCount: 10 });
    expect(canCancelCompetitionForInsufficientParticipation(met, registrationEndAt)).toBe(false);
    expect(canConfirmCompetitionWillProceed(met, registrationEndAt)).toBe(false);
  });
});

describe("a competition with a minimum of 3 and a registration close at 10:00", () => {
  const close = new Date("2026-08-10T10:00:00.000Z");
  const eventAtNoon = new Date("2026-08-10T12:00:00.000Z");
  const minimumOfThree = (participantEntryCount: number): CompetitionParticipationInput =>
    input({
      minimumParticipantEntries: 3,
      registrationEndAt: close,
      eventStartAt: eventAtNoon,
      participantEntryCount,
    });

  it("is collecting entries at 09:59", () => {
    const state = deriveCompetitionParticipationState(
      minimumOfThree(0),
      new Date("2026-08-10T09:59:00.000Z"),
    );

    expect(state).toBe("collecting_entries");
  });

  it("is confirmed at 10:00 with 3 entries", () => {
    expect(deriveCompetitionParticipationState(minimumOfThree(3), close)).toBe("confirmed");
  });

  it("is decision_due at 10:00 with 2 entries and the event at 12:00", () => {
    expect(deriveCompetitionParticipationState(minimumOfThree(2), close)).toBe("decision_due");
  });

  it("is confirmed at 12:00 with 2 entries", () => {
    expect(deriveCompetitionParticipationState(minimumOfThree(2), eventAtNoon)).toBe("confirmed");
  });
});

describe("participant cancellation cutoff", () => {
  it("is open at 09:59, closed at 10:00 and never closed without a registration close", () => {
    const close = new Date("2026-08-10T10:00:00.000Z");

    expect(
      isParticipantCancellationClosedByRegistrationClose(
        close,
        new Date("2026-08-10T09:59:00.000Z"),
      ),
    ).toBe(false);
    expect(isParticipantCancellationClosedByRegistrationClose(close, close)).toBe(true);
    expect(isParticipantCancellationClosedByRegistrationClose(null, close)).toBe(false);
  });

  it("closes at the exact registration close", () => {
    expect(
      isParticipantCancellationClosedByRegistrationClose(
        registrationEndAt,
        new Date("2026-08-09T23:59:59.999Z"),
      ),
    ).toBe(false);
    expect(
      isParticipantCancellationClosedByRegistrationClose(registrationEndAt, registrationEndAt),
    ).toBe(true);
  });
});

it("maps the stored cancellation reason to public copy", () => {
  expect(getCompetitionCancellationReasonLabel("insufficient_participants")).toBe(
    "Minimum peserta tidak tercapai.",
  );
  expect(getCompetitionCancellationReasonLabel("anything_else")).toBeNull();
});

it("labels a competition cancelled with its last cabang", () => {
  expect(getCompetitionCancellationReasonLabel("all_cabang_cancelled")).toBe(
    "Semua cabang lomba dibatalkan.",
  );
});

it("names Lombakita on a fraud cancellation", () => {
  expect(getCompetitionCancellationReasonLabel("fraud")).toBe(
    "Dibatalkan oleh Lombakita karena melanggar pedoman lomba.",
  );
  const notice = wordsIn(COMPETITION_NOTICE_WORDS, "id").canceled;
  expect(notice.byLombakita("Lomba Esai Nasional 2027")).toBe(
    '"Lomba Esai Nasional 2027" dibatalkan oleh Lombakita karena melanggar pedoman lomba.',
  );
  expect(notice.payerOfFraudCancel).toBe(
    "Uang yang Anda transfer masuk ke dalam rekening penyelenggara, tidak ditangani oleh Lombakita. Simpan bukti transfer dan laporkan transfer ini ke bank Anda. Jika Anda butuh bantuan, hubungi staf Lombakita lewat halaman Kontak.",
  );
});

describe("labels by language", () => {
  it("reads a participation state in Indonesian unless English is asked for", () => {
    expect(getCompetitionParticipationStateLabel("confirmed")).toBe("Terkonfirmasi");
    expect(getCompetitionParticipationStateLabel("confirmed", "en")).toBe("Confirmed");
  });

  it("reads a cancellation reason in Indonesian unless English is asked for", () => {
    expect(getCompetitionCancellationReasonLabel("fraud")).toBe(
      "Dibatalkan oleh Lombakita karena melanggar pedoman lomba.",
    );
    expect(getCompetitionCancellationReasonLabel("fraud", undefined, "en")).toBe(
      "Canceled by Lombakita for breaking the competition guidelines.",
    );
  });
});
