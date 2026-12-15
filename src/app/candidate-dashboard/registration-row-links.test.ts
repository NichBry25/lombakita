import { describe, expect, it } from "vitest";
import { registrationRowOpenHrefOf } from "./registration-row-links";

const registration = {
  id: "reg_1",
  registrationStatus: "confirmed" as "confirmed" | "cancelled" | "pending_payment",
  institutionSlug: "ui",
  competitionSlug: "hackathon-2026",
  categoryId: "cat_1" as string | null,
  cabangTitle: null as string | null,
};

describe("where the arrow of a dashboard row leads", () => {
  it.each(["confirmed", "pending_payment"] as const)(
    "opens the page of a %s registration",
    (registrationStatus) => {
      expect(registrationRowOpenHrefOf({ ...registration, registrationStatus })).toBe(
        "/candidate-dashboard/registrations/reg_1",
      );
    },
  );

  it("opens the register address of the lomba from a cancelled registration", () => {
    expect(registrationRowOpenHrefOf({ ...registration, registrationStatus: "cancelled" })).toBe(
      "/competitions/ui/hackathon-2026/registration/",
    );
  });

  it("names the cabang of a cancelled registration in a lomba of several", () => {
    const cancelledInCabang = {
      ...registration,
      registrationStatus: "cancelled" as const,
      cabangTitle: "Biologi",
    };

    expect(registrationRowOpenHrefOf(cancelledInCabang)).toBe(
      "/competitions/ui/hackathon-2026/registration/?cabang=cat_1",
    );
  });
});
