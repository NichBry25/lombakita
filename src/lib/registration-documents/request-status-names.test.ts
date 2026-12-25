import { describe, expect, it } from "vitest";
import { DOCUMENT_REQUEST_STATUS_LABELS, documentRequestStatusLabelsOf } from "./request-status";

const INDONESIAN_NAMES = {
  requested: "Diminta",
  unfulfilled: "Tidak dipenuhi",
  submitted: "Menunggu peninjauan",
  accepted: "Diterima",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
};

describe("the names of the document request statuses", () => {
  it("are Indonesian in Indonesian", () => {
    expect(documentRequestStatusLabelsOf("id")).toEqual(INDONESIAN_NAMES);
  });

  it("are English in English", () => {
    expect(documentRequestStatusLabelsOf("en")).toEqual({
      requested: "Requested",
      unfulfilled: "Not provided",
      submitted: "Waiting for review",
      accepted: "Approved",
      rejected: "Rejected",
      cancelled: "Canceled",
    });
  });

  it("are the Indonesian ones on the organiser pages", () => {
    expect(DOCUMENT_REQUEST_STATUS_LABELS).toEqual(INDONESIAN_NAMES);
  });
});
