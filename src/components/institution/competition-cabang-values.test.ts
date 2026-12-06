import { describe, expect, it } from "vitest";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";
import {
  emptyHostedCabang,
  fromHostedCategoryResponse,
  toHostedCategoriesRequestBody,
} from "./competition-cabang-values";

const CV1_RESPONSE: HostedCategoryResponse = {
  id: "cat_1",
  position: 0,
  title: "Biologi",
  registrationEnd: { date: "2027-03-10", time: null },
  submissionDeadline: { date: "2027-03-24", time: "17:00" },
  audience: ["umum"],
  mode: "team",
  minTeamSize: 2,
  maxTeamSize: 3,
  feeState: "stated",
  feeWaves: [
    { amount: 50000, endsOn: "2027-03-01" },
    { amount: 75000, endsOn: null },
  ],
  topics: ["essay"],
  description: null,
  minimumParticipantEntries: 5,
  resultAnnouncement: { date: "2027-03-27", time: null },
};

describe("the hosted cabang values", () => {
  it("reads a stored cabang into the form", () => {
    expect(fromHostedCategoryResponse(CV1_RESPONSE)).toMatchObject({
      id: "cat_1",
      title: "Biologi",
      titleEdited: true,
      registrationEndDate: "2027-03-10",
      registrationEndTime: "",
      submissionDate: "2027-03-24",
      submissionTime: "17:00",
      audience: ["umum"],
      mode: "team",
      minTeamSize: "2",
      maxTeamSize: "3",
      feeState: "stated",
      feeBasis: "",
      feeWaves: [
        { amount: "50000", endsOn: "2027-03-01", untilClose: false },
        { amount: "75000", endsOn: "", untilClose: true },
      ],
      prizeTotalAmount: "",
      prizeFirstAmount: "",
      topics: ["essay"],
      description: "",
      minimumParticipantEntries: "5",
      resultAnnouncementDate: "2027-03-27",
      resultAnnouncementTime: "",
    });
  });

  it("writes the categories body of the categories route", () => {
    expect(toHostedCategoriesRequestBody([fromHostedCategoryResponse(CV1_RESPONSE)])).toEqual({
      categories: [
        {
          title: "Biologi",
          registrationEnd: { date: "2027-03-10", time: null },
          submissionDeadline: { date: "2027-03-24", time: "17:00" },
          audience: ["umum"],
          mode: "team",
          minTeamSize: 2,
          maxTeamSize: 3,
          feeState: "stated",
          feeBasis: null,
          feeWaves: [
            { amount: 50000, endsOn: "2027-03-01" },
            { amount: 75000, endsOn: null },
          ],
          prizeTotalAmount: null,
          prizeFirstAmount: null,
          topics: ["essay"],
          description: null,
          id: "cat_1",
          minimumParticipantEntries: 5,
          resultAnnouncement: { date: "2027-03-27", time: null },
        },
      ],
    });
  });

  it("sends a new free cabang with no id, no waves and no minimum", () => {
    const cabang = {
      ...emptyHostedCabang(),
      title: "Fisika",
      feeState: "free",
      feeWaves: [{ amount: "10000", endsOn: "", untilClose: true }],
    };

    const [entry] = toHostedCategoriesRequestBody([cabang]).categories;

    expect(entry).toMatchObject({
      title: "Fisika",
      id: null,
      feeState: "free",
      feeWaves: [],
      minimumParticipantEntries: null,
      resultAnnouncement: null,
    });
  });
});
